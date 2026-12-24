#pragma once
#include "config.h"

#include <JavaScriptCore/JSGlobalObject.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/SourceCode.h>
#include <JavaScriptCore/Strong.h>
#include <cstdint>
#include <deque>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace bao {

class GlobalObject;

// Something JavaScript asked of the event loop (core/loop.ei, which has the same list).
struct Op {
    enum Kind : int32_t {
        None = 0,
        TimerStart = 1, // id, number: when, in nanoseconds on the monotonic clock
        TimerStop = 2, // id
        TimerRef = 3, // id, number: 1 if the timer keeps the program alive
        Serve = 4, // id, number: what eider_listen answered
        Respond = 5, // id, number: status, first: headers, second: body
        File = 6, // id, number: which operation (core/files.ei), first: path, second: data
        Immediate = 7, // id
        Fetch = 8, // id, first: head (core/fetch.ei), second: body
        Abort = 9, // id of a fetch
        Stop = 10, // id, number: server, first: "now" to leave its requests unanswered
        Crypto = 11, // id, first: head (core/crypto.ei), second: arguments
        Read = 12, // id, number: a file descriptor
        Hold = 13, // id of a Read, number: 1 if it keeps the program alive
        Pull = 15, // id, number: a Fetch whose body this asks more of
        Write = 16, // id, number: connection (core/sockets.ei), first: the kind of piece, second: the piece
        Connect = 17, // id, number: port, or -1 for a WebSocket, first: where to
        Listen = 18, // id, number: what eider_listen answered
        Unlisten = 19, // id of a Listen
        More = 20, // id of a socket that is ready for its next piece
        Signal = 14, // id: which signal, number: 1 to be told of it
    };
    Kind kind = None;
    int64_t id = 0;
    int64_t number = 0;
    std::string first, second;
};

// What the host keeps between turns. Main thread only.
struct State {
    JSC::VM* vm = nullptr;
    GlobalObject* global = nullptr;
    std::string file;                      // the program, as the user named it
    std::vector<std::string> arguments;    // its command line
    JSC::Strong<JSC::JSPromise> entry;     // its module's promise, until that is fulfilled
    JSC::Strong<JSC::JSObject> fire;       // the prelude's function that runs a timer
    JSC::Strong<JSC::JSObject> dispatch;   // the one that answers a request
    JSC::Strong<JSC::JSObject> event;      // the one that hears of connections
    JSC::Strong<JSC::JSObject> describe;   // the one that writes the ES module for a CommonJS one
    JSC::Strong<JSC::JSObject> atExit;     // and the one that runs when nothing is left to do
    JSC::Strong<JSC::JSObject> onError;    // the one that is told of errors nothing caught
    std::deque<Op> ops;                    // queued by JavaScript, not yet collected
    Op op;                                 // the one the loop is looking at
    std::unordered_map<int64_t, JSC::Strong<JSC::JSPromise>> promises; // by operation id
    std::vector<JSC::Strong<JSC::JSPromise>> rejected; // in this turn, with no handler yet
    int64_t engineAt = INT64_MAX;          // when the engine's next timer is due
    bool failed = false;                   // an error ended the program
    int exitCode = 0;                      // process.exitCode
    bool loaded = false;                   // the program's first file has been read
    std::unordered_map<std::string, std::string> commonjs; // JavaScript read but not run yet, by path
    std::string evalPath, evalSource;      // for `bao -e`: a file that is not there, and its text
    std::unordered_set<std::string> mocked; // modules that a test replaced, by path
    bool coverage = false;                 // whether what runs is counted (bao test --coverage)
    std::vector<std::pair<std::string, JSC::SourceCode>> covered; // the modules that count
    std::string result;                    // bao_result: the last answer from Eider
};

State& state();
GlobalObject* createGlobalObject(JSC::VM&);
// Prints a thrown or rejected value: its stack, or where it is for a syntax error, and the
// errors it was caused by or holds.
void printError(JSC::JSGlobalObject*, JSC::JSValue);
// Whether the program listens for such errors (process.on) and has been told of this one.
bool programHandles(JSC::JSGlobalObject*, JSC::JSValue, JSC::JSPromise* = nullptr);

// Lets the engine's run loop wake the event loop. Call once, before the VM exists.
void watchEngine();
// Loads and evaluates the program's module, as the first turn.
void start(const char* file);
[[noreturn]] void finish(int code);

// host/cli.cpp. What `bao run <name>` runs: a script or a package's command. Does not return, or
// answers false if there is no such name.
bool runScript(const std::string& name, const std::vector<std::string>& arguments);
void listScripts();
// Runs this program again, without `--watch`, each time a file that it had loaded changes.
[[noreturn]] void watch(std::vector<std::string> arguments);
// Tells the process that watches, if there is one, of a file.
void loaded(const std::string& path);

} // namespace bao
