// Contexts for node:vm: more global objects in the same engine. The names of one are first those
// of an object of the program's, its sandbox, and then the language's own.
#include "host.h"

#include <JavaScriptCore/BuiltinNames.h>
#include <JavaScriptCore/Completion.h>
#include <JavaScriptCore/Error.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/ParserError.h>
#include <JavaScriptCore/TopExceptionScope.h>
#include <JavaScriptCore/UnlinkedFunctionExecutable.h>
#include <JavaScriptCore/UnlinkedProgramCodeBlock.h>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <csignal>
#include <optional>
#include <poll.h>
#include <sys/eventfd.h>
#include <thread>
#include <unistd.h>

namespace JSC {
// From CodeCache.h, which is not among the headers that the engine installs.
UnlinkedProgramCodeBlock* recursivelyGenerateUnlinkedCodeBlockForProgram(VM&, const SourceCode&, LexicallyScopedFeatures, JSParserScriptMode, OptionSet<CodeGenerationMode>, ParserError&, EvalContextType);
}

using namespace JSC;

namespace bao {

String placeOf(const SourceCode&, const ParserError&); // host/global.cpp

// It has no members of its own, because the engine keeps all global objects in cells of one size.
class ContextGlobal final : public JSGlobalObject {
public:
    using Base = JSGlobalObject;
    // Nothing may be remembered of where a name was found: the sandbox changes without notice.
    static constexpr unsigned StructureFlags = (Base::StructureFlags & ~IsImmutablePrototypeExoticObject) | OverridesGetOwnPropertySlot | OverridesPut
        | OverridesGetOwnPropertyNames | GetOwnPropertySlotIsImpure | GetOwnPropertySlotIsImpureForPropertyAbsence | GetOwnPropertySlotMayBeWrongAboutDontEnum | ProhibitsPropertyCaching;

    DECLARE_INFO;

    static ContextGlobal* create(VM& vm, JSObject* sandbox)
    {
        auto* structure = Structure::create(vm, nullptr, jsNull(), TypeInfo(GlobalObjectType, StructureFlags), info());
        auto* object = new (NotNull, allocateCell<ContextGlobal>(vm)) ContextGlobal(vm, structure);
        object->finishCreation(vm);
        if (sandbox)
            object->putDirect(vm, sandboxName(vm), sandbox);
        return object;
    }

    JSObject* sandbox(VM& vm) const
    {
        JSValue value = getDirect(vm, sandboxName(vm));
        return value ? asObject(value) : nullptr;
    }

    static bool getOwnPropertySlot(JSObject* object, JSGlobalObject* lexical, PropertyName name, PropertySlot& slot)
    {
        // Asked while code is linked, when no JavaScript may run: found out later.
        if (slot.internalMethodType() == PropertySlot::InternalMethodType::VMInquiry)
            return false;
        VM& vm = lexical->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);
        auto* self = uncheckedDowncast<ContextGlobal>(object);
        if (auto* sandbox = name.isPrivateName() ? nullptr : self->sandbox(vm)) {
            bool own = slot.internalMethodType() == PropertySlot::InternalMethodType::GetOwnProperty;
            bool found;
            if (own) {
                found = sandbox->methodTable()->getOwnPropertySlot(sandbox, lexical, name, slot);
                RETURN_IF_EXCEPTION(scope, false);
            } else {
                PropertySlot inner(sandbox, slot.internalMethodType());
                found = sandbox->getPropertySlot(lexical, name, inner);
                RETURN_IF_EXCEPTION(scope, false);
                if (found) {
                    JSValue value = slot.internalMethodType() == PropertySlot::InternalMethodType::Get ? inner.getValue(lexical, name) : jsUndefined();
                    RETURN_IF_EXCEPTION(scope, false);
                    if (inner.isTaintedByOpaqueObject() && value.isUndefined()) { // a proxy finds everything
                        found = sandbox->hasProperty(lexical, name);
                        RETURN_IF_EXCEPTION(scope, false);
                    }
                    if (value == sandbox) // `window.window`, say, is the global object in there
                        value = self->globalThis();
                    if (found)
                        slot.setValue(self, static_cast<unsigned>(PropertyAttribute::None), value);
                }
            }
            if (found) {
                slot.disableCaching();
                return true;
            }
        }
        bool found = Base::getOwnPropertySlot(self, lexical, name, slot);
        RETURN_IF_EXCEPTION(scope, false);
        slot.disableCaching();
        return found;
    }

