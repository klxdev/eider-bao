// `bao`: run a JavaScript module; if it called Bao.serve, hand the main thread to the server.
#include "host.h"

#include <JavaScriptCore/Completion.h>
#include <JavaScriptCore/InitializeThreading.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/SourceCode.h>
#include <JavaScriptCore/TopExceptionScope.h>
#include <wtf/MainThread.h>
#include <cstdio>
#include <cstring>
#include <unistd.h>

#include "baocore.h"
#include "prelude.h"

using namespace JSC;

namespace bao {
State& state()
{
    static State s;
    return s;
}
}

[[noreturn]] static void finish(int code)
{
    // Eider's runtime threads and the engine's are still alive: leave without running
    // static destructors under them.
    fflush(stdout);
    fflush(stderr);
    _exit(code);
}

static int runModule(const char* file)
{
    bao::State& s = bao::state();
    VM& vm = VM::create(HeapType::Large).leakRef();
    s.vm = &vm;
    JSLockHolder lock(vm);
    auto* global = reinterpret_cast<JSGlobalObject*>(s.global = bao::createGlobalObject(vm));
    gcProtect(global);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);

    NakedPtr<Exception> exception;
    evaluate(global, makeSource(String::fromUTF8(kPrelude), SourceOrigin { }, SourceTaintedOrigin::Untainted, "bao:prelude"_s), JSValue(), exception);
    if (exception) {
        bao::printError(global, exception->value());
        return 1;
    }

    // "main.mjs" is a file here, not a package name.
    String name = String::fromUTF8(file);
    if (!name.startsWith('/') && !name.startsWith("./"_s) && !name.startsWith("../"_s))
        name = makeString("./"_s, name);
    JSPromise* promise = loadAndEvaluateModule(global, name, nullptr, nullptr);
    if (auto* thrown = scope.exception()) {
        JSValue value = thrown->value();
        scope.clearException();
        bao::printError(global, value);
        return 1;
    }
    promise->markAsHandled();
    vm.drainMicrotasks();
    switch (promise->status()) {
    case JSPromise::Status::Rejected:
        bao::printError(global, promise->result());
        return 1;
    case JSPromise::Status::Pending:
        fprintf(stderr, "error: %s is still waiting on a promise that nothing will settle\n", file);
        return 1;
    default:
        return 0;
    }
}

int main(int argc, char** argv)
{
    int first = 1;
    if (argc > first && !strcmp(argv[first], "run"))
        first++;
    if (argc <= first) {
        fprintf(stderr, "usage: bao [run] <file.js|file.mjs>\n");
        finish(2);
    }

    WTF::initializeMainThread();
    JSC::initialize();

    int code = runModule(argv[first]);
    // The engine lock is free here: the server takes it for each request.
    if (!code && bao::state().port >= 0)
        code = eider_serve_http(bao::state().port);
    finish(code);
}
