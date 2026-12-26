// The global object: the ES module loader (files are found and read by the Eider core) and
// the few native functions the prelude is built on.
#include "host.h"

#include <JavaScriptCore/ControlFlowProfiler.h>
#include <JavaScriptCore/FunctionHasExecutedCache.h>
#include <JavaScriptCore/AbstractModuleRecord.h>
#include <JavaScriptCore/BigIntObject.h>
#include <JavaScriptCore/BuiltinNames.h>
#include <JavaScriptCore/CallData.h>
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
#include <JavaScriptCore/JSMapIterator.h>
#include <JavaScriptCore/JSONObject.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSSourceCode.h>
#include <JavaScriptCore/JSSetIterator.h>
#include <JavaScriptCore/JSSetIteratorInlines.h>
#include <JavaScriptCore/JSString.h>
#include <JavaScriptCore/JSTypedArrays.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/ParserError.h>
#include <JavaScriptCore/ProxyObject.h>
#include <JavaScriptCore/SourceCode.h>
#include <JavaScriptCore/SymbolObject.h>
#include <JavaScriptCore/TopExceptionScope.h>
#include <wtf/FileSystem.h>
#include <wtf/CryptographicallyRandomNumber.h>
#include <wtf/URL.h>
#include <wtf/text/Base64.h>
#include <wtf/text/StringToIntegerConversion.h>
#include <cstdio>
#include <unicode/ucnv.h>
#include <unicode/ucnv_cb.h>
#include <csignal>
#include <ctime>
#include <algorithm>
#include <fcntl.h>
#include <filesystem>
#include <grp.h>
#include <pwd.h>
#include <sys/stat.h>
#include <fstream>
#include <iterator>
#include <sys/ioctl.h>
#ifdef __linux__
#include <sys/inotify.h>
#endif
#include <termios.h>
#include <sys/resource.h>
#include <unistd.h>
#include <unordered_set>
#include <utility>

#include "baocore.h"
#include "prelude.h"

extern "C" bool bao_arm(); // host/bridge.cpp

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
// Ends the key of a module that a test mocks when the module itself is meant.
static constexpr auto kActual = "?actual"_s;

static std::string pathOf(const String& key)
{
    URL url({ }, key);
    return utf8(url.protocolIsFile() ? url.fileSystemPath() : key);
}

// What eider_load_module answers.
struct Load {
    enum { Module = 0, Unreadable = 1, Invalid = 2, CommonJS = 3, Either = 4 };
};

// The source of a `node:` module that bao has, by its name without the prefix.
static const char* builtinModule(const std::string& name)
{
    for (auto& module : kModules) {
        if (name == module.name)
            return module.source;
    }
    return nullptr;
}

// Names of Node's modules that bao may lack.
static bool isNodeModule(const std::string& name)
{
    static const std::unordered_set<std::string> names {
        "assert", "assert/strict", "async_hooks", "child_process", "cluster", "console", "constants", "crypto", "dgram",
        "diagnostics_channel", "dns", "dns/promises", "domain", "events", "http", "http2", "https", "inspector", "sqlite", "module", "net",
        "os", "path/posix", "perf_hooks", "punycode", "querystring", "readline", "readline/promises", "repl", "stream",
        "stream/consumers", "stream/promises", "stream/web", "string_decoder", "sys", "tls", "trace_events", "tty", "util",
        "util/types", "v8", "vm", "wasi", "worker_threads", "zlib",
    };
    return names.contains(name);
}

static String fromUTF8(const std::string& s)
{
    return String::fromUTF8ReplacingInvalidSequences(std::span { reinterpret_cast<const char8_t*>(s.data()), s.size() });
}

static int digitOf(char c)
{
    return c >= '0' && c <= '9' ? c - '0' : (c | 32) >= 'a' && (c | 32) <= 'f' ? (c | 32) - 'a' + 10 : -1;
}
// The module that a `data:` URL is.
static int loadData(const std::string& url)
{
    size_t comma = url.find(',');
    std::string type = url.substr(5, comma == std::string::npos ? comma : comma - 5), text;
    for (size_t i = comma == std::string::npos ? url.size() : comma + 1; i < url.size(); i++) {
        int high = url[i] == '%' && i + 2 < url.size() ? digitOf(url[i + 1]) : -1, low = high < 0 ? -1 : digitOf(url[i + 2]);
        if (low < 0)
            text.push_back(url[i]);
        else {
            text.push_back(static_cast<char>(high << 4 | low));
            i += 2;
        }
    }
    if (type.ends_with(";base64")) {
        auto bytes = base64Decode(String::fromUTF8(text.c_str()));
        text = bytes ? std::string(reinterpret_cast<const char*>(bytes->span().data()), bytes->size()) : std::string();
    }
    type = type.substr(0, type.find(';'));
    if (type == "application/json") {
        state().result = std::move(text);
        return Load::Module;
    }
    if (type != "text/javascript" && type != "application/javascript") {
        state().result = "Unknown module format: " + (type.empty() ? "text/plain" : type);
        return Load::Unreadable;
    }
    state().op.first = "js" + std::string(2, '\0') + url + '\0';
    state().op.second = std::move(text);
    return eider_transpile() ? Load::Invalid : Load::Module;
}

// Reads a module as eider_load_module does, also the one that is only on the command line.
static int loadModule(const std::string& path)
{
    if (!program.path.empty() && path == program.path) {
        state().op.first = "js" + std::string(2, '\0') + path + '\0';
        state().op.second = program.source;
        return eider_transpile() ? Load::Invalid : Load::Module;
    }
    if (path.starts_with("data:"))
        return loadData(path);
    if (path != state().evalPath) {
        loaded(path);
        if (auto text = state().given.extract(path)) {
            state().op.first = std::move(text.mapped());
            return eider_load_text(path.c_str());
        }
        return eider_load_module(path.c_str(), path == state().testFile);
    }
    auto transpiled = [](std::string source) {
        state().op.first = std::string("tsx\0\0[eval]\0", 13);
        state().op.second = std::move(source);
        return !eider_transpile();
    };
    const std::string& source = state().evalSource;
    if (transpiled(source))
        return Load::Module;
    // `bao -p` with more than an expression (host/main.cpp): the value of its last statement.
    constexpr std::string_view start = "console.log((", end = "\n))";
    if (source.starts_with(start) && source.ends_with(end) && transpiled(source.substr(start.size(), source.size() - start.size() - end.size()))) {
        std::string text;
        for (char c : state().result) {
            char escaped[8];
            if (static_cast<unsigned char>(c) < 32 || c == '"' || c == '\\') {
                snprintf(escaped, sizeof escaped, "\\u%04x", static_cast<unsigned char>(c));
                text += escaped;
            } else
                text += c;
        }
        if (transpiled("Object.assign(globalThis, { require, module, exports: module.exports }); console.log(require('vm').runInThisContext(\"" + text + "\", '[eval]'));"))
            return Load::Module;
    }
    transpiled(source); // for its error
    return Load::Invalid;
}

// Finds a module: true and its path or `node:` name in state().result, or false and why not.
static bool findModule(const std::string& specifier, const std::string& referrer, bool require)
{
    if (specifier.starts_with("data:")) {
        state().result = specifier;
        return true;
    }
    // As in Node, its own modules come before a package of the same name, with the prefix or without.
    bool node = specifier.starts_with("node:");
    std::string name = node ? specifier.substr(5) : specifier;
    if (specifier.starts_with("bao:") && !builtinModule(name)) {
        state().result = "bao has no such module";
        return false;
    }
    // Tests written for these get bao's own functions of the same names.
    if (!state().testFile.empty() && (name == "vitest" || name == "@jest/globals"))
        name = "bao:test";
    // A few have no name without the prefix.
    if ((node || name != "test") && (builtinModule(name) || (node && isNodeModule(name)))) {
        state().result = "node:" + name;
        return true;
    }
    if (!state().evalPath.empty() && (specifier == "./[eval].tsx" || specifier == state().evalPath)) {
        state().result = state().evalPath;
        return true;
    }
    if (!program.path.empty() && specifier == program.path) {
        state().result = program.path;
        return true;
    }
    if (specifier.find('\0') != std::string::npos) { // the core takes C strings
        state().result = "a NUL byte in the name";
        return false;
    }
    static const auto keeps = [](const char* option, const char* variable) {
        const char* value = getenv(variable);
        return std::find(nodeOptions.begin(), nodeOptions.end(), option) != nodeOptions.end() || (value && !strcmp(value, "1"));
    };
    static const bool keepsLinks = keeps("--preserve-symlinks", "NODE_PRESERVE_SYMLINKS"),
                      keepsMain = keeps("--preserve-symlinks-main", "NODE_PRESERVE_SYMLINKS_MAIN");
    if (!eider_resolve_module(specifier.c_str(), referrer.c_str(), require + 2 * (referrer.empty() ? keepsMain : keepsLinks)))
        return true;
    if (!isNodeModule(name))
        return false;
    state().result = "node:" + name;
    return true;
}