    static bool put(JSCell* cell, JSGlobalObject* lexical, PropertyName name, JSValue value, PutPropertySlot& slot)
    {
        VM& vm = lexical->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);
        auto* self = uncheckedDowncast<ContextGlobal>(cell);
        auto* sandbox = name.isPrivateName() ? nullptr : self->sandbox(vm);
        if (!sandbox) {
            bool done = Base::put(cell, lexical, name, value, slot);
            slot.disableCaching();
            RELEASE_AND_RETURN(scope, done);
        }
        bool has = sandbox->hasProperty(lexical, name);
        RETURN_IF_EXCEPTION(scope, false);
        if (!has) { // `undefined`, `NaN` and `Infinity`
            PropertySlot own(self, PropertySlot::InternalMethodType::GetOwnProperty);
            bool found = Base::getOwnPropertySlot(self, lexical, name, own);
            RETURN_IF_EXCEPTION(scope, false);
            if (found && own.attributes() & PropertyAttribute::ReadOnly)
                return typeError(lexical, scope, slot.isStrictMode(), ReadonlyPropertyWriteError);
        }
        PutPropertySlot inner(sandbox, slot.isStrictMode());
        RELEASE_AND_RETURN(scope, sandbox->methodTable()->put(sandbox, lexical, name, value, inner));
    }

    static bool deleteProperty(JSCell* cell, JSGlobalObject* lexical, PropertyName name, DeletePropertySlot& slot)
    {
        VM& vm = lexical->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);
        auto* self = uncheckedDowncast<ContextGlobal>(cell);
        bool done = Base::deleteProperty(cell, lexical, name, slot); // not what a script declared
        RETURN_IF_EXCEPTION(scope, false);
        auto* sandbox = name.isPrivateName() ? nullptr : self->sandbox(vm);
        if (!done || !sandbox)
            return done;
        DeletePropertySlot inner;
        RELEASE_AND_RETURN(scope, sandbox->methodTable()->deleteProperty(sandbox, lexical, name, inner));
    }

    static bool defineOwnProperty(JSObject* object, JSGlobalObject* lexical, PropertyName name, const PropertyDescriptor& descriptor, bool shouldThrow)
    {
        VM& vm = lexical->vm();
        auto* self = uncheckedDowncast<ContextGlobal>(object);
        if (auto* sandbox = name.isPrivateName() ? nullptr : self->sandbox(vm))
            return sandbox->methodTable()->defineOwnProperty(sandbox, lexical, name, descriptor, shouldThrow);
        return Base::defineOwnProperty(object, lexical, name, descriptor, shouldThrow);
    }

    static void getOwnPropertyNames(JSObject* object, JSGlobalObject* lexical, PropertyNameArrayBuilder& names, DontEnumPropertiesMode mode)
    {
        VM& vm = lexical->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);
        if (auto* sandbox = uncheckedDowncast<ContextGlobal>(object)->sandbox(vm)) {
            sandbox->methodTable()->getOwnPropertyNames(sandbox, lexical, names, mode);
            RETURN_IF_EXCEPTION(scope, void());
        }
        RELEASE_AND_RETURN(scope, Base::getOwnPropertyNames(object, lexical, names, mode));
    }

    // The engine would keep `var` and function declarations in slots of its own, out of the
    // sandbox's sight. It leaves alone the properties that the global object has already, and does
    // not ask the sandbox about them: so they are declared in both first.
    void declare(const SourceCode& source)
    {
        VM& vm = this->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);
        auto* sandbox = this->sandbox(vm);
        if (!sandbox)
            return;
        ParserError error;
        auto* code = recursivelyGenerateUnlinkedCodeBlockForProgram(vm, source, NoLexicallyScopedFeatures, JSParserScriptMode::Classic, { }, error, EvalContextType::None);
        if (error.isValid() || !code) // the evaluation says so
            return;
        // The functions come first, and all in the order of the script: the table has none.
        auto& declarations = code->variableDeclarations();
        Vector<Identifier> names;
        for (size_t i = 0; i < code->numberOfFunctionDecls(); i++)
            names.append(code->functionDecl(i)->name());
        size_t functions = names.size();
        for (auto& [key, entry] : declarations) {
            if (!entry.isFunction())
                names.append(Identifier::fromUid(vm, key.get()));
        }
        UncheckedKeyHashMap<UniquedStringImpl*, size_t> used;
        for (size_t i = 0; i < code->numberOfIdentifiers(); i++)
            used.add(code->identifier(i).impl(), i + 1);
        std::stable_sort(names.begin() + functions, names.end(), [&](auto& a, auto& b) {
            size_t first = used.get(a.impl()) - 1, second = used.get(b.impl()) - 1; // the unused ones last, by name
            return first != second ? first < second : codePointCompareLessThan(a.string(), b.string());
        });
        for (size_t i = 0; i < names.size(); i++) {
            Identifier& name = names[i];
            bool isFunction = i < functions;
            PropertySlot slot(sandbox, PropertySlot::InternalMethodType::GetOwnProperty);
            bool has = sandbox->methodTable()->getOwnPropertySlot(sandbox, this, name, slot);
            RETURN_IF_EXCEPTION(scope, void());
            PropertySlot known(this, PropertySlot::InternalMethodType::GetOwnProperty);
            if (!Base::getOwnPropertySlot(this, this, name, known))
                putDirect(vm, name, jsUndefined(), static_cast<unsigned>(PropertyAttribute::DontDelete));
            else if (!isFunction)
                continue;
            if (has)
                continue;
            PropertyDescriptor descriptor(jsUndefined(), static_cast<unsigned>(PropertyAttribute::None));
            sandbox->methodTable()->defineOwnProperty(sandbox, this, name, descriptor, false);
            RETURN_IF_EXCEPTION(scope, void());
        }
    }

