// The global object: the ES module loader (files are found and read by the Eider core) and
// the few native functions the prelude is built on.
#include "host.h"

#include <JavaScriptCore/CallFrame.h>
#include <JavaScriptCore/Completion.h>
#include <JavaScriptCore/Error.h>
#include <JavaScriptCore/ErrorInstance.h>
#include <JavaScriptCore/GlobalObjectMethodTable.h>
#include <JavaScriptCore/JSArray.h>
#include <JavaScriptCore/JSArrayBuffer.h>
#include <JavaScriptCore/JSArrayBufferView.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSGenericTypedArrayViewInlines.h>
#include <JavaScriptCore/JSONObject.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSSourceCode.h>
#include <JavaScriptCore/JSString.h>
#include <JavaScriptCore/JSTypedArrays.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/ParserError.h>
#include <JavaScriptCore/SourceCode.h>
#include <JavaScriptCore/TopExceptionScope.h>
#include <wtf/FileSystem.h>
#include <wtf/CryptographicallyRandomNumber.h>
#include <wtf/URL.h>
#include <wtf/text/StringToIntegerConversion.h>
#include <cstdio>
#include <ctime>
#include <filesystem>
#include <sys/ioctl.h>
#include <sys/resource.h>
#include <unistd.h>

#include "baocore.h"
#include "prelude.h"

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

// The source of a `node:` module that bao has, by its name without the prefix.
static const char* builtinModule(const std::string& name)
{
    for (auto& module : kModules) {
        if (name == module.name)
            return module.source;
    }
    return nullptr;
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

    // As in Node, these come before a package of the same name, with the prefix or without.
    bool node = specifier.starts_with("node:");
    std::string builtin = node ? specifier.substr(5) : specifier;
    if (builtinModule(builtin))
        return Identifier::fromString(vm, String::fromUTF8(("node:" + builtin).c_str()));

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
    if (path.starts_with("node:")) {
        const char* source = builtinModule(path.substr(5));
        if (!source) // bao does not import by these names itself
            source = "";
        auto code = makeSource(String::fromUTF8(source), SourceOrigin { url }, SourceTaintedOrigin::Untainted, moduleKey, TextPosition(), SourceProviderSourceType::Module);
        auto* sourceCode = JSSourceCode::create(vm, WTF::move(code));
        scope.release();
        promise->resolve(globalObject, vm, sourceCode);
        return promise;
    }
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

// The bytes of a string, an ArrayBuffer or a view of one; nothing for undefined.
static std::string bytesOf(JSGlobalObject* globalObject, JSValue value)
{
    if (value.isUndefinedOrNull())
        return { };
    if (auto* view = dynamicDowncast<JSArrayBufferView>(value)) {
        auto span = view->span();
        return std::string(reinterpret_cast<const char*>(span.data()), span.size());
    }
    if (auto* buffer = dynamicDowncast<JSArrayBuffer>(value)) {
        auto span = buffer->impl()->span();
        return std::string(reinterpret_cast<const char*>(span.data()), span.size());
    }
    return utf8(value.toWTFString(globalObject));
}

static JSValue bytesValue(JSGlobalObject* globalObject, const std::string& bytes)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto buffer = ArrayBuffer::tryCreate(std::span { reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size() });
    if (!buffer) {
        throwOutOfMemoryError(globalObject, scope);
        return { };
    }
    RELEASE_AND_RETURN(scope, JSUint8Array::create(globalObject, globalObject->typedArrayStructure(TypeUint8, false), WTF::move(buffer), 0, bytes.size()));
}

static JSValue textArray(JSGlobalObject* globalObject, const std::vector<String>& texts)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    MarkedArgumentBuffer values;
    for (auto& text : texts)
        values.append(jsString(vm, text));
    RELEASE_AND_RETURN(scope, constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), values));
}

static String fromUTF8(const std::string& s)
{
    return String::fromUTF8ReplacingInvalidSequences(std::span { reinterpret_cast<const char8_t*>(s.data()), s.size() });
}

