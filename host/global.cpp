// The global object: the ES module loader (files are found and read by the Eider core) and
// the few native functions the prelude is built on.
#include "host.h"

#include <JavaScriptCore/CallFrame.h>
#include <JavaScriptCore/Completion.h>
#include <JavaScriptCore/Error.h>
#include <JavaScriptCore/ErrorInstance.h>
#include <JavaScriptCore/GlobalObjectMethodTable.h>
#include <JavaScriptCore/JSArray.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSONObject.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSSourceCode.h>
#include <JavaScriptCore/JSString.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/ParserError.h>
#include <JavaScriptCore/SourceCode.h>
#include <JavaScriptCore/TopExceptionScope.h>
#include <wtf/FileSystem.h>
#include <wtf/URL.h>
#include <cstdio>
#include <ctime>

#include "baocore.h"

using namespace JSC;

namespace bao {

class GlobalObject final : public JSGlobalObject {
public:
    using Base = JSGlobalObject;

    static GlobalObject* create(VM& vm, Structure* structure)
    {
        auto* object = new (NotNull, allocateCell<GlobalObject>(vm)) GlobalObject(vm, structure);
        object->finishCreation(vm);
        return object;
    }

    DECLARE_INFO;

    static Structure* createStructure(VM& vm, JSValue prototype)
    {
        return Structure::create(vm, nullptr, prototype, TypeInfo(GlobalObjectType, StructureFlags), info());
    }

private:
    GlobalObject(VM& vm, Structure* structure)
        : JSGlobalObject(vm, structure, methodTable())
    {
    }

    void finishCreation(VM&);
    static const GlobalObjectMethodTable* methodTable();

    static JSPromise* importModule(JSGlobalObject*, JSModuleLoader*, JSString*, RefPtr<ScriptFetchParameters>, const SourceOrigin&, bool deferred);
    static Identifier resolve(JSGlobalObject*, JSModuleLoader*, JSValue, JSValue, RefPtr<ScriptFetcher>, bool useImportMap);
    static JSPromise* fetch(JSGlobalObject*, JSModuleLoader*, JSValue, RefPtr<ScriptFetchParameters>, RefPtr<ScriptFetcher>);
    static void trackRejection(JSGlobalObject*, JSPromise*, JSPromiseRejectionOperation);
    static void uncaughtException(JSGlobalObject*, Exception*);
    static JSObject* importMeta(JSGlobalObject*, JSModuleLoader*, JSValue, JSModuleRecord*, RefPtr<ScriptFetcher>);
};

const ClassInfo GlobalObject::s_info = { "global"_s, &JSGlobalObject::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(GlobalObject) };

// The engine's default table with the four module loader hooks filled in. The default is
// private to JSGlobalObject, so the entries are listed here; a change of pin that changes
// the table's shape fails to compile.
const GlobalObjectMethodTable* GlobalObject::methodTable()
{
    static constexpr GlobalObjectMethodTable table {
        &supportsRichSourceInfo,
        &shouldInterruptScript,
        &javaScriptRuntimeFlags,
        &shouldInterruptScriptBeforeTimeout,
        &importModule,
        &resolve,
        &fetch,
        &importMeta,
        nullptr, // moduleLoaderEvaluate
        &trackRejection,
        &uncaughtException,
        &currentScriptExecutionOwner,
        &scriptExecutionStatus,
        &reportViolationForUnsafeEval,
        nullptr, // defaultLanguage
        nullptr, // compileStreaming
        nullptr, // instantiateStreaming
        &deriveShadowRealmGlobalObject,
        &codeForEval,
        &canCompileStrings,
        &trustedScriptStructure,
    };
    return &table;
}

static std::string utf8(const String& s)
{
    CString c = s.utf8();
    return std::string(c.data(), c.length());
}

// A module key is a file: URL; the core works in paths.
static std::string pathOf(const String& key)
{
    URL url({ }, key);
    return utf8(url.protocolIsFile() ? url.fileSystemPath() : key);
}

JSPromise* GlobalObject::importModule(JSGlobalObject* globalObject, JSModuleLoader*, JSString* name, RefPtr<ScriptFetchParameters> parameters, const SourceOrigin& origin, bool deferred)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto rejected = [&]() -> JSPromise* {
        auto* promise = JSPromise::create(vm, globalObject->promiseStructure());
        return promise->rejectWithCaughtException(vm, scope);
    };

