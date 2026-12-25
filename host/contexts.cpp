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

namespace JSC {
// From CodeCache.h, which is not among the headers that the engine installs.
UnlinkedProgramCodeBlock* recursivelyGenerateUnlinkedCodeBlockForProgram(VM&, const SourceCode&, LexicallyScopedFeatures, JSParserScriptMode, OptionSet<CodeGenerationMode>, ParserError&, EvalContextType);
}

using namespace JSC;

namespace bao {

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

// (code, file, line, column) from the arguments, the first of them at `first`
static SourceCode sourceFrom(JSGlobalObject* globalObject, CallFrame* callFrame, unsigned first)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    String code = callFrame->argument(first).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    String file = callFrame->argument(first + 1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    auto place = [&](unsigned at) { return OrdinalNumber::fromZeroBasedInt(callFrame->argument(at).isInt32() ? callFrame->argument(at).asInt32() : 0); };
    return makeSource(code, SourceOrigin { }, SourceTaintedOrigin::Untainted, file, TextPosition(place(first + 2), place(first + 3)));
}

// __bao_vm_context(sandbox): a new global object over it, or with only the language's names for undefined
JSC_DEFINE_HOST_FUNCTION(newContext, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    JSValue sandbox = callFrame->argument(0);
    return JSValue::encode(ContextGlobal::create(globalObject->vm(), sandbox.isObject() ? asObject(sandbox) : nullptr));
}

// __bao_vm_check(code, file, line, column): throws a SyntaxError if it is not a script
JSC_DEFINE_HOST_FUNCTION(checkScript, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    SourceCode source = sourceFrom(globalObject, callFrame, 0);
    RETURN_IF_EXCEPTION(scope, { });
    JSValue error;
    if (!checkSyntax(globalObject, source, &error))
        throwException(globalObject, scope, error);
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

// __bao_vm_run(context, code, file, line, column): runs a script in a context, or in the
// program's own global scope for undefined
JSC_DEFINE_HOST_FUNCTION(runScriptIn, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    SourceCode source = sourceFrom(globalObject, callFrame, 1);
    RETURN_IF_EXCEPTION(scope, { });
    auto* global = reinterpret_cast<JSGlobalObject*>(state().global);
    if (auto* context = dynamicDowncast<ContextGlobal>(callFrame->argument(0))) {
        global = context;
        context->declare(source);
        RETURN_IF_EXCEPTION(scope, { });
    }
    NakedPtr<Exception> thrown;
    JSValue result = JSC::evaluate(global, source, JSValue(), thrown);
    if (thrown) {
        throwException(globalObject, scope, thrown.get());
        return { };
    }
    return JSValue::encode(result);
}

void addContextFunctions(VM& vm, JSGlobalObject* globalObject)
{
    auto add = [&](ASCIILiteral name, NativeFunction function, unsigned arity) {
        globalObject->putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, name), arity, function,
            ImplementationVisibility::Public, NoIntrinsic, static_cast<unsigned>(PropertyAttribute::DontEnum));
    };
    add("__bao_vm_context"_s, newContext, 1);
    add("__bao_vm_check"_s, checkScript, 4);
    add("__bao_syntax"_s, checkModule, 2);
    add("__bao_vm_run"_s, runScriptIn, 5);
}

} // namespace bao
