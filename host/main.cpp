// `bao`: install packages, or evaluate a JavaScript module, then hand the main thread to the event loop.
#include "host.h"

#include <JavaScriptCore/Completion.h>
#include <JavaScriptCore/InitializeThreading.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/SourceCode.h>
#include <wtf/MainThread.h>
#include <cstdio>
#include <cstring>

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

static bool createEngine()
{
    bao::State& s = bao::state();
    VM& vm = VM::create(HeapType::Large).leakRef();
    s.vm = &vm;
    JSLockHolder lock(vm);
    auto* global = reinterpret_cast<JSGlobalObject*>(s.global = bao::createGlobalObject(vm));
    gcProtect(global);

    NakedPtr<Exception> exception;
    evaluate(global, makeSource(String::fromUTF8(kPrelude), SourceOrigin { }, SourceTaintedOrigin::Untainted, "bao:prelude"_s), JSValue(), exception);
    if (exception)
        bao::printError(global, exception->value());
    return !exception;
}

int main(int argc, char** argv)
{
    int first = 1;
    if (argc > first && !strcmp(argv[first], "run"))
        first++;
    if (argc <= first) {
        fprintf(stderr, "usage: bao [run] <file.ts|file.tsx|file.js> [arguments]\n"
            "       bao install [--frozen-lockfile]\n"
            "       bao add [-d] <package>[@<version>]...\n");
        bao::finish(2);
    }

    std::string command = argc > 1 ? argv[1] : "";
    if (command == "install" || command == "i" || command == "add") {
        if (command == "add" && argc == 2) {
            fprintf(stderr, "usage: bao add [-d] <package>[@<version>]...\n");
            bao::finish(2);
        }
        for (int i = 2; i < argc; i++)
            bao::state().op.first.append(argv[i]).push_back('\0');
        eider_install(); // ends the process
    }

    WTF::initializeMainThread();
    JSC::initialize();
    bao::state().file = argv[first];
    bao::state().arguments.assign(argv + first + 1, argv + argc);
    bao::watchEngine();
    if (!createEngine())
        bao::finish(1);

    bao::start(argv[first]);
    eider_run_loop(); // ends the process
}