    auto specifier = name->value(globalObject);
    if (scope.exception()) [[unlikely]]
        return rejected();
    auto* result = JSC::importModule(globalObject, Identifier::fromString(vm, specifier),
        Identifier::fromString(vm, origin.url().string()), WTF::move(parameters), nullptr, deferred);
    if (scope.exception()) [[unlikely]]
        return rejected();
    return result;
}

Identifier GlobalObject::resolve(JSGlobalObject* globalObject, JSModuleLoader*, JSValue keyValue, JSValue referrerValue, RefPtr<ScriptFetcher>, bool)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    const Identifier key = keyValue.toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    if (key.isSymbol())
        return key;

    std::string specifier = pathOf(String(key.impl()));
    std::string referrer;
    if (!referrerValue.isUndefined()) {
        const Identifier id = referrerValue.toPropertyKey(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        if (!id.isSymbol())
            referrer = pathOf(String(id.impl()));
    }

    // The core takes C strings, so a NUL would cut the name short.
    bool nul = specifier.find('\0') != std::string::npos;
    if (nul || eider_resolve_module(specifier.c_str(), referrer.c_str())) {
        std::string why = nul ? std::string("a NUL byte in the name") : state().result;
        std::string message = "Cannot import \"" + specifier + "\"" + (referrer.empty() ? "" : " from " + referrer) + ": " + why;
        throwTypeError(globalObject, scope, String::fromUTF8(message.c_str()));
        return { };
    }
    return Identifier::fromString(vm, URL::fileURLWithFileSystemPath(String::fromUTF8(state().result.c_str())).string());
}

// What is wrong with a JSON text, or a null string.
static String jsonError(JSGlobalObject* globalObject, const String& source)
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(globalObject->vm());
    JSONParseWithException(globalObject, source);
    auto* exception = scope.exception();
    if (!exception)
        return { };
    JSValue error = exception->value();
    scope.clearException();
    auto* instance = dynamicDowncast<ErrorInstance>(error);
    String message = instance ? instance->sanitizedMessageString(globalObject) : String();
    scope.clearException();
    return message.isNull() ? "JSON Parse error"_str : message;
}

JSPromise* GlobalObject::fetch(JSGlobalObject* globalObject, JSModuleLoader*, JSValue key, RefPtr<ScriptFetchParameters> parameters, RefPtr<ScriptFetcher>)
{
    VM& vm = globalObject->vm();
    JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
    auto scope = DECLARE_THROW_SCOPE(vm);

    String moduleKey = key.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, promise->rejectWithCaughtException(vm, scope));
    URL url({ }, moduleKey);
    std::string path = pathOf(moduleKey);
    if (int failed = eider_load_module(path.c_str())) {
        if (failed == 2) { // TypeScript that is not valid; the text says where
            promise->reject(vm, createSyntaxError(globalObject, String::fromUTF8(state().result.c_str())));
            return promise;
        }
        std::string message = "Cannot read " + path + ": " + state().result;
        promise->reject(vm, createError(globalObject, String::fromUTF8(message.c_str())));
        return promise;
    }

    const std::string& bytes = state().result;
    String source = String::fromUTF8ReplacingInvalidSequences(std::span { reinterpret_cast<const char8_t*>(bytes.data()), bytes.size() });
    bool json = parameters && parameters->type() == ScriptFetchParameters::Type::JSON;
    if (json) {
        // The engine's own error does not say which file.
        String wrong = jsonError(globalObject, source);
        if (!wrong.isNull()) {
            promise->reject(vm, createSyntaxError(globalObject, makeString(wrong, " in "_s, String::fromUTF8(path.c_str()))));
            return promise;
        }
    }
    auto code = makeSource(source, SourceOrigin { url }, SourceTaintedOrigin::Untainted, String::fromUTF8(path.c_str()), TextPosition(),
        json ? SourceProviderSourceType::JSON : SourceProviderSourceType::Module);
    auto* sourceCode = JSSourceCode::create(vm, WTF::move(code));
    scope.release();
    promise->resolve(globalObject, vm, sourceCode);
    return promise;
}