// __bao_write(fd, text or bytes)
JSC_DEFINE_HOST_FUNCTION(write, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    FILE* out = callFrame->argument(0).asNumber() == 2 ? stderr : stdout;
    std::string bytes = bytesOf(globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, { });
    fwrite(bytes.data(), 1, bytes.size(), out);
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

// __bao_op(id, kind, number, first, second): a promise of the operation's result, as bytes.
// The ids are the caller's.
JSC_DEFINE_HOST_FUNCTION(operation, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    int64_t id = callFrame->argument(0).asAnyInt();
    std::string first = bytesOf(globalObject, callFrame->argument(3));
    RETURN_IF_EXCEPTION(scope, { });
    std::string second = bytesOf(globalObject, callFrame->argument(4));
    RETURN_IF_EXCEPTION(scope, { });
    auto* promise = JSPromise::create(vm, globalObject->promiseStructure());
    state().promises.try_emplace(id, vm, promise);
    queue({ .kind = static_cast<Op::Kind>(callFrame->argument(1).asInt32()), .id = id, .number = callFrame->argument(2).asAnyInt(),
        .first = std::move(first), .second = std::move(second) });
    return JSValue::encode(promise);
}

// __bao_abort(id): nobody waits for this operation any more
JSC_DEFINE_HOST_FUNCTION(abort, (JSGlobalObject*, CallFrame* callFrame))
{
    int64_t id = callFrame->argument(0).asAnyInt();
    if (state().promises.erase(id))
        queue({ .kind = Op::Abort, .id = id });
    return JSValue::encode(jsUndefined());
}

// __bao_file(operation, path, data): does it now, and answers its result as bytes
JSC_DEFINE_HOST_FUNCTION(file, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    state().op.first = bytesOf(globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, { });
    state().op.second = bytesOf(globalObject, callFrame->argument(2));
    RETURN_IF_EXCEPTION(scope, { });
    if (eider_file(callFrame->argument(0).asInt32())) {
        throwException(globalObject, scope, createError(globalObject, fromUTF8(state().result)));
        return { };
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(bytesValue(globalObject, state().result)));
}

// __bao_transpile(settings, text): JavaScript, see core/resolve.ei
JSC_DEFINE_HOST_FUNCTION(transpile, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    state().op.first = bytesOf(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    state().op.second = bytesOf(globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, { });
    if (eider_transpile()) {
        throwException(globalObject, scope, createSyntaxError(globalObject, fromUTF8(state().result)));
        return { };
    }
    return JSValue::encode(jsString(globalObject->vm(), fromUTF8(state().result)));
}

// __bao_serve(id, host, port, dispatch): the real port. `dispatch(request, server, method,
// target, headers, body)` runs for each request; there is one for all servers.
JSC_DEFINE_HOST_FUNCTION(serve, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    std::string host = bytesOf(globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, { });
    int64_t listening = eider_listen(host.c_str(), callFrame->argument(2).asInt32());
    if (listening < 0) {
        throwException(globalObject, scope, createError(globalObject, fromUTF8(state().result)));
        return { };
    }
    state().dispatch.set(vm, asObject(callFrame->argument(3)));
    queue({ .kind = Op::Serve, .id = callFrame->argument(0).asAnyInt(), .number = listening });
    return JSValue::encode(jsNumber(listening % 65536));
}

// __bao_respond(request, status, headers, body): headers as name, NUL, value, NUL
JSC_DEFINE_HOST_FUNCTION(respond, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    std::string headers = bytesOf(globalObject, callFrame->argument(2));
    RETURN_IF_EXCEPTION(scope, { });
    std::string body = bytesOf(globalObject, callFrame->argument(3));
    RETURN_IF_EXCEPTION(scope, { });
    queue({ .kind = Op::Respond, .id = callFrame->argument(0).asAnyInt(), .number = callFrame->argument(1).asInt32(),
        .first = std::move(headers), .second = std::move(body) });
    return JSValue::encode(jsUndefined());
}

// A URL's parts, in the order js/url.js has them.
static JSValue urlParts(JSGlobalObject* globalObject, const URL& url)
{
    auto part = [](StringView s) { return s.isNull() ? emptyString() : s.toString(); };
    bool web = url.protocolIsInHTTPFamily() || url.protocolIs("ws"_s) || url.protocolIs("wss"_s) || url.protocolIs("ftp"_s);
    String origin = web ? url.protocolHostAndPort() : "null"_str;
    if (url.protocolIs("blob"_s)) {
        URL inner({ }, url.path().toString());
        origin = inner.protocolIsInHTTPFamily() ? inner.protocolHostAndPort() : "null"_str;
    }
    StringView query = url.query(), fragment = url.fragmentIdentifier();
    return textArray(globalObject, { url.string(), origin, makeString(url.protocol(), ':'), part(url.encodedUser()), part(url.encodedPassword()),
        url.hostAndPort(), part(url.host()), url.port() ? String::number(*url.port()) : emptyString(), part(url.path()),
        query.isEmpty() ? emptyString() : makeString('?', query), fragment.isEmpty() ? emptyString() : makeString('#', fragment) });
}

// __bao_url(text, base): the parts, or null if it is not a URL
JSC_DEFINE_HOST_FUNCTION(parseURL, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    String text = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    URL base;
    if (!callFrame->argument(1).isUndefined()) {
        String baseText = callFrame->argument(1).toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        base = URL({ }, baseText);
        if (!base.isValid())
            return JSValue::encode(jsNull());
    }
    URL url(base, text);
    if (!url.isValid())
        return JSValue::encode(jsNull());
    RELEASE_AND_RETURN(scope, JSValue::encode(urlParts(globalObject, url)));
}

// __bao_url_set(href, part, value): the parts after setting one, numbered as in urlParts. As
// WebKit's URLDecomposition does it.
JSC_DEFINE_HOST_FUNCTION(setURL, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    String href = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    String value = callFrame->argument(2).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    URL url({ }, href);
    bool opaque = url.hasOpaquePath();
    bool hasHost = !opaque && !url.protocolIsFile() && !url.host().isEmpty();
    auto portOf = [&](StringView digits) -> std::optional<uint16_t> {
        size_t end = 0;
        while (end < digits.length() && isASCIIDigit(digits[end]))
            end++;
        auto port = parseInteger<uint16_t>(digits.left(end));
        return port && isDefaultPortForProtocol(*port, url.protocol()) ? std::nullopt : port;
    };
    switch (callFrame->argument(1).asInt32()) {
    case 2:
        url.setProtocol(value);
        break;
    case 3:
        if (hasHost)
            url.setUser(value);
        break;
    case 4:
        if (hasHost)
            url.setPassword(value);
        break;
    case 5:
    case 6: {
        if (opaque)
            break;
        StringView host = value;
        if (size_t end = host.find([](char16_t c) { return c == '/' || c == '?' || c == '#' || c == '\\'; }); end != notFound)
            host = host.left(end);
        size_t colon = host.startsWith('[') ? host.find(':', std::min<size_t>(host.find(']'), host.length())) : host.find(':');
        if (!colon || (host.isEmpty() && !url.protocolIsFile() && url.hasSpecialScheme()))
            break;
        if (colon == notFound)
            url.setHost(host);
        else if (callFrame->argument(1).asInt32() == 5) {
            url.setHost(host.left(colon));
            if (colon + 1 < host.length() && isASCIIDigit(host[colon + 1]))
                url.setPort(portOf(host.substring(colon + 1)));
        }
        break;
    }
    case 7:
        if (hasHost && (value.isEmpty() || isASCIIDigit(value[0])))
            url.setPort(portOf(value));
        break;
    case 8:
        if (!opaque)
            url.setPath(value.startsWith('/') || (url.hasSpecialScheme() && value.startsWith('\\')) ? value : makeString('/', value));
        break;
    case 9:
        url.setQuery(value.isEmpty() ? StringView() : StringView(value));
        break;
    case 10:
        if (value.startsWith('#'))
            value = value.substring(1);
        if (value.isEmpty())
            url.removeFragmentIdentifier();
        else
            url.setFragmentIdentifier(value);
        break;
    }
    if (!url.isValid())
        url = URL({ }, href);
    RELEASE_AND_RETURN(scope, JSValue::encode(urlParts(globalObject, url)));
}

// __bao_encode(text): its UTF-8
JSC_DEFINE_HOST_FUNCTION(encode, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    std::string bytes = bytesOf(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    RELEASE_AND_RETURN(scope, JSValue::encode(bytesValue(globalObject, bytes)));
}

// __bao_decode(bytes, fatal): the text of UTF-8 bytes; null if `fatal` and they are not valid
JSC_DEFINE_HOST_FUNCTION(decode, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto* view = dynamicDowncast<JSArrayBufferView>(callFrame->argument(0));
    if (!view)
        return JSValue::encode(jsNull());
    auto bytes = view->span();
    std::span text { reinterpret_cast<const char8_t*>(bytes.data()), bytes.size() };
    String result = callFrame->argument(1).isTrue() ? String::fromUTF8(text) : String::fromUTF8ReplacingInvalidSequences(text);
    if (result.isNull() && !text.empty())
        return JSValue::encode(jsNull());
    return JSValue::encode(jsString(globalObject->vm(), result.isNull() ? emptyString() : result));
}

// __bao_random(view): fills it from the system's source
JSC_DEFINE_HOST_FUNCTION(randomBytes, (JSGlobalObject*, CallFrame* callFrame))
{
    if (auto* view = dynamicDowncast<JSArrayBufferView>(callFrame->argument(0)))
        cryptographicallyRandomValues(std::span { static_cast<uint8_t*>(view->vector()), view->byteLength() });
    return callFrame->argument(0).isUndefined() ? JSValue::encode(jsUndefined()) : JSValue::encode(callFrame->argument(0));
}

// __bao_now(): milliseconds on the monotonic clock
JSC_DEFINE_HOST_FUNCTION(now, (JSGlobalObject*, CallFrame*))
{
    timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return JSValue::encode(jsNumber(t.tv_sec * 1e3 + t.tv_nsec / 1e6));
}

// __bao_arguments(): [this executable, the program's file, its arguments...]
JSC_DEFINE_HOST_FUNCTION(arguments, (JSGlobalObject* globalObject, CallFrame*))
{
    std::vector<String> texts;
    char path[4096];
    ssize_t n = readlink("/proc/self/exe", path, sizeof path);
    texts.push_back(n > 0 ? fromUTF8(std::string(path, n)) : "bao"_str);
    std::string file = state().file;
    if (!file.starts_with('/') && getcwd(path, sizeof path))
        file = std::string(path) + "/" + file;
    texts.push_back(fromUTF8(std::filesystem::path(file).lexically_normal().string()));
    for (auto& argument : state().arguments)
        texts.push_back(fromUTF8(argument));
    return JSValue::encode(textArray(globalObject, texts));
}

// __bao_env(): "NAME=value" for each variable
JSC_DEFINE_HOST_FUNCTION(environment, (JSGlobalObject* globalObject, CallFrame*))
{
    std::vector<String> texts;
    for (char** entry = environ; *entry; entry++)
        texts.push_back(fromUTF8(*entry));
    return JSValue::encode(textArray(globalObject, texts));
}

// __bao_system(name): facts about the process that have no better place
JSC_DEFINE_HOST_FUNCTION(systemFact, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    String name = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    char path[4096];
    if (name == "cwd"_s)
        return JSValue::encode(jsString(vm, fromUTF8(getcwd(path, sizeof path) ? path : "/")));
    if (name == "pid"_s)
        return JSValue::encode(jsNumber(getpid()));
    if (name == "tty1"_s || name == "tty2"_s)
        return JSValue::encode(jsBoolean(isatty(name == "tty1"_s ? 1 : 2)));
    if (name == "columns"_s) {
        winsize size;
        return JSValue::encode(!ioctl(1, TIOCGWINSZ, &size) && size.ws_col ? jsNumber(size.ws_col) : jsUndefined());
    }
    if (name == "rss"_s) {
        rusage usage;
        getrusage(RUSAGE_SELF, &usage);
        return JSValue::encode(jsNumber(usage.ru_maxrss * 1024.0));
    }
    return JSValue::encode(jsUndefined());
}

// __bao_exit(code)
JSC_DEFINE_HOST_FUNCTION(exitNow, (JSGlobalObject*, CallFrame* callFrame))
{
    finish(callFrame->argument(0).asInt32());
}

// __bao_exit_code(code): what to end with when nothing is left to do
JSC_DEFINE_HOST_FUNCTION(setExitCode, (JSGlobalObject*, CallFrame* callFrame))
{
    state().exitCode = callFrame->argument(0).asInt32();
    return JSValue::encode(jsUndefined());
}

// __bao_at_exit(run): `run()` runs when nothing is left to do
JSC_DEFINE_HOST_FUNCTION(atExit, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    state().atExit.set(globalObject->vm(), asObject(callFrame->argument(0)));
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
    add("__bao_write"_s, write, 2);
    add("__bao_error"_s, error, 1);
    add("__bao_on_timer"_s, onTimer, 1);
    add("__bao_timer"_s, timer, 2);
    add("__bao_timer_stop"_s, timerStop, 1);
    add("__bao_timer_ref"_s, timerRef, 2);
    add("__bao_immediate"_s, immediate, 1);
    add("__bao_uncaught"_s, uncaught, 1);
    add("__bao_op"_s, operation, 5);
    add("__bao_abort"_s, abort, 1);
    add("__bao_file"_s, file, 3);
    add("__bao_url"_s, parseURL, 2);
    add("__bao_url_set"_s, setURL, 3);
    add("__bao_encode"_s, encode, 1);
    add("__bao_decode"_s, decode, 2);
    add("__bao_random"_s, randomBytes, 1);
    add("__bao_now"_s, now, 0);
    add("__bao_arguments"_s, arguments, 0);
    add("__bao_env"_s, environment, 0);
    add("__bao_system"_s, systemFact, 1);
    add("__bao_exit"_s, exitNow, 1);
    add("__bao_exit_code"_s, setExitCode, 1);
    add("__bao_at_exit"_s, atExit, 1);
    add("__bao_transpile"_s, transpile, 2);
    add("__bao_serve"_s, serve, 4);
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