private:
    ContextGlobal(VM& vm, Structure* structure)
        : JSGlobalObject(vm, structure, reinterpret_cast<JSGlobalObject*>(state().global)->globalObjectMethodTable())
    {
    }

    // Any private name that the engine does not use on a global object.
    static Identifier sandboxName(VM& vm) { return vm.propertyNames->builtinNames().evalInRealmPrivateName(); }
};

const ClassInfo ContextGlobal::s_info = { "global"_s, &JSGlobalObject::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(ContextGlobal) };

// (code, file, line, column, from) from the arguments, the first of them at `first`. `from` is the path
// from which it imports, or undefined.
static SourceCode sourceFrom(JSGlobalObject* globalObject, CallFrame* callFrame, unsigned first)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    String code = callFrame->argument(first).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    String file = callFrame->argument(first + 1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    auto place = [&](unsigned at) { return OrdinalNumber::fromZeroBasedInt(callFrame->argument(at).isInt32() ? callFrame->argument(at).asInt32() : 0); };
    SourceOrigin origin;
    if (JSValue from = callFrame->argument(first + 4); from.isString()) {
        origin = SourceOrigin { URL::fileURLWithFileSystemPath(from.toWTFString(globalObject)) };
        RETURN_IF_EXCEPTION(scope, { });
    }
    return makeSource(code, origin, SourceTaintedOrigin::Untainted, file, TextPosition(place(first + 2), place(first + 3)));
}

// __bao_vm_context(sandbox): a new global object over it, or with only the language's names for undefined
JSC_DEFINE_HOST_FUNCTION(newContext, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    JSValue sandbox = callFrame->argument(0);
    return JSValue::encode(ContextGlobal::create(globalObject->vm(), sandbox.isObject() ? asObject(sandbox) : nullptr));
}