JSObject* GlobalObject::importMeta(JSGlobalObject* globalObject, JSModuleLoader*, JSValue key, JSModuleRecord*, RefPtr<ScriptFetcher>)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* meta = constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    RETURN_IF_EXCEPTION(scope, nullptr);
    String moduleKey = key.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    meta->putDirect(vm, Identifier::fromString(vm, "url"_s), key);
    std::string path = pathOf(moduleKey);
    meta->putDirect(vm, Identifier::fromString(vm, "filename"_s), jsString(vm, String::fromUTF8(path.c_str())));
    size_t slash = path.rfind('/');
    std::string directory = slash == std::string::npos || !slash ? "/" : path.substr(0, slash);
    meta->putDirect(vm, Identifier::fromString(vm, "dirname"_s), jsString(vm, String::fromUTF8(directory.c_str())));
    return meta;
}

// A promise that gets a handler later in the turn is found handled when the turn ends.
void GlobalObject::trackRejection(JSGlobalObject* globalObject, JSPromise* promise, JSPromiseRejectionOperation operation)
{
    if (operation == JSPromiseRejectionOperation::Reject)
        state().rejected.emplace_back(globalObject->vm(), promise);
}

// From work the engine ran on its own run loop, such as a FinalizationRegistry callback.
void GlobalObject::uncaughtException(JSGlobalObject* globalObject, Exception* exception)
{
    state().failed = true;
    printError(globalObject, exception->value());
}

// __bao_print(fd, text)
JSC_DEFINE_HOST_FUNCTION(print, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    FILE* out = callFrame->argument(0).asNumber() == 2 ? stderr : stdout;
    String text = callFrame->argument(1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    std::string bytes = utf8(text);
    fwrite(bytes.data(), 1, bytes.size(), out);
    fputc('\n', out);
    return JSValue::encode(jsUndefined());
}

// __bao_error(value): prints it as an uncaught error is printed
JSC_DEFINE_HOST_FUNCTION(error, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    printError(globalObject, callFrame->argument(0));
    return JSValue::encode(jsUndefined());
}

static void queue(Op&& op)
{
    state().ops.push_back(std::move(op));
}

// __bao_on_timer(fire): `fire(id)` runs when a timer is due
JSC_DEFINE_HOST_FUNCTION(onTimer, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    state().fire.set(globalObject->vm(), asObject(callFrame->argument(0)));
    return JSValue::encode(jsUndefined());
}

// __bao_timer(id, milliseconds): counts from this call, not from the end of the turn
JSC_DEFINE_HOST_FUNCTION(timer, (JSGlobalObject*, CallFrame* callFrame))
{
    timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now); // the clock of Eider's time.mono_ns
    int64_t at = now.tv_sec * 1'000'000'000LL + now.tv_nsec + static_cast<int64_t>(callFrame->argument(1).asNumber() * 1e6);
    queue({ .kind = Op::TimerStart, .id = callFrame->argument(0).asAnyInt(), .number = at });
    return JSValue::encode(jsUndefined());
}