// Calls a function of the prelude's that answers a module's source.
static String describeModule(JSGlobalObject* globalObject, const std::string& key, const std::string* names, bool entry)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    MarkedArgumentBuffer arguments;
    arguments.append(jsString(globalObject->vm(), fromUTF8(key)));
    arguments.append(names ? JSValue(jsString(globalObject->vm(), fromUTF8(*names))) : jsUndefined());
    arguments.append(jsBoolean(entry));
    JSValue source = call(globalObject, state().describe.get(), arguments, "not a function"_s);
    RETURN_IF_EXCEPTION(scope, { });
    RELEASE_AND_RETURN(scope, source.toWTFString(globalObject));
}

static JSObject* codedError(JSGlobalObject*, JSObject*, ASCIILiteral code);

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
    if (origin.url().isEmpty()) { // from node:vm, which has no place to look from
        throwException(globalObject, scope, codedError(globalObject, createTypeError(globalObject, "A dynamic import callback was not specified."_s), "ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING"_s));
        return rejected();
    }
    // A script of another context gets the program's modules.
    auto* result = JSC::importModule(reinterpret_cast<JSGlobalObject*>(state().global), Identifier::fromString(vm, specifier),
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
    bool actual = String(key.impl()).endsWith(kActual);
    std::string referrer;
    if (!referrerValue.isUndefined()) {
        const Identifier id = referrerValue.toPropertyKey(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        if (!id.isSymbol())
            referrer = pathOf(String(id.impl()));
    }

    if (!findModule(specifier, referrer, false)) {
        std::string message = referrer.empty() && state().result == "no such file" ? "Cannot find module '" + specifier + "'" : "Cannot import \"" + specifier + "\"" + (referrer.empty() ? "" : " from " + referrer) + ": " + state().result;
        JSObject* error = createTypeError(globalObject, fromUTF8(message));
        error->putDirect(vm, Identifier::fromString(vm, "code"_s), jsString(vm, String("ERR_MODULE_NOT_FOUND"_s)));
        throwException(globalObject, scope, error);
        return { };
    }
    if (state().result.starts_with("node:") || state().result.starts_with("data:"))
        return Identifier::fromString(vm, fromUTF8(state().result));
    String url = URL::fileURLWithFileSystemPath(String::fromUTF8(state().result.c_str())).string();
    return Identifier::fromString(vm, actual ? makeString(url, kActual) : url);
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
    if (path.starts_with("node:") || (state().mocked.contains(path) && !moduleKey.endsWith(kActual))) {
        String source = describeModule(globalObject, path, nullptr, false);
        RETURN_IF_EXCEPTION(scope, promise->rejectWithCaughtException(vm, scope));
        auto code = makeSource(source, SourceOrigin { url }, SourceTaintedOrigin::Untainted, moduleKey, TextPosition(), SourceProviderSourceType::Module);
        auto* sourceCode = JSSourceCode::create(vm, WTF::move(code));
        scope.release();
        promise->resolve(globalObject, vm, sourceCode);
        return promise;
    }
    bool entry = !std::exchange(state().loaded, true);
    int kind = loadModule(path);
    if (kind == Load::CommonJS && !(parameters && parameters->type() == ScriptFetchParameters::Type::JSON)) {
        std::string& js = state().commonjs[path] = std::move(state().result);
        state().op.first = js;
        if (eider_module_names(path.c_str())) {
            promise->reject(vm, createError(globalObject, fromUTF8(state().result)));
            return promise;
        }
        std::string names = std::move(state().result);
        String source = describeModule(globalObject, path, &names, entry);
        RETURN_IF_EXCEPTION(scope, promise->rejectWithCaughtException(vm, scope));
        auto* sourceCode = JSSourceCode::create(vm, makeSource(source, SourceOrigin { url }, SourceTaintedOrigin::Untainted, "bao:commonjs"_s, TextPosition(), SourceProviderSourceType::Module));
        scope.release();
        promise->resolve(globalObject, vm, sourceCode);
        return promise;
    }
    if (kind == Load::Unreadable || kind == Load::Invalid) {
        if (kind == Load::Invalid) { // TypeScript that is not valid; the text says where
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
    if (state().coverage && !json)
        state().covered.emplace_back(path, code);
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
        {
        VM& vm = globalObject->vm();
        state().rejected.push_back({ { vm, promise }, { vm, vm.asyncContext() } });
    }
}

// From work the engine ran on its own run loop, such as a FinalizationRegistry callback.
void GlobalObject::uncaughtException(JSGlobalObject* globalObject, Exception* exception)
{
    if (state().stopping || programHandles(globalObject, exception->value()))
        return;
    state().failed = true;
    printError(globalObject, exception->value());
}

bool programHandles(JSGlobalObject* globalObject, JSValue value, JSPromise* promise)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    auto* run = state().onError.get();
    if (!run || state().failed)
        return false;
    MarkedArgumentBuffer arguments;
    arguments.append(value);
    arguments.append(promise ? JSValue(promise) : jsUndefined());
    JSValue answer = call(globalObject, run, arguments, "not a function"_s);
    if (vm.hasPendingTerminationException()) { // a worker, which has told of the error and stops
        scope.clearException();
        state().stopping = true;
        return true;
    }
    if (auto* thrown = scope.exception()) { // by the listener itself
        JSValue error = thrown->value();
        scope.clearException();
        state().onError.clear();
        printError(globalObject, error);
        if (state().worker) {
            state().failed = true;
            return true;
        }
        finish(7);
    }
    return answer.isTrue();
}

// __bao_on_error(run): `run(error, promise)` answers whether the program dealt with an error
JSC_DEFINE_HOST_FUNCTION(onTicks, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    state().runTicks.set(globalObject->vm(), asObject(callFrame->argument(0)));
    return JSValue::encode(jsUndefined());
}

// __bao_tick(): process.nextTick was given something, and had nothing before
JSC_DEFINE_HOST_FUNCTION(tick, (JSGlobalObject*, CallFrame*))
{
    state().ticks = true;
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(onError, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    state().onError.set(globalObject->vm(), asObject(callFrame->argument(0)));
    return JSValue::encode(jsUndefined());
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

// __bao_on_module(describe): `describe(key, names, entry)` answers the source of an ES module
// that stands for the `node:` or CommonJS module `key` (js/modules.js)
JSC_DEFINE_HOST_FUNCTION(onModule, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    state().describe.set(globalObject->vm(), asObject(callFrame->argument(0)));
    return JSValue::encode(jsUndefined());
}

static JSObject* codedError(JSGlobalObject* globalObject, JSObject* error, ASCIILiteral code)
{
    VM& vm = globalObject->vm();
    error->putDirect(vm, Identifier::fromString(vm, "code"_s), jsString(vm, String(code)));
    return error;
}

// __bao_resolve(specifier, file): the path or `node:` name of what `require(specifier)` in `file` loads
JSC_DEFINE_HOST_FUNCTION(resolveRequired, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    std::string specifier = bytesOf(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    std::string referrer = bytesOf(globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, { });
    if (!findModule(specifier, referrer, true)) {
        std::string message = "Cannot find module '" + specifier + "' from " + referrer + ": " + state().result;
        throwException(globalObject, scope, codedError(globalObject, createError(globalObject, fromUTF8(message)), "MODULE_NOT_FOUND"_s));
        return { };
    }
    if (state().result.ends_with(".json")) // js/modules.js reads these itself
        loaded(state().result);
    return JSValue::encode(jsString(vm, fromUTF8(state().result)));
}

// CommonJS runs as the body of a function, which begins on the file's first line, so that the lines
// in errors are those of the file. (The engine has no line before the first.) Only the columns of the
// first line are further on by the length of this.
static constexpr auto kCommonJSStart = "(function (exports, require, module, __filename, __dirname) {"_s;
// Around bao's own modules, with js/modules.js's OWN
static constexpr auto kBuiltinStart = "(function (process, Buffer, URL, URLSearchParams, setTimeout, clearTimeout, setInterval, clearInterval, setImmediate, clearImmediate, queueMicrotask, performance, AbortController, AbortSignal, Event, EventTarget, TextEncoder, TextDecoder) { return "_s;

static SourceCode commonJSSource(const std::string& js, const std::string& path, const URL& url)
{
    std::string_view body = js;
    std::string start = body.starts_with("#!") ? "//" : "";
    if (path.starts_with("node:"))
        return makeSource(makeString(kBuiltinStart, kCommonJSStart, fromUTF8(js), "\n})})"_s), SourceOrigin { url }, SourceTaintedOrigin::Untainted, fromUTF8(path));
    return makeSource(makeString(kCommonJSStart, fromUTF8(start + js), "\n})"_s), SourceOrigin { url }, SourceTaintedOrigin::Untainted, fromUTF8(path));
}

// The rest of a syntax error's place, after the line number: the column, and the line itself.
std::string columnAndText(const SourceCode& code, const ParserError& error)
{
    String source = code.provider()->source().toString();
    const JSTextPosition& at = error.token().m_startPosition;
    if (at.column() < 0 || at.offset > static_cast<int>(source.length()))
        return { };
    unsigned start = at.lineStartOffset;
    if (!start && source.startsWith(kCommonJSStart) && at.offset >= static_cast<int>(kCommonJSStart.length()))
        start = kCommonJSStart.length();
    int column = at.offset - static_cast<int>(start);
    unsigned end = start;
    while (end < source.length() && source[end] != '\n' && source[end] != '\r')
        end++;
    String text = source.substring(start, end - start);
    std::string place = ":" + std::to_string(column + 1);
    if (text.length() > 200) // minified code
        return place;
    std::string mark;
    for (int i = 0; i < column; i++)
        mark += text[i] == '\t' ? '\t' : ' ';
    return place + "\n    " + utf8(text) + "\n    " + mark + "^";
}

// file:line:column, the line and a mark below it, for a script that starts anywhere in its file.
String placeOf(const SourceCode& code, const ParserError& error)
{
    int line = code.firstLine().zeroBasedInt() + 1;
    String before = code.provider()->source().toString().left(std::max(0, error.token().m_startPosition.lineStartOffset));
    for (unsigned i = 0; i < before.length(); i++)
        line += before[i] == '\n';
    return makeString(code.provider()->sourceURL(), ':', line, fromUTF8(columnAndText(code, error)));
}

static EncodedJSValue commonJSFunction(JSGlobalObject* globalObject, const std::string& js, const std::string& path, const URL& url)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    NakedPtr<Exception> exception;
    SourceCode code = commonJSSource(js, path, url);
    if (state().coverage && !path.starts_with("node:"))
        state().covered.emplace_back(path, code);
    JSValue run = JSC::evaluate(globalObject, code, JSValue(), exception);
    if (exception) {
        // The only thing that can go wrong is the syntax. The engine's error has no place in it.
        VM& vm = globalObject->vm();
        ParserError error;
        checkSyntax(vm, code, error);
        if (auto* thrown = dynamicDowncast<ErrorInstance>(exception->value()); thrown && error.isValid()) {
            String before = code.provider()->source().toString().left(std::max(0, error.token().m_startPosition.lineStartOffset));
            size_t line = 1;
            for (unsigned i = 0; i < before.length(); i++)
                line += before[i] == '\n';
            thrown->putDirect(vm, vm.propertyNames->stack, jsString(vm, fromUTF8(path + ":" + std::to_string(line) + columnAndText(code, error))), static_cast<unsigned>(PropertyAttribute::DontEnum));
        }
        throwException(globalObject, scope, exception.get());
        return { };
    }
    return JSValue::encode(run);
}

// __bao_builtin(name): the function that runs a `node:` module, or undefined if bao lacks it
JSC_DEFINE_HOST_FUNCTION(loadBuiltin, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    std::string name = bytesOf(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    const char* source = builtinModule(name);
    if (!source)
        return JSValue::encode(jsUndefined());
    RELEASE_AND_RETURN(scope, commonJSFunction(globalObject, source, "node:" + name, URL({ }, fromUTF8("node:" + name))));
}

// __bao_commonjs(path, text): the function that runs a CommonJS module, or undefined for an ES module.
// The text is that of the file, if it is not given.
JSC_DEFINE_HOST_FUNCTION(loadCommonJS, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    std::string path = bytesOf(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    std::string js;
    auto read = state().commonjs.extract(path);
    bool given = callFrame->argument(1).isString();
    if (read && !given)
        js = std::move(read.mapped());
    else {
        if (given) {
            state().op.first = bytesOf(globalObject, callFrame->argument(1));
            RETURN_IF_EXCEPTION(scope, { });
        }
        int kind = given ? eider_load_text(path.c_str()) : loadModule(path);
        if (kind == Load::Module) {
            if (given)
                state().given[path] = std::move(state().result);
            return JSValue::encode(jsUndefined());
        }
        js = std::move(state().result);
        if (kind != Load::CommonJS && kind != Load::Either) {
            String why = kind == Load::Invalid ? fromUTF8(js) : fromUTF8("Cannot read " + path + ": " + js);
            throwException(globalObject, scope, kind == Load::Invalid ? createSyntaxError(globalObject, why) : createError(globalObject, why));
            return { };
        }
    }
    RELEASE_AND_RETURN(scope, commonJSFunction(globalObject, js, path, URL::fileURLWithFileSystemPath(fromUTF8(path))));
}

// __bao_mock(path): imports of this file get what `require` answers for it (js/modules.js)
JSC_DEFINE_HOST_FUNCTION(mockModule, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    std::string path = bytesOf(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    state().mocked.insert(std::move(path));
    return JSValue::encode(jsUndefined());
}

// __bao_context(), __bao_set_context(value): the value that the engine carries over promise
// reactions and `await` (engine/patches/async-context.patch)
JSC_DEFINE_HOST_FUNCTION(asyncContext, (JSGlobalObject* globalObject, CallFrame*))
{
    JSValue value = globalObject->vm().asyncContext();
    return JSValue::encode(value ? value : jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(setAsyncContext, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    JSValue value = callFrame->argument(0);
    globalObject->vm().setAsyncContext(value.isUndefined() ? JSValue() : value);
    return JSValue::encode(jsUndefined());
}

// __bao_names(array): its own keys that are not indexes; nothing for a proxy
JSC_DEFINE_HOST_FUNCTION(names, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* object = callFrame->argument(0).getObject();
    if (!object || object->type() == ProxyObjectType)
        return JSValue::encode(jsUndefined());
    PropertyNameArrayBuilder found(vm, PropertyNameMode::StringsAndSymbols, PrivateSymbolMode::Exclude);
    object->getOwnNonIndexPropertyNames(globalObject, found, DontEnumPropertiesMode::Include);
    RETURN_IF_EXCEPTION(scope, { });
    MarkedArgumentBuffer all;
    for (auto& name : found)
        all.append(name.isSymbol() ? JSValue(Symbol::create(vm, static_cast<SymbolImpl&>(*name.impl()))) : JSValue(jsString(vm, name.string())));
    RELEASE_AND_RETURN(scope, JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), all)));
}

// __bao_kind(value): what an object is, whatever its prototype and its tag say; undefined for a plain one
JSC_DEFINE_HOST_FUNCTION(kind, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto* object = callFrame->argument(0).getObject();
    auto name = [&](ASCIILiteral text) { return JSValue::encode(jsNontrivialString(vm, text)); };
    if (!object)
        return JSValue::encode(jsUndefined());
    switch (object->type()) {
    case JSFunctionType: case InternalFunctionType: return name("Function"_s);
    case BooleanObjectType: return name("Boolean"_s);
    case NumberObjectType: return name("Number"_s);
    case StringObjectType: case DerivedStringObjectType: return name("String"_s);
    case ErrorInstanceType: return name("Error"_s);
    case DirectArgumentsType: case ScopedArgumentsType: case ClonedArgumentsType: return name("Arguments"_s);
    case ArrayType: case DerivedArrayType: return name("Array"_s);
    case ArrayBufferType: return uncheckedDowncast<JSArrayBuffer>(object)->isShared() ? name("SharedArrayBuffer"_s) : name("ArrayBuffer"_s);
    case DataViewType: return name("DataView"_s);
    case ModuleNamespaceObjectType: return name("Module"_s);
    case RegExpObjectType: return name("RegExp"_s);
    case JSDateType: return name("Date"_s);
    case ProxyObjectType: return name("Proxy"_s);
    case JSGeneratorType: case JSAsyncGeneratorType: return name("Generator"_s);
    case JSMapIteratorType: return name("Map Iterator"_s);
    case JSSetIteratorType: return name("Set Iterator"_s);
    case JSPromiseType: return name("Promise"_s);
    case JSMapType: return name("Map"_s);
    case JSSetType: return name("Set"_s);
    case JSWeakMapType: return name("WeakMap"_s);
    case JSWeakSetType: return name("WeakSet"_s);
    default: break;
    }
    if (isTypedArrayType(object->type()))
        return name("TypedArray"_s);
    if (dynamicDowncast<SymbolObject>(object))
        return name("Symbol"_s);
    if (dynamicDowncast<BigIntObject>(object))
        return name("BigInt"_s);
    return JSValue::encode(jsUndefined());
}

// __bao_inside(value): what a program cannot see: [kind, …]. 1: a proxy, its target and handler,
// or null for both; 2: a promise, its state and its result; 3: an iterator of a map and 4: of a
// set, whether it gives entries, and what is left.
JSC_DEFINE_HOST_FUNCTION(inside, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue value = callFrame->argument(0);
    MarkedArgumentBuffer all;
    auto rest = [&](int kind, auto* old) {
        using Iterator = std::remove_pointer_t<decltype(old)>;
        // A copy, as reading moves it.
        auto* copy = Iterator::create(vm, old->structure(), old->iteratedObject(), old->kind());
        for (auto field : { Iterator::Field::Entry, Iterator::Field::Storage }) {
            if (JSValue value = old->internalField(field).get())
                copy->internalField(field).set(vm, copy, value);
        }
        all.append(jsNumber(kind));
        all.append(jsBoolean(old->kind() == IterationKind::Entries));
        return copy;
    };
    if (auto* proxy = dynamicDowncast<ProxyObject>(value)) {
        all.append(jsNumber(1));
        all.append(proxy->isRevoked() ? jsNull() : JSValue(proxy->target()));
        all.append(proxy->isRevoked() ? jsNull() : proxy->handler());
    } else if (auto* promise = dynamicDowncast<JSPromise>(value)) {
        all.append(jsNumber(2));
        all.append(jsNumber(static_cast<int>(promise->status())));
        all.append(promise->status() == JSPromise::Status::Pending ? jsUndefined() : promise->result());
    } else if (auto* iterator = dynamicDowncast<JSMapIterator>(value)) {
        auto* copy = rest(3, iterator);
        for (auto next = copy->nextWithAdvance(vm); next.key; next = copy->nextWithAdvance(vm)) {
            if (copy->kind() != IterationKind::Values)
                all.append(next.key);
            if (copy->kind() != IterationKind::Keys)
                all.append(next.value);
        }
    } else if (auto* iterator = dynamicDowncast<JSSetIterator>(value)) {
        auto* copy = rest(4, iterator);
        for (JSValue next = copy->nextWithAdvance(vm); next; next = copy->nextWithAdvance(vm)) {
            all.append(next);
            if (copy->kind() == IterationKind::Entries)
                all.append(next);
        }
    } else
        return JSValue::encode(jsUndefined());
    RELEASE_AND_RETURN(scope, JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), all)));
}

// __bao_coverage(): for each module that ran, its path, its JavaScript, and numbers: how many
// blocks, then the start, the end and how often it ran of each, then the same of the functions.
JSC_DEFINE_HOST_FUNCTION(coverage, (JSGlobalObject* globalObject, CallFrame*))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    MarkedArgumentBuffer all;
    if (vm.controlFlowProfiler()) {
        for (auto& [path, code] : state().covered) {
            SourceID id = code.provider()->asID();
            auto blocks = vm.controlFlowProfiler()->getBasicBlocksForSourceID(id, vm);
            MarkedArgumentBuffer numbers;
            numbers.append(jsNumber(blocks.size()));
            for (auto& block : blocks) {
                numbers.append(jsNumber(block.m_startOffset));
                numbers.append(jsNumber(block.m_endOffset));
                numbers.append(jsNumber(block.m_hasExecuted ? std::max<size_t>(1, block.m_executionCount) : 0));
            }
            if (vm.functionHasExecutedCache()) {
                for (auto& [executed, start, end] : vm.functionHasExecutedCache()->getFunctionRanges(id)) {
                    numbers.append(jsNumber(start));
                    numbers.append(jsNumber(end));
                    numbers.append(jsNumber(executed ? 1 : 0));
                }
            }
            all.append(jsString(vm, fromUTF8(path)));
            all.append(jsString(vm, code.provider()->source().toString()));
            all.append(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), numbers));
            RETURN_IF_EXCEPTION(scope, { });
        }
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), all)));
}