// __bao_vm_check(code, file, line, column, from): throws a SyntaxError if it is not a script
JSC_DEFINE_HOST_FUNCTION(checkScript, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    SourceCode source = sourceFrom(globalObject, callFrame, 0);
    RETURN_IF_EXCEPTION(scope, { });
    JSValue error;
    if (!checkSyntax(globalObject, source, &error)) {
        // The engine's error does not say where it is.
        ParserError reason;
        VM& vm = globalObject->vm();
        checkSyntax(vm, source, reason);
        if (auto* thrown = dynamicDowncast<ErrorInstance>(error); thrown && reason.isValid())
            thrown->putDirect(vm, vm.propertyNames->stack, jsString(vm, placeOf(source, reason)), static_cast<unsigned>(PropertyAttribute::DontEnum));
        throwException(globalObject, scope, error);
    }
    return JSValue::encode(jsUndefined());
}

// __bao_syntax(code, file): throws a SyntaxError if it is not a module
JSC_DEFINE_HOST_FUNCTION(checkModule, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    String code = callFrame->argument(0).toWTFString(globalObject), file = callFrame->argument(1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    SourceCode source = makeSource(code, SourceOrigin { URL::fileURLWithFileSystemPath(file) }, SourceTaintedOrigin::Untainted, file, TextPosition(), SourceProviderSourceType::Module);
    ParserError error;
    if (!checkModuleSyntax(globalObject, source, error))
        throwException(globalObject, scope, error.toErrorObject(globalObject, source));
    return JSValue::encode(jsUndefined());
}

// Ends the script that runs after `limit` milliseconds, or when Ctrl+C is pressed: a thread waits for
// either while the script has this one.
class Watch {
public:
    Watch(VM& vm, double limit, bool interruptible)
        : m_vm(vm)
        , m_interruptible(interruptible)
        , m_events(eventfd(0, EFD_CLOEXEC | EFD_NONBLOCK))
    {
        vm.ensureTerminationException();
        if (interruptible) {
            m_outer = interruptEvents.exchange(m_events);
            struct sigaction action { };
            action.sa_handler = [](int) {
                int saved = errno;
                uint64_t signal = Interrupted;
                if (int events = interruptEvents.load(); events >= 0)
                    [[maybe_unused]] auto n = write(events, &signal, sizeof signal);
                errno = saved;
            };
            sigaction(SIGINT, &action, &m_before);
        }
        m_thread = std::thread([this, limit] {
            pollfd ready { m_events, POLLIN, 0 };
            double end = monotonic() + limit;
            for (;;) {
                double left = limit > 0 ? end - monotonic() : 1e9;
                int n = left <= 0 ? 0 : poll(&ready, 1, static_cast<int>(std::ceil(std::min(left, 1e9))));
                if (n < 0 || (!n && limit <= 0))
                    continue;
                uint64_t events = Interrupted;
                if (n && read(m_events, &events, sizeof events) != sizeof events)
                    continue;
                if (events >= Done)
                    return;
                m_why = n ? Why::Interrupt : Why::Time;
                m_vm.setHasTerminationRequest(); // for a thread in Atomics.wait
                m_vm.notifyNeedTermination();
                return;
            }
        });
    }

    // Why the script was ended, if it was. After this nothing ends it any more.
    enum class Why { Not, Time, Interrupt };
    Why finish()
    {
        uint64_t done = Done;
        [[maybe_unused]] auto n = write(m_events, &done, sizeof done);
        m_thread.join();
        if (m_interruptible) {
            sigaction(SIGINT, &m_before, nullptr);
            interruptEvents = m_outer;
        }
        close(m_events);
        if (m_why != Why::Not && !state().stopping)
            m_vm.clearHasTerminationRequest();
        return m_why;
    }

private:
    static constexpr uint64_t Interrupted = 1, Done = uint64_t(1) << 32;
    static inline std::atomic<int> interruptEvents { -1 };
    VM& m_vm;
    bool m_interruptible;
    int m_events, m_outer { -1 };
    struct sigaction m_before;
    Why m_why { Why::Not };
    std::thread m_thread;
};

// __bao_vm_run(context, code, file, line, column, from, limit, interruptible): runs a script in a context, or in
// the program's own global scope for undefined. A script that ran for `limit` milliseconds, or that Ctrl+C
// ended, throws an error that says so.
JSC_DEFINE_HOST_FUNCTION(runScriptIn, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    SourceCode source = sourceFrom(globalObject, callFrame, 1);
    RETURN_IF_EXCEPTION(scope, { });
    auto* global = reinterpret_cast<JSGlobalObject*>(state().global);
    if (auto* context = dynamicDowncast<ContextGlobal>(callFrame->argument(0))) {
        global = context;
        context->declare(source);
        RETURN_IF_EXCEPTION(scope, { });
    }
    JSValue limit = callFrame->argument(6);
    bool interruptible = callFrame->argument(7).isTrue();
    std::optional<Watch> watch;
    if (limit.isNumber() || interruptible)
        watch.emplace(vm, limit.isNumber() ? limit.asNumber() : 0, interruptible);
    NakedPtr<Exception> thrown;
    JSValue result = JSC::evaluate(global, source, JSValue(), thrown);
    if (watch) {
        auto why = watch->finish();
        if (why != Watch::Why::Not && !state().stopping) {
            bool time = why == Watch::Why::Time;
            auto* error = time ? createError(globalObject, makeString("Script execution timed out after "_s, limit.asNumber(), "ms"_s))
                               : createError(globalObject, "Script execution was interrupted by `SIGINT`"_s);
            error->putDirect(vm, Identifier::fromString(vm, "code"_s), jsNontrivialString(vm, time ? "ERR_SCRIPT_EXECUTION_TIMEOUT"_s : "ERR_SCRIPT_EXECUTION_INTERRUPTED"_s));
            throwException(globalObject, scope, error);
            return { };
        }
    }
    if (thrown) {
        throwException(globalObject, scope, thrown.get());
        return { };
    }
    return JSValue::encode(result);
}

// __bao_incomplete(code): whether a script is wrong only because it ends too early
JSC_DEFINE_HOST_FUNCTION(isIncomplete, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    String code = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    ParserError error;
    recursivelyGenerateUnlinkedCodeBlockForProgram(vm, makeSource(code, SourceOrigin { }, SourceTaintedOrigin::Untainted), NoLexicallyScopedFeatures, JSParserScriptMode::Classic, { }, error, EvalContextType::None);
    bool incomplete = false;
    if (error.isValid()) {
        auto kind = error.token().m_type;
        incomplete = error.syntaxErrorType() == ParserError::SyntaxErrorRecoverable || kind == EOFTOK
            || kind == UNTERMINATED_MULTILINE_COMMENT_ERRORTOK || kind == UNTERMINATED_TEMPLATE_LITERAL_ERRORTOK
            || (kind == UNTERMINATED_STRING_LITERAL_ERRORTOK && (code.endsWith("\\\n"_s) || code.endsWith('\\')));
    }
    return JSValue::encode(jsBoolean(incomplete));
}

// __bao_lexical_names(context): what `let`, `const` and `class` of its scripts have declared
JSC_DEFINE_HOST_FUNCTION(lexicalNames, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* global = reinterpret_cast<JSGlobalObject*>(state().global);
    if (auto* context = dynamicDowncast<ContextGlobal>(callFrame->argument(0)))
        global = context;
    Vector<String> names;
    {
        auto* table = global->globalLexicalEnvironment()->symbolTable();
        ConcurrentJSLocker locker(table->m_lock);
        for (auto i = table->begin(locker), end = table->end(locker); i != end; ++i) {
            if (!i->key->isSymbol())
                names.append(String(i->key.get()));
        }
    }
    MarkedArgumentBuffer all;
    for (auto& name : names)
        all.append(jsString(vm, name));
    RELEASE_AND_RETURN(scope, JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), all)));
}

void addContextFunctions(VM& vm, JSGlobalObject* globalObject)
{
    auto add = [&](ASCIILiteral name, NativeFunction function, unsigned arity) {
        globalObject->putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, name), arity, function,
            ImplementationVisibility::Public, NoIntrinsic, static_cast<unsigned>(PropertyAttribute::DontEnum));
    };
    add("__bao_vm_context"_s, newContext, 1);
    add("__bao_vm_check"_s, checkScript, 5);
    add("__bao_syntax"_s, checkModule, 2);
    add("__bao_vm_run"_s, runScriptIn, 8);
    add("__bao_incomplete"_s, isIncomplete, 1);
    add("__bao_lexical_names"_s, lexicalNames, 1);
}

} // namespace bao