// __bao_timer_stop(id)
JSC_DEFINE_HOST_FUNCTION(timerStop, (JSGlobalObject*, CallFrame* callFrame))
{
    queue({ .kind = Op::TimerStop, .id = callFrame->argument(0).asAnyInt() });
    return JSValue::encode(jsUndefined());
}

// __bao_timer_ref(id, on)
JSC_DEFINE_HOST_FUNCTION(timerRef, (JSGlobalObject*, CallFrame* callFrame))
{
    queue({ .kind = Op::TimerRef, .id = callFrame->argument(0).asAnyInt(), .number = callFrame->argument(1).isTrue() });
    return JSValue::encode(jsUndefined());
}

// __bao_immediate(id): runs `fire(id)` once the events that are ready now have had a chance
JSC_DEFINE_HOST_FUNCTION(immediate, (JSGlobalObject*, CallFrame* callFrame))
{
    queue({ .kind = Op::Immediate, .id = callFrame->argument(0).asAnyInt() });
    return JSValue::encode(jsUndefined());
}

// __bao_uncaught(value): ends the program at once
JSC_DEFINE_HOST_FUNCTION(uncaught, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    printError(globalObject, callFrame->argument(0));
    finish(1);
}

// __bao_read(path): a promise of the file's bytes
JSC_DEFINE_HOST_FUNCTION(read, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    String path = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    auto* promise = JSPromise::create(vm, globalObject->promiseStructure());
    int64_t id = ++state().lastPromise;
    state().promises.try_emplace(id, vm, promise);
    queue({ .kind = Op::Read, .id = id, .first = utf8(path) });
    return JSValue::encode(promise);
}

// __bao_serve(port, dispatch): `dispatch(id, method, target)` runs for each request
JSC_DEFINE_HOST_FUNCTION(serve, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue port = callFrame->argument(0);
    JSValue dispatch = callFrame->argument(1);
    if (state().dispatch) {
        throwTypeError(globalObject, scope, "Bao.serve: only one server is supported yet"_s);
        return { };
    }
    if (!port.isInt32() || port.asInt32() < 0 || port.asInt32() > 65535 || !dispatch.isObject()) {
        throwTypeError(globalObject, scope, "Bao.serve: port must be an integer from 0 to 65535 and fetch a function"_s);
        return { };
    }
    state().dispatch.set(vm, asObject(dispatch));
    queue({ .kind = Op::Serve, .number = port.asInt32() });
    return JSValue::encode(jsUndefined());
}

// __bao_respond(id, status, contentType, body)
JSC_DEFINE_HOST_FUNCTION(respond, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    int status = callFrame->argument(1).toInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    String type = callFrame->argument(2).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    String body = callFrame->argument(3).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    queue({ .kind = Op::Respond, .id = callFrame->argument(0).asAnyInt(), .number = status, .first = utf8(type), .second = utf8(body) });
    return JSValue::encode(jsUndefined());
}

void GlobalObject::finishCreation(VM& vm)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));
    auto add = [&](ASCIILiteral name, NativeFunction function, unsigned arity) {
        putDirectNativeFunction(vm, this, Identifier::fromString(vm, name), arity, function,
            ImplementationVisibility::Public, NoIntrinsic, static_cast<unsigned>(PropertyAttribute::DontEnum));
    };
    add("__bao_print"_s, print, 2);
    add("__bao_error"_s, error, 1);
    add("__bao_on_timer"_s, onTimer, 1);
    add("__bao_timer"_s, timer, 2);
    add("__bao_timer_stop"_s, timerStop, 1);
    add("__bao_timer_ref"_s, timerRef, 2);
    add("__bao_immediate"_s, immediate, 1);
    add("__bao_uncaught"_s, uncaught, 1);
    add("__bao_read"_s, read, 1);
    add("__bao_serve"_s, serve, 2);
    add("__bao_respond"_s, respond, 4);
}

GlobalObject* createGlobalObject(VM& vm)
{
    return GlobalObject::create(vm, GlobalObject::createStructure(vm, jsNull()));
}

