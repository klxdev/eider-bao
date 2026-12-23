#pragma once
#include "config.h"

#include <JavaScriptCore/JSGlobalObject.h>
#include <JavaScriptCore/Strong.h>
#include <string>

namespace bao {

class GlobalObject;

// What the host keeps between the script and the Eider server loop. Main thread only.
struct State {
    JSC::VM* vm = nullptr;
    GlobalObject* global = nullptr;
    int port = -1;                        // set by Bao.serve
    JSC::Strong<JSC::JSObject> dispatch;  // the script's side of Bao.serve
    std::string result;                   // bao_result: the last answer from Eider
    std::string body, type;               // a response, waiting for Eider to take it
};

State& state();
GlobalObject* createGlobalObject(JSC::VM&);
// Prints a thrown or rejected value, with its stack when it has one.
void printError(JSC::JSGlobalObject*, JSC::JSValue);

} // namespace bao
