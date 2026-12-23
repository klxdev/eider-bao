// The global object: the ES module loader (files are found and read by the Eider core) and
// the few native functions the prelude is built on.
#include "host.h"

#include <JavaScriptCore/CallFrame.h>
#include <JavaScriptCore/Completion.h>
#include <JavaScriptCore/Error.h>
#include <JavaScriptCore/GlobalObjectMethodTable.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSSourceCode.h>
#include <JavaScriptCore/JSString.h>
#include <JavaScriptCore/ObjectConstructor.h>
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
        &promiseRejectionTracker,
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

JSPromise* GlobalObject::fetch(JSGlobalObject* globalObject, JSModuleLoader*, JSValue key, RefPtr<ScriptFetchParameters> parameters, RefPtr<ScriptFetcher>)
{
    VM& vm = globalObject->vm();
    JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
    auto scope = DECLARE_THROW_SCOPE(vm);

    String moduleKey = key.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, promise->rejectWithCaughtException(vm, scope));
    URL url({ }, moduleKey);
    std::string path = pathOf(moduleKey);
    if (eider_load_module(path.c_str())) {
        std::string message = "Cannot read " + path + ": " + state().result;
        promise->reject(vm, createError(globalObject, String::fromUTF8(message.c_str())));
        return promise;
    }

    const std::string& bytes = state().result;
    String source = String::fromUTF8ReplacingInvalidSequences(std::span { reinterpret_cast<const char8_t*>(bytes.data()), bytes.size() });
    bool json = parameters && parameters->type() == ScriptFetchParameters::Type::JSON;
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
    meta->putDirect(vm, Identifier::fromString(vm, "filename"_s), jsString(vm, String::fromUTF8(pathOf(moduleKey).c_str())));
    return meta;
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
    add("__bao_read"_s, read, 1);
    add("__bao_serve"_s, serve, 2);
    add("__bao_respond"_s, respond, 4);
}

GlobalObject* createGlobalObject(VM& vm)
{
    return GlobalObject::create(vm, GlobalObject::createStructure(vm, jsNull()));
}

void printError(JSGlobalObject* globalObject, JSValue value)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    std::string text = utf8(value.toWTFString(globalObject));
    if (value.isObject()) {
        JSValue stack = asObject(value)->get(globalObject, Identifier::fromString(vm, "stack"_s));
        if (!scope.exception() && stack.isString())
            text += "\n" + utf8(stack.toWTFString(globalObject));
    }
    scope.clearException();
    fprintf(stderr, "error: %s\n", text.c_str());
}

} // namespace bao