// __bao_require_module(path, actual): the namespace of an ES module, loaded and run now. Promise
// reactions that are waiting run too, as loading a module takes a few of them.
JSC_DEFINE_HOST_FUNCTION(requireModule, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    std::string path = bytesOf(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    String key = URL::fileURLWithFileSystemPath(fromUTF8(path)).string();
    if (callFrame->argument(1).isTrue())
        key = makeString(key, kActual);
    auto* promise = JSC::importModule(globalObject, Identifier::fromString(vm, key), Identifier::fromString(vm, emptyString()), nullptr, nullptr);
    RETURN_IF_EXCEPTION(scope, { });
    vm.drainMicrotasks();
    RETURN_IF_EXCEPTION(scope, { });
    switch (promise->status()) {
    case JSPromise::Status::Fulfilled:
        return JSValue::encode(promise->result());
    case JSPromise::Status::Rejected:
        promise->markAsHandled();
        throwException(globalObject, scope, promise->result());
        return { };
    case JSPromise::Status::Pending:
        break;
    }
    throwException(globalObject, scope, codedError(globalObject, createError(globalObject,
        fromUTF8("Cannot require " + path + ": it is an ES module with a top-level await, or it is being loaded already; use import()")), "ERR_REQUIRE_ASYNC_MODULE"_s));
    return { };
}

// __bao_write(fd, text or bytes)
JSC_DEFINE_HOST_FUNCTION(write, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    FILE* out = callFrame->argument(0).asNumber() == 2 ? stderr : stdout;
    std::string bytes = bytesOf(globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, { });
    errno = 0;
    fwrite(bytes.data(), 1, bytes.size(), out);
    int error = ferror(out) ? errno ? errno : EIO : 0;
    clearerr(out);
    return JSValue::encode(jsNumber(error)); // 0, or why it could not be written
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

// __bao_immediate(id): runs `fire(id)` once the events that are ready now have had a chance.
// __bao_immediate(id, 1): the program does not stay alive for it; 2: it does again
JSC_DEFINE_HOST_FUNCTION(immediate, (JSGlobalObject*, CallFrame* callFrame))
{
    JSValue how = callFrame->argument(1);
    queue({ .kind = Op::Immediate, .id = callFrame->argument(0).asAnyInt(), .number = how.isInt32() ? how.asInt32() : 0 });
    return JSValue::encode(jsUndefined());
}

// __bao_uncaught(value): ends the program at once, unless it listens for such errors
JSC_DEFINE_HOST_FUNCTION(uncaught, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    if (programHandles(globalObject, callFrame->argument(0)))
        return JSValue::encode(jsUndefined());
    if (state().worker)
        return JSValue::encode(jsUndefined());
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

// __bao_queue(id, kind, number, first, second): an operation that nobody waits for
JSC_DEFINE_HOST_FUNCTION(queueOnly, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    std::string first = bytesOf(globalObject, callFrame->argument(3));
    RETURN_IF_EXCEPTION(scope, { });
    std::string second = bytesOf(globalObject, callFrame->argument(4));
    RETURN_IF_EXCEPTION(scope, { });
    // A descriptor that the core takes over never blocks from here on. Not later, by the core: a
    // child process that gets the same one has made it block again by then.
    if (constexpr int kAdopt = 22; callFrame->argument(1).asInt32() == kAdopt) {
        int fd = static_cast<int>(callFrame->argument(2).asAnyInt() / 4);
        fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK);
    }
    queue({ .kind = static_cast<Op::Kind>(callFrame->argument(1).asInt32()), .id = callFrame->argument(0).asAnyInt(), .number = callFrame->argument(2).asAnyInt(),
        .first = std::move(first), .second = std::move(second) });
    return JSValue::encode(jsUndefined());
}

// __bao_on_event(tell): `tell(connection, kind, bytes)` runs when something happens on one
JSC_DEFINE_HOST_FUNCTION(onEvent, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    state().event.set(globalObject->vm(), asObject(callFrame->argument(0)));
    return JSValue::encode(jsUndefined());
}

int64_t sharedPort(const std::string& host, int port, bool listening);
int64_t givenPort(int fd);

// The socket times 65536 plus the real port. A host that starts with `+` shares the port with other
// programs that ask for the same, and one that starts with `#` is a socket that is there already.
static int64_t listenOn(const std::string& host, int port)
{
    if (!host.starts_with('+') && !host.starts_with('#'))
        return eider_listen(host.c_str(), port);
    int64_t listening = host[0] == '#' ? givenPort(atoi(host.c_str() + 1)) : sharedPort(host.substr(1), port, true);
    if (listening < 0)
        state().result = strerror(static_cast<int>(-listening));
    return listening;
}

// __bao_listen(id, host, port, tls): the socket times 65536 plus the real port; connections come as events of `id`
JSC_DEFINE_HOST_FUNCTION(listenRaw, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    std::string host = bytesOf(globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, { });
    int64_t listening = listenOn(host, callFrame->argument(2).asInt32());
    if (listening < 0) {
        throwException(globalObject, scope, createError(globalObject, fromUTF8(state().result)));
        return { };
    }
    std::string tls = bytesOf(globalObject, callFrame->argument(3));
    RETURN_IF_EXCEPTION(scope, { });
    // For the id 0 it only listens, and other programs take the connections.
    if (int64_t id = callFrame->argument(0).asAnyInt())
        queue({ .kind = Op::Listen, .id = id, .number = listening, .first = std::move(tls) });
    return JSValue::encode(jsNumber(static_cast<double>(listening)));
}

int64_t udpCall(int call, int fd, const std::string& first, const std::string& second, int64_t a, int64_t b, std::string& answer);

// __bao_udp(call, socket, first, second, a, b): see host/udp.cpp. Bytes, or a number: minus the
// system's error number if it is negative.
JSC_DEFINE_HOST_FUNCTION(udp, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    std::string texts[2], answer;
    for (int i = 0; i < 2; i++) {
        texts[i] = bytesOf(globalObject, callFrame->argument(2 + i));
        RETURN_IF_EXCEPTION(scope, { });
    }
    auto number = [&](int i) { JSValue v = callFrame->argument(i); return v.isNumber() ? static_cast<int64_t>(v.asNumber()) : 0; };
    int64_t n = udpCall(static_cast<int>(number(0)), static_cast<int>(number(1)), texts[0], texts[1], number(4), number(5), answer);
    if (n < 0 || answer.empty())
        return JSValue::encode(jsNumber(static_cast<double>(n)));
    RELEASE_AND_RETURN(scope, JSValue::encode(bytesValue(globalObject, answer)));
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

// __bao_crypto(head, arguments): does it now, and answers its result as bytes
JSC_DEFINE_HOST_FUNCTION(cryptoNow, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    state().op.first = bytesOf(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    state().op.second = bytesOf(globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, { });
    if (eider_crypto()) {
        throwException(globalObject, scope, createError(globalObject, fromUTF8(state().result)));
        return { };
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(bytesValue(globalObject, state().result)));
}

// __bao_hold(operation, on), __bao_signal(number, on): see Op
JSC_DEFINE_HOST_FUNCTION(hold, (JSGlobalObject*, CallFrame* callFrame))
{
    queue({ .kind = Op::Hold, .id = callFrame->argument(0).asAnyInt(), .number = callFrame->argument(1).isTrue() });
    return JSValue::encode(jsUndefined());
}
JSC_DEFINE_HOST_FUNCTION(signalWanted, (JSGlobalObject*, CallFrame* callFrame))
{
    if (state().worker) // they are the main thread's
        return JSValue::encode(jsUndefined());
    int64_t id = callFrame->argument(0).asAnyInt();
    bool on = callFrame->argument(1).isTrue();
    // One that takes back another still waiting leaves things as they are: the signal must not be
    // caught for a moment in which no one listens.
    auto& ops = state().ops;
    for (size_t i = ops.size(); i--;) {
        if (ops[i].kind == Op::Signal && ops[i].id == id && !!ops[i].number != on) {
            ops.erase(ops.begin() + i);
            return JSValue::encode(jsUndefined());
        }
    }
    queue({ .kind = Op::Signal, .id = id, .number = on });
    return JSValue::encode(jsUndefined());
}

// __bao_kill(process, signal): 0, or the system's error number
JSC_DEFINE_HOST_FUNCTION(killProcess, (JSGlobalObject*, CallFrame* callFrame))
{
    return JSValue::encode(jsNumber(::kill(callFrame->argument(0).asInt32(), callFrame->argument(1).asInt32()) ? errno : 0));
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

// __bao_serve(id, host, port, dispatch, tls): the real port. `dispatch(request, server, method,
// target, headers, body)` runs for each request; there is one for all servers.
JSC_DEFINE_HOST_FUNCTION(serve, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    std::string host = bytesOf(globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, { });
    int64_t listening = listenOn(host, callFrame->argument(2).asInt32());
    if (listening < 0) {
        throwException(globalObject, scope, createError(globalObject, fromUTF8(state().result)));
        return { };
    }
    state().dispatch.set(vm, asObject(callFrame->argument(3)));
    // Without options JavaScript queues the start itself, with this number.
    if (callFrame->argument(4).isUndefined())
        return JSValue::encode(jsNumber(static_cast<double>(listening)));
    std::string tls = bytesOf(globalObject, callFrame->argument(4));
    RETURN_IF_EXCEPTION(scope, { });
    queue({ .kind = Op::Serve, .id = callFrame->argument(0).asAnyInt(), .number = listening, .first = std::move(tls) });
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
    if (respondDirectly(callFrame->argument(0).asAnyInt(), callFrame->argument(1).asInt32(), headers, body))
        return JSValue::encode(jsUndefined());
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

// Instead of ICU's own, which writes U+001A for some bytes, and takes an ASCII byte along with
// one before it that makes no character with it.
static void U_CALLCONV replaceInvalid(const void*, UConverterToUnicodeArgs* args, const char* units, int32_t length, UConverterCallbackReason reason, UErrorCode* error)
{
    if (reason > UCNV_IRREGULAR)
        return;
    *error = U_ZERO_ERROR;
    char16_t text[2] = { 0xfffd };
    int32_t n = 1;
    if (reason == UCNV_UNASSIGNED && length == 2 && !(units[1] & 0x80))
        text[n++] = static_cast<unsigned char>(units[1]);
    ucnv_cbToUWriteUChars(args, text, n, 0, error);
}

// __bao_converter(encoding, fatal): a converter from an encoding with several bytes for a character
struct Converter {
    UConverter* icu;
    bool fatal, big5, japanese;
};
static thread_local std::vector<Converter> converters(1);
JSC_DEFINE_HOST_FUNCTION(openConverter, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    std::string name = bytesOf(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    bool fatal = callFrame->argument(1).toBoolean(globalObject);
    static constexpr std::pair<const char*, const char*> names[] = {
        { "gbk", "gb18030" }, { "gb18030", "gb18030" }, { "big5", "Big5-HKSCS" }, { "euc-jp", "EUC-JP" },
        { "iso-2022-jp", "ISO-2022-JP" }, { "shift_jis", "ibm-943_P15A-2003" }, { "euc-kr", "windows-949-2000" },
    };
    for (auto& [key, icu] : names) {
        if (name != key)
            continue;
        UErrorCode error = U_ZERO_ERROR;
        UConverter* converter = ucnv_open(icu, &error);
        if (U_FAILURE(error))
            break;
        ucnv_setToUCallBack(converter, fatal ? UCNV_TO_U_CALLBACK_STOP : replaceInvalid, nullptr, nullptr, nullptr, &error);
        converters.push_back({ converter, fatal, name == "big5", name == "shift_jis" });
        return JSValue::encode(jsNumber(converters.size() - 1));
    }
    throwException(globalObject, scope, createRangeError(globalObject, fromUTF8("TextDecoder: the encoding " + name + " is not supported")));
    return { };
}
// __bao_convert(converter, bytes, last): the text, or null for bytes that are not valid
JSC_DEFINE_HOST_FUNCTION(convert, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto* view = dynamicDowncast<JSArrayBufferView>(callFrame->argument(1));
    size_t which = static_cast<size_t>(callFrame->argument(0).asNumber());
    auto [converter, fatal, big5, japanese] = converters[which];
    auto bytes = view->span();
    const char* from = reinterpret_cast<const char*>(bytes.data());
    const char* end = from + bytes.size();
    const char* start = from;
    bool last = callFrame->argument(2).toBoolean(globalObject);
    std::u16string out;
    UErrorCode error;
    do {
        char16_t buffer[4096];
        char16_t* to = buffer;
        int32_t places[4096];
        const char* before = from;
        error = U_ZERO_ERROR;
        ucnv_toUnicode(converter, &to, buffer + 4096, &from, end, big5 ? places : nullptr, last, &error);
        for (char16_t* c = buffer; c < to; c++) {
            if (japanese && (*c == 0x1a || *c == 0x1c || *c == 0x7f))
                *c = *c == 0x1a ? 0x7f : *c == 0x1c ? 0x1a : 0x1c; // IBM's table has them in another order
            if (!big5 || *c < 0xe000 || *c > 0xf8ff) {
                out += *c;
                continue;
            }
            // ICU has private characters where the web's table has nothing.
            if (fatal) {
                ucnv_resetToUnicode(converter);
                return JSValue::encode(jsNull());
            }
            out += static_cast<char16_t>(0xfffd);
            const char* trail = before + places[c - buffer] + 1;
            if (trail >= start && trail < end && !(*trail & 0x80))
                out += static_cast<char16_t>(*trail);
        }
    } while (error == U_BUFFER_OVERFLOW_ERROR);
    if (U_FAILURE(error) || last)
        ucnv_resetToUnicode(converter);
    if (U_FAILURE(error))
        return JSValue::encode(jsNull());
    return JSValue::encode(jsString(vm, String(std::span<const char16_t>(out.data(), out.size()))));
}
JSC_DEFINE_HOST_FUNCTION(endConverter, (JSGlobalObject*, CallFrame* callFrame))
{
    auto& entry = converters[static_cast<size_t>(callFrame->argument(0).asNumber())];
    if (entry.icu)
        ucnv_close(std::exchange(entry.icu, nullptr));
    return JSValue::encode(jsUndefined());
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

// __bao_latin1(bytes): a character for each byte
JSC_DEFINE_HOST_FUNCTION(latin1Text, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto* view = dynamicDowncast<JSArrayBufferView>(callFrame->argument(0));
    if (!view || !view->byteLength())
        return JSValue::encode(jsEmptyString(globalObject->vm()));
    auto bytes = view->span();
    return JSValue::encode(jsString(globalObject->vm(), String(std::span { reinterpret_cast<const Latin1Character*>(bytes.data()), bytes.size() })));
}

// __bao_random(view): fills it from the system's source
JSC_DEFINE_HOST_FUNCTION(randomBytes, (JSGlobalObject*, CallFrame* callFrame))
{
    if (auto* view = dynamicDowncast<JSArrayBufferView>(callFrame->argument(0)))
        cryptographicallyRandomValues(std::span { static_cast<uint8_t*>(view->vector()), view->byteLength() });
    return callFrame->argument(0).isUndefined() ? JSValue::encode(jsUndefined()) : JSValue::encode(callFrame->argument(0));
}

double monotonic()
{
    timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec * 1e3 + t.tv_nsec / 1e6;
}

// __bao_now(): milliseconds on the monotonic clock
JSC_DEFINE_HOST_FUNCTION(now, (JSGlobalObject*, CallFrame*))
{
    return JSValue::encode(jsNumber(monotonic()));
}

static const double processStart = monotonic();
static const double processStartTime = [] {
    timespec t;
    clock_gettime(CLOCK_REALTIME, &t);
    return t.tv_sec * 1e3 + t.tv_nsec / 1e6;
}();

// __bao_milestones(): [start of the process, of this engine, of the loop, end of the loop, idle, rounds, turns,
// the time of day when the process started]
JSC_DEFINE_HOST_FUNCTION(milestones, (JSGlobalObject* globalObject, CallFrame*))
{
    const State& s = state();
    MarkedArgumentBuffer values;
    for (double value : { processStart, s.engineStart, s.loopStart, s.loopEnd, s.idle, s.rounds, s.turns, processStartTime })
        values.append(jsNumber(value));
    return JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), values));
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
    if (name == "eval"_s) // what the program is called that has no file
        return JSValue::encode(state().evalPath.empty() ? jsUndefined() : JSValue(jsString(vm, fromUTF8(state().evalPath))));
    if (name == "env"_s)
        return JSValue::encode(jsString(vm, fromUTF8(state().envFiles)));
    if (name == "options"_s) {
        std::string all;
        for (auto& option : nodeOptions)
            all.append(option).push_back('\0');
        return JSValue::encode(jsString(vm, fromUTF8(all)));
    }
    if (name == "test"_s)
        return JSValue::encode(jsBoolean(!state().testFile.empty()));
    if (name == "arch"_s)
        return JSValue::encode(jsNontrivialString(vm, bao_arm() ? "arm64"_s : "x64"_s));
    if (name == "pid"_s)
        return JSValue::encode(jsNumber(getpid()));
    if (name.startsWith("tty"_s))
        return JSValue::encode(jsBoolean(isatty(parseInteger<int>(StringView(name).substring(3)).value_or(-1))));
    if (name == "uid"_s)
        return JSValue::encode(jsNumber(getuid()));
    if (name == "gid"_s)
        return JSValue::encode(jsNumber(getgid()));
    if (name == "euid"_s)
        return JSValue::encode(jsNumber(geteuid()));
    if (name == "egid"_s)
        return JSValue::encode(jsNumber(getegid()));
    if (name == "ppid"_s)
        return JSValue::encode(jsNumber(getppid()));
    if (name == "groups"_s) {
        std::vector<gid_t> all(std::max(getgroups(0, nullptr), 0));
        all.resize(std::max(getgroups(all.size(), all.data()), 0));
        std::string text;
        for (gid_t one : all)
            text += (text.empty() ? "" : " ") + std::to_string(one);
        return JSValue::encode(jsString(vm, fromUTF8(text)));
    }
    if (name == "usage"_s || name == "threadusage"_s) { // in the order of process.resourceUsage
        rusage u;
        getrusage(name == "usage"_s ? RUSAGE_SELF : RUSAGE_THREAD, &u);
        auto microseconds = [](timeval t) { return t.tv_sec * 1000000L + t.tv_usec; };
        std::string text;
        for (long one : { microseconds(u.ru_utime), microseconds(u.ru_stime), u.ru_maxrss, u.ru_ixrss, u.ru_idrss, u.ru_isrss, u.ru_minflt, u.ru_majflt, u.ru_nswap,
                 u.ru_inblock, u.ru_oublock, u.ru_msgsnd, u.ru_msgrcv, u.ru_nsignals, u.ru_nvcsw, u.ru_nivcsw })
            text += (text.empty() ? "" : " ") + std::to_string(one);
        return JSValue::encode(jsString(vm, fromUTF8(text)));
    }
    if (name.startsWith("columns"_s) || name.startsWith("rows"_s)) { // of the terminal at a descriptor
        bool columns = name.startsWith("columns"_s);
        winsize size;
        if (ioctl(parseInteger<int>(StringView(name).substring(columns ? 7 : 4)).value_or(1), TIOCGWINSZ, &size))
            return JSValue::encode(jsUndefined());
        int all = columns ? size.ws_col : size.ws_row;
        return JSValue::encode(all ? jsNumber(all) : jsUndefined());
    }
    if (name == "heap"_s) { // capacity, what is in use, what is kept outside of it
        auto& heap = globalObject->vm().heap;
        return JSValue::encode(jsString(globalObject->vm(), makeString(heap.capacity(), ' ', heap.size() ? heap.size() - std::min(heap.size(), heap.extraMemorySize()) : heap.capacity(), ' ', heap.extraMemorySize())));
    }
    if (name == "rss"_s) {
        // Now, where the system says it; else the most so far.
        if (FILE* file = fopen("/proc/self/statm", "r")) {
            long all = 0, resident = 0;
            int read = fscanf(file, "%ld %ld", &all, &resident);
            fclose(file);
            if (read == 2)
                return JSValue::encode(jsNumber(static_cast<double>(resident) * sysconf(_SC_PAGESIZE)));
        }
        rusage usage;
        getrusage(RUSAGE_SELF, &usage);
        return JSValue::encode(jsNumber(usage.ru_maxrss * 1024.0));
    }
    return JSValue::encode(jsUndefined());
}

// __bao_raw(descriptor, on): whether a terminal gives each key as it is pressed and shows nothing by
// itself. Answers 0 or the system's error number. The end of the program puts it back.
static int rawTerminal = -1;
static termios terminalBefore;
void restoreTerminal()
{
    if (rawTerminal >= 0)
        tcsetattr(std::exchange(rawTerminal, -1), TCSANOW, &terminalBefore);
}
JSC_DEFINE_HOST_FUNCTION(setRaw, (JSGlobalObject*, CallFrame* callFrame))
{
    int fd = callFrame->argument(0).asInt32();
    if (!callFrame->argument(1).isTrue()) {
        if (rawTerminal == fd)
            restoreTerminal();
        return JSValue::encode(jsNumber(0));
    }
    if (rawTerminal == fd)
        return JSValue::encode(jsNumber(0));
    restoreTerminal();
    termios now;
    if (tcgetattr(fd, &now))
        return JSValue::encode(jsNumber(errno));
    terminalBefore = now;
    now.c_iflag &= ~(BRKINT | ICRNL | INPCK | ISTRIP | IXON);
    now.c_oflag |= ONLCR;
    now.c_cflag |= CS8;
    now.c_lflag &= ~(ECHO | ICANON | IEXTEN | ISIG);
    now.c_cc[VMIN] = 1;
    now.c_cc[VTIME] = 0;
    if (tcsetattr(fd, TCSADRAIN, &now))
        return JSValue::encode(jsNumber(errno));
    rawTerminal = fd;
    // Also when somebody ends the program from outside.
    for (int which : { SIGTERM, SIGHUP }) {
        struct sigaction action;
        if (sigaction(which, nullptr, &action) || action.sa_handler != SIG_DFL)
            continue;
        action = { };
        action.sa_flags = SA_RESETHAND | SA_NODEFER;
        action.sa_handler = [](int number) { restoreTerminal(); raise(number); };
        sigaction(which, &action, nullptr);
    }
    return JSValue::encode(jsNumber(0));
}

// __bao_identity(what, ...ids): who the process is from now on. An id is a number or a name. Answers 0,
// the system's error number, or -1 for a first name that does not exist, -2 for a second one and so on
JSC_DEFINE_HOST_FUNCTION(setIdentity, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    String what = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    bool user = what.endsWith("uid"_s);
    std::vector<id_t> ids;
    std::string first;
    for (size_t i = 1; i < callFrame->argumentCount(); ++i) {
        JSValue value = callFrame->argument(i);
        if (value.isNumber()) {
            id_t id = static_cast<id_t>(value.asNumber());
            ids.push_back(id);
            if (i == 1 && what == "initgroups"_s) {
                passwd* found = getpwuid(id);
                if (!found)
                    return JSValue::encode(jsNumber(-1));
                first = found->pw_name;
            }
            continue;
        }
        std::string name = utf8(value.toWTFString(globalObject));
        RETURN_IF_EXCEPTION(scope, { });
        if (i == 1 && what == "initgroups"_s) {
            first = name;
            ids.push_back(0);
        } else if (user) {
            passwd* found = getpwnam(name.c_str());
            if (!found)
                return JSValue::encode(jsNumber(-static_cast<int>(i)));
            ids.push_back(found->pw_uid);
        } else {
            group* found = getgrnam(name.c_str());
            if (!found)
                return JSValue::encode(jsNumber(-static_cast<int>(i)));
            ids.push_back(found->gr_gid);
        }
    }
    int failed = what == "setuid"_s ? setuid(ids[0]) : what == "seteuid"_s ? seteuid(ids[0]) : what == "setgid"_s ? setgid(ids[0]) : what == "setegid"_s ? setegid(ids[0])
        : what == "setgroups"_s                    ? setgroups(ids.size(), ids.data())
                                                   : initgroups(first.c_str(), ids[1]);
    return JSValue::encode(jsNumber(failed ? errno : 0));
}

// __bao_collect(): frees what is not used any more, now
JSC_DEFINE_HOST_FUNCTION(collectGarbage, (JSGlobalObject* globalObject, CallFrame*))
{
    VM& vm = globalObject->vm();
    vm.heap.collectNow(Sync, CollectionScope::Full);
    return JSValue::encode(jsUndefined());
}

// __bao_inotify(): the system's messages about files, as a descriptor; __bao_inotify(fd, path) has it watch one
// more and answers that one's number; __bao_inotify(fd, number) ends that. Below 0 is why it did not work.
JSC_DEFINE_HOST_FUNCTION(notify, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    int answer = -1;
#ifdef __linux__
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue what = callFrame->argument(1);
    if (!callFrame->argumentCount())
        answer = inotify_init1(IN_CLOEXEC | IN_NONBLOCK);
    else if (what.isNumber())
        answer = inotify_rm_watch(callFrame->argument(0).asInt32(), what.asInt32());
    else {
        std::string path = bytesOf(globalObject, what);
        RETURN_IF_EXCEPTION(scope, { });
        answer = inotify_add_watch(callFrame->argument(0).asInt32(), path.c_str(), IN_ATTRIB | IN_CREATE | IN_MODIFY | IN_DELETE | IN_DELETE_SELF | IN_MOVE_SELF | IN_MOVED_FROM | IN_MOVED_TO);
    }
#else
    errno = ENOSYS;
#endif
    return JSValue::encode(jsNumber(answer < 0 ? -errno : answer));
}

// __bao_umask(mask): the mask before; without a mask it stays
JSC_DEFINE_HOST_FUNCTION(fileMask, (JSGlobalObject*, CallFrame* callFrame))
{
    mode_t before;
    if (callFrame->argument(0).isInt32())
        before = umask(callFrame->argument(0).asInt32());
    else
        umask(before = umask(0));
    return JSValue::encode(jsNumber(before));
}

// __bao_timezone(name): dates are told in this zone from now on; undefined for that of the system
JSC_DEFINE_HOST_FUNCTION(setTimeZone, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    String name = callFrame->argument(0).isUndefined() ? emptyString() : callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    WTF::setTimeZoneOverride(name);
    vm.dateCache.clearForTimeZoneChange();
    return JSValue::encode(jsUndefined());
}

// __bao_exec(file, arguments, environment): becomes another program, or answers the system's error number.
// The last two are texts in which each part ends with a zero
JSC_DEFINE_HOST_FUNCTION(becomeProgram, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    std::string given[3];
    for (int i = 0; i < 3; ++i) {
        given[i] = utf8(callFrame->argument(i).toWTFString(globalObject));
        RETURN_IF_EXCEPTION(scope, { });
    }
    std::vector<char*> lists[2];
    for (int i = 0; i < 2; ++i) {
        std::string& text = given[i + 1];
        for (size_t at = 0; at < text.size(); at = text.find('\0', at) + 1)
            lists[i].push_back(text.data() + at);
        lists[i].push_back(nullptr);
    }
    int flags[3];
    for (int fd = 0; fd < 3; ++fd) {
        flags[fd] = fcntl(fd, F_GETFD);
        if (flags[fd] >= 0)
            fcntl(fd, F_SETFD, flags[fd] & ~FD_CLOEXEC);
    }
    sigset_t none, before;
    sigemptyset(&none);
    pthread_sigmask(SIG_SETMASK, &none, &before);
    execve(given[0].c_str(), lists[0].data(), lists[1].data());
    int error = errno;
    pthread_sigmask(SIG_SETMASK, &before, nullptr);
    for (int fd = 0; fd < 3; ++fd)
        if (flags[fd] >= 0)
            fcntl(fd, F_SETFD, flags[fd]);
    return JSValue::encode(jsNumber(error));
}

// __bao_exit(code): ends the process, or the worker
JSC_DEFINE_HOST_FUNCTION(exitNow, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    int code = callFrame->argument(0).asInt32();
    if (!state().worker)
        finish(code);
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    state().exitCode = code;
    state().exited = true;
    vm.setHasTerminationRequest();
    vm.throwTerminationException();
    RELEASE_AND_RETURN(scope, { });
}

// __bao_exit_code(code): what to end with when nothing is left to do
JSC_DEFINE_HOST_FUNCTION(setExitCode, (JSGlobalObject*, CallFrame* callFrame))
{
    state().exitCode = callFrame->argument(0).asInt32();
    return JSValue::encode(jsUndefined());
}

// __bao_at_exit(run): `run(code, true)` runs when nothing is left to do, and answers whether there may be
// more now; `run(code)` when the program ends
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
    add("__bao_on_module"_s, onModule, 1);
    add("__bao_resolve"_s, resolveRequired, 2);
    add("__bao_builtin"_s, loadBuiltin, 1);
    add("__bao_commonjs"_s, loadCommonJS, 2);
    add("__bao_mock"_s, mockModule, 1);
    add("__bao_coverage"_s, coverage, 0);
    add("__bao_names"_s, names, 1);
    add("__bao_inside"_s, inside, 1);
    add("__bao_kind"_s, kind, 1);
    add("__bao_context"_s, asyncContext, 0);
    add("__bao_set_context"_s, setAsyncContext, 1);
    add("__bao_require_module"_s, requireModule, 1);
    add("__bao_on_timer"_s, onTimer, 1);
    add("__bao_timer"_s, timer, 2);
    add("__bao_timer_stop"_s, timerStop, 1);
    add("__bao_timer_ref"_s, timerRef, 2);
    add("__bao_immediate"_s, immediate, 1);
    add("__bao_uncaught"_s, uncaught, 1);
    add("__bao_op"_s, operation, 5);
    add("__bao_queue"_s, queueOnly, 5);
    add("__bao_on_event"_s, onEvent, 1);
    add("__bao_listen"_s, listenRaw, 4);
    add("__bao_udp"_s, udp, 6);
    add("__bao_abort"_s, abort, 1);
    add("__bao_file"_s, file, 3);
    add("__bao_url"_s, parseURL, 2);
    add("__bao_url_set"_s, setURL, 3);
    add("__bao_encode"_s, encode, 1);
    add("__bao_converter"_s, openConverter, 2);
    add("__bao_convert"_s, convert, 3);
    add("__bao_converter_end"_s, endConverter, 1);
    add("__bao_decode"_s, decode, 2);
    add("__bao_latin1"_s, latin1Text, 1);
    add("__bao_random"_s, randomBytes, 1);
    add("__bao_now"_s, now, 0);
    add("__bao_milestones"_s, milestones, 0);
    add("__bao_arguments"_s, arguments, 0);
    add("__bao_env"_s, environment, 0);
    add("__bao_system"_s, systemFact, 1);
    add("__bao_raw"_s, setRaw, 2);
    add("__bao_on_ticks"_s, onTicks, 1);
    add("__bao_tick"_s, tick, 0);
    add("__bao_identity"_s, setIdentity, 2);
    add("__bao_umask"_s, fileMask, 1);
    add("__bao_inotify"_s, notify, 2);
    add("__bao_collect"_s, collectGarbage, 0);
    add("__bao_exec"_s, becomeProgram, 3);
    add("__bao_timezone"_s, setTimeZone, 1);
    add("__bao_exit"_s, exitNow, 1);
    add("__bao_exit_code"_s, setExitCode, 1);
    add("__bao_at_exit"_s, atExit, 1);
    add("__bao_on_error"_s, onError, 1);
    add("__bao_crypto"_s, cryptoNow, 2);
    add("__bao_hold"_s, hold, 2);
    add("__bao_signal"_s, signalWanted, 2);
    add("__bao_kill"_s, killProcess, 2);
    add("__bao_transpile"_s, transpile, 2);
    add("__bao_serve"_s, serve, 5);
    add("__bao_respond"_s, respond, 4);
    addWorkerFunctions(vm, this);
    addContextFunctions(vm, this);
    addCodecFunctions(vm, this);
    addTlsFunctions(vm, this);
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
    int kind = path.starts_with('/') ? eider_load_module(path.c_str(), 0) : Load::Unreadable;
    if (kind != Load::Module && kind != Load::Either)
        return place;
    ParserError error;
    SourceCode code = makeSource(fromUTF8(state().result), SourceOrigin { }, SourceTaintedOrigin::Untainted);
    checkModuleSyntax(globalObject, code, error);
    if (!error.isValid() || error.line() != line || error.token().m_startPosition.line != line)
        return place;
    return place + columnAndText(code, error);
}

// The line of `path` that has the import or export of `name` from `specifier`, with its number.
static std::string importLine(const std::string& path, const std::string& specifier, const std::string& name)
{
    std::ifstream in(path);
    std::string text { std::istreambuf_iterator<char>(in), { } };
    for (char quote : { '\'', '"' }) {
        std::string from = quote + specifier + quote;
        for (size_t at = text.find(from); at != std::string::npos; at = text.find(from, at + 1)) {
            size_t start = std::max(text.rfind("import", at) + 1, text.rfind("export", at) + 1);
            if (!start)
                continue;
            size_t place = text.find(name, start - 1);
            if (place > at)
                continue;
            size_t line = text.rfind('\n', place) + 1;
            std::string shown = text.substr(line, text.find('\n', place) - line);
            std::string where = path + ":" + std::to_string(1 + std::count(text.begin(), text.begin() + place, '\n')) + ":" + std::to_string(place - line + 1);
            return shown.size() > 200 ? where : where + "\n    " + shown + "\n    " + std::string(place - line, ' ') + "^";
        }
    }
    return path;
}

// Linking fails with an error that has no place. It has the module that failed, or one that
// imports it; the import that names nothing is found again from there.
static std::string missingImport(JSGlobalObject* globalObject, ErrorInstance* error)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSValue recorded = error->getDirect(vm, vm.propertyNames->builtinNames().moduleFailureModuleRecordPrivateName());
    auto* first = recorded ? dynamicDowncast<AbstractModuleRecord>(recorded) : nullptr;
    if (!first)
        return { };
    // The engine's message names what is missing, but not where: 'name' is in it.
    String message = error->getDirect(vm, vm.propertyNames->message).toWTFString(globalObject);
    scope.clearException();
    Vector<AbstractModuleRecord*> modules { first };
    auto check = [&](auto& self, AbstractModuleRecord* module, const Identifier& specifier, const Identifier& name, int depth) -> std::string {
        if (!depth && !message.contains(makeString("'"_s, name.string(), "'"_s)))
            return { };
        auto* target = module->hostResolveImportedModule(globalObject, specifier);
        if (scope.exception() || !target) {
            scope.clearException();
            return { };
        }
        // Where another module passes the name on, the one to blame is further down.
        for (auto& [key, entry] : target->exportEntries()) {
            if (entry.type == AbstractModuleRecord::ExportEntry::Type::Indirect && entry.exportName == name && depth < 50) {
                if (auto found = self(self, target, entry.moduleName, entry.importName, depth + 1); !found.empty())
                    return found;
            }
        }
        auto type = target->resolveExport(globalObject, name).type;
        scope.clearException();
        if (type == AbstractModuleRecord::Resolution::Type::Resolved)
            return { };
        std::string from = pathOf(target->moduleKey().string()), wanted = utf8(name.string());
        std::string why = type == AbstractModuleRecord::Resolution::Type::Ambiguous ? " exports it from more than one module" : " does not export it";
        if (from.starts_with("node:") && !builtinModule(from.substr(5)))
            why = " is not in bao yet";
        return from + why + "\n" + importLine(pathOf(module->moduleKey().string()), utf8(specifier.string()), wanted);
    };
    for (size_t i = 0; i < modules.size(); i++) {
        auto* module = modules[i];
        for (auto& [key, entry] : module->importEntries()) {
            if (entry.type != AbstractModuleRecord::ImportEntryType::Single)
                continue;
            if (auto found = check(check, module, entry.moduleRequest, entry.importName, 0); !found.empty())
                return found;
        }
        for (auto& [key, entry] : module->exportEntries()) {
            if (entry.type != AbstractModuleRecord::ExportEntry::Type::Indirect)
                continue;
            if (auto found = check(check, module, entry.moduleName, entry.importName, 0); !found.empty())
                return found;
        }
        for (auto& [key, loaded] : module->loadedModules()) {
            if (auto* next = loaded.m_module.get(); next && !modules.contains(next))
                modules.append(next);
        }
    }
    return { };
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
        else if (std::string place = missingImport(globalObject, uncheckedDowncast<ErrorInstance>(object)); !place.empty())
            text += "\n" + place;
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
