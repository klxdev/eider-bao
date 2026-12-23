// The functions the Eider core declares `extern "c"`. Eider calls them on the main thread,
// except bao_result, which answers the call that is in progress.
#include "host.h"

#include <JavaScriptCore/CallData.h>
#include <JavaScriptCore/JSArray.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSString.h>
#include <JavaScriptCore/TopExceptionScope.h>
#include <cstring>

using namespace JSC;

static JSString* text(VM& vm, const uint8_t* p, uint64_t n)
{
    return jsString(vm, String::fromUTF8ReplacingInvalidSequences(std::span { reinterpret_cast<const char8_t*>(p), static_cast<size_t>(n) }));
}

static void put32(uint8_t* p, size_t v)
{
    for (int i = 0; i < 4; i++)
        p[i] = static_cast<uint8_t>(v >> (8 * i));
}

// Calls the script's handler: it answers [status, contentType, body], or a promise of that.
static int dispatch(const uint8_t* method, uint64_t methodLength, const uint8_t* target, uint64_t targetLength)
{
    bao::State& s = bao::state();
    VM& vm = *s.vm;
    JSLockHolder lock(vm);
    auto* globalObject = reinterpret_cast<JSGlobalObject*>(s.global);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);

    auto fail = [&](JSValue error) {
        scope.clearException();
        bao::printError(globalObject, error);
        s.body = "Internal Server Error";
        s.type = "text/plain";
        return 500;
    };

    MarkedArgumentBuffer arguments;
    arguments.append(text(vm, method, methodLength));
    arguments.append(text(vm, target, targetLength));
    JSValue result = call(globalObject, s.dispatch.get(), arguments, "not a function"_s);
    if (auto* exception = scope.exception())
        return fail(exception->value());
    vm.drainMicrotasks();

    if (auto* promise = dynamicDowncast<JSPromise>(result)) {
        if (promise->status() == JSPromise::Status::Rejected) {
            promise->markAsHandled();
            return fail(promise->result());
        }
        if (promise->status() == JSPromise::Status::Pending)
            return fail(jsString(vm, String("a response that needs I/O or a timer is not supported yet"_s)));
        result = promise->result();
    }

    auto* triple = dynamicDowncast<JSArray>(result);
    if (!triple)
        return fail(jsString(vm, String("the handler did not answer a Response"_s)));
    int status = triple->getIndex(globalObject, 0).toInt32(globalObject);
    String type = triple->getIndex(globalObject, 1).toWTFString(globalObject);
    String body = triple->getIndex(globalObject, 2).toWTFString(globalObject);
    if (auto* exception = scope.exception())
        return fail(exception->value());
    CString typeBytes = type.utf8(), bodyBytes = body.utf8();
    s.type.assign(typeBytes.data(), typeBytes.length());
    s.body.assign(bodyBytes.data(), bodyBytes.length());
    return status;
}

extern "C" {

void bao_result(const uint8_t* p, uint64_t n)
{
    bao::state().result.assign(reinterpret_cast<const char*>(p), n);
}

int32_t bao_dispatch(const uint8_t* method, uint64_t methodLength, const uint8_t* target, uint64_t targetLength, uint8_t* lengths, uint64_t n)
{
    int status = dispatch(method, methodLength, target, targetLength);
    if (n == 8) {
        put32(lengths, bao::state().body.size());
        put32(lengths + 4, bao::state().type.size());
    }
    return status;
}

void bao_take_body(uint8_t* out, uint64_t n)
{
    std::string& s = bao::state().body;
    memcpy(out, s.data(), std::min<size_t>(n, s.size()));
}

void bao_take_type(uint8_t* out, uint64_t n)
{
    std::string& s = bao::state().type;
    memcpy(out, s.data(), std::min<size_t>(n, s.size()));
}

}