// Where a syntax error is, as file:line:column, and the source line with a mark under the
// column. The error itself has no column, so the file is parsed again to find it.
static std::string syntaxErrorPlace(JSGlobalObject* globalObject, const String& file, int line)
{
    std::string path = pathOf(file);
    std::string place = path + ":" + std::to_string(line);
    if (eider_load_module(path.c_str()))
        return place;
    const std::string& bytes = state().result;
    String source = String::fromUTF8ReplacingInvalidSequences(std::span { reinterpret_cast<const char8_t*>(bytes.data()), bytes.size() });
    ParserError error;
    checkModuleSyntax(globalObject, makeSource(source, SourceOrigin { }, SourceTaintedOrigin::Untainted), error);
    const JSTextPosition& at = error.token().m_startPosition;
    if (!error.isValid() || error.line() != line || at.line != line || at.column() < 0 || at.offset > static_cast<int>(source.length()))
        return place;
    unsigned end = at.lineStartOffset;
    while (end < source.length() && source[end] != '\n' && source[end] != '\r')
        end++;
    String text = source.substring(at.lineStartOffset, end - at.lineStartOffset);
    place += ":" + std::to_string(at.column() + 1);
    if (text.length() > 200) // minified code
        return place;
    std::string mark;
    for (int i = 0; i < at.column(); i++)
        mark += text[i] == '\t' ? '\t' : ' ';
    return place + "\n    " + utf8(text) + "\n    " + mark + "^";
}

static std::string describeError(JSGlobalObject* globalObject, JSValue value, Vector<JSObject*>& seen)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    std::string text = value.isSymbol() ? utf8(asSymbol(value)->tryGetDescriptiveString().value_or("Symbol()"_s)) : utf8(value.toWTFString(globalObject));
    if (scope.exception()) {
        scope.clearException();
        text = "a value that cannot be converted to text";
    }
    if (!value.isObject())
        return text;

    JSObject* object = asObject(value);
    seen.append(object);
    auto get = [&](ASCIILiteral name) -> JSValue {
        JSValue v = object->get(globalObject, Identifier::fromString(vm, name));
        if (scope.exception()) {
            scope.clearException();
            return jsUndefined();
        }
        return v;
    };
    if (JSValue stack = get("stack"_s); stack.isString()) {
        std::string lines = utf8(asString(stack)->value(globalObject));
        if (!lines.empty())
            text += "\n" + lines;
    } else if (object->inherits<ErrorInstance>()) {
        JSValue file = get("sourceURL"_s), line = get("line"_s);
        if (file.isString() && line.isInt32())
            text += "\n" + syntaxErrorPlace(globalObject, asString(file)->value(globalObject), line.asInt32());
    }

    if (!object->inherits<ErrorInstance>())
        return text;
    auto nested = [&](const char* label, JSValue inner) {
        std::string lines = inner.isObject() && seen.contains(asObject(inner)) ? "an error printed above" : describeError(globalObject, inner, seen);
        text += std::string("\n  ") + label + ": ";
        for (char c : lines) {
            text += c;
            if (c == '\n')
                text += "  ";
        }
    };
    if (seen.size() > 20) // a chain without end
        return text;
    if (JSValue errors = get("errors"_s); auto* array = dynamicDowncast<JSArray>(errors)) {
        for (unsigned i = 0; i < array->length() && i < 20; i++) {
            JSValue inner = array->getIndex(globalObject, i);
            if (scope.exception()) {
                scope.clearException();
                break;
            }
            nested("error", inner);
        }
    }
    if (JSValue cause = get("cause"_s); !cause.isUndefined())
        nested("caused by", cause);
    return text;
}

void printError(JSGlobalObject* globalObject, JSValue value)
{
    Vector<JSObject*> seen;
    fprintf(stderr, "error: %s\n", describeError(globalObject, value, seen).c_str());
}

} // namespace bao
