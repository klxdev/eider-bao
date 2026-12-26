#pragma once
#include "config.h"
#include <cstdint> // the headers of the engine need it first

#include <JavaScriptCore/ArrayBuffer.h>
#include <JavaScriptCore/JSGlobalObject.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/SourceCode.h>
#include <JavaScriptCore/Strong.h>
#include <atomic>
#include <deque>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <vector>
#include <pthread.h>

namespace bao {

class GlobalObject;

// Something JavaScript asked of the event loop (core/loop.ei, which has the same list).
struct Op {
    enum Kind : int32_t {
        None = 0,
        TimerStart = 1, // id, number: when, in nanoseconds on the monotonic clock
        TimerStop = 2, // id
        TimerRef = 3, // id, number: 1 if the timer keeps the program alive
        Serve = 4, // id, number: what `listenOn` answered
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
        Listen = 18, // id, number: what `listenOn` answered
        Unlisten = 19, // id of a Listen
        More = 20, // id of a socket that is ready for its next piece
        Worker = 23, // id, number: what __bao_worker answered; its thread runs from now on
        Signal = 14, // id: which signal, number: 1 to be told of it
    };
    Kind kind = None;
    int64_t id = 0;
    int64_t number = 0;
    std::string first, second;
};

// What one thread sends to another (host/workers.cpp).
struct Message {
    int64_t end = 0;                       // which end of a channel it is for
    bool close = false;                    // the other end was closed: the last one
    std::string text;
    std::vector<JSC::ArrayBufferContents> buffers;
    std::string channel;                   // of a BroadcastChannel: # and its name
};

// What the host keeps between turns, for each thread that runs JavaScript: only that thread uses
// it, but for the members at the end.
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
    JSC::Strong<JSC::JSObject> runTicks;   // runs what process.nextTick was given
    bool ticks = false;                    // whether there is any
    JSC::Strong<JSC::JSObject> onError;    // the one that is told of errors nothing caught
    std::deque<Op> ops;                    // queued by JavaScript, not yet collected
    Op op;                                 // the one the loop is looking at
    std::unordered_map<int64_t, JSC::Strong<JSC::JSPromise>> promises; // by operation id
    struct Rejection {
        JSC::Strong<JSC::JSPromise> promise;
        JSC::Strong<JSC::Unknown> stores; // what AsyncLocalStorage had
    };
    std::vector<Rejection> rejected; // in this turn, with no handler yet
    int64_t engineAt = INT64_MAX;          // when the engine's next timer is due
    JSC::Strong<JSC::JSObject> onMessage;  // the one that hears from other threads
    bool failed = false;                   // an error ended the program
    bool exited = false;                   // process.exit was called, in a worker
    int entryCode = 1;                     // to end with when the program's module is never done
    int64_t worker = 0;                    // which thread this is; 0 is the main one
    int exitCode = 0;                      // process.exitCode
    bool loaded = false;                   // the program's first file has been read
    std::unordered_map<std::string, std::string> commonjs; // JavaScript read but not run yet, by path
    std::unordered_map<std::string, std::string> given;    // what `_compile` got for an ES module, until that is loaded
    std::string evalPath, evalSource;      // for `bao -e`: a file that is not there, and its text
    std::unordered_set<std::string> mocked; // modules that a test replaced, by path
    std::string envFiles = "-";            // `.env` files to read: "" the usual ones, "-" none, else paths, each with a NUL
    std::string testFile;                  // what `bao test` runs in this process
    bool coverage = false;                 // whether what runs is counted (bao test --coverage)
    std::vector<std::pair<std::string, JSC::SourceCode>> covered; // the modules that count
    std::string result;                    // bao_result: the last answer from Eider
    pthread_t thread = pthread_self();
    int engineFd = -1;                     // wakes the event loop, once engineWoken is set
    std::atomic<bool> engineWoken { false };
    std::atomic<bool> stopping { false };  // a worker that runs no more JavaScript
    std::unordered_set<int> files;         // open in a worker, which closes them when it ends
    double engineStart = 0, loopStart = 0, loopEnd = 0; // for performance.nodeTiming, as __bao_now gives them
    double idle = 0;                       // milliseconds that the loop waited
    double rounds = 0, turns = 0;          // of the loop
    std::deque<Message> inbox;             // under the lock of host/workers.cpp
};

State& state(); // this thread's

// host/direct.cpp: whether the program has only one CPU, and the answer to a request that is served without
// a task; false if this is not one, or its task has to give it.
extern bool oneCPU;
bool respondDirectly(int64_t id, int32_t how, std::string_view headers, std::string_view body);
double monotonic(); // milliseconds

// The program that `bao build --compile` put at the end of this executable, for every thread. Its path is
// the executable's with .js, so that what it imports or reads is looked for beside the executable.
struct Program {
    std::string path, source;
};
extern Program program;
// The options that are Node's own, for JavaScript to read; for every thread.
inline std::vector<std::string> nodeOptions;
// Makes this thread's engine and runs the prelude in it; and gives its memory back.
bool createEngine();
void dropEngine();
// Lets other threads send to this one.
void registerThread();
void addWorkerFunctions(JSC::VM&, JSC::JSGlobalObject*);
void addContextFunctions(JSC::VM&, JSC::JSGlobalObject*);
void addCodecFunctions(JSC::VM&, JSC::JSGlobalObject*);
void addTlsFunctions(JSC::VM&, JSC::JSGlobalObject*);
// Runs the next message from another thread; false if there is none.
bool nextMessage(JSC::JSGlobalObject*);
size_t waitingMessages();
// When nothing is left to do: `exit` listeners, and an error if the program is still waiting.
void lastTurn();
GlobalObject* createGlobalObject(JSC::VM&);
// Prints a thrown or rejected value: its stack, or where it is for a syntax error, and the
// errors it was caused by or holds.
void printError(JSC::JSGlobalObject*, JSC::JSValue);
// Whether the program listens for such errors (process.on) and has been told of this one.
bool programHandles(JSC::JSGlobalObject*, JSC::JSValue, JSC::JSPromise* = nullptr);

// Lets the engine's run loop wake the event loop. Call once, before the VM exists.
bool watchEngine(); // false if the process may open no more files
// Loads and evaluates the program's module, as the first turn.
void start(const char* file);
[[noreturn]] void finish(int code);
void restoreTerminal(); // from raw mode

// host/cli.cpp. What `bao run <name>` runs: a script or a package's command. Does not return, or
// answers false if there is no such name.
bool runScript(const std::string& name, const std::vector<std::string>& arguments);
void listScripts();
// Runs this program again, without `--watch`, each time a file that it had loaded changes.
[[noreturn]] void watch(std::vector<std::string> arguments);
// Tells the process that watches, if there is one, of a file.
void loaded(const std::string& path);

} // namespace bao
