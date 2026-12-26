// The functions the Eider core declares `extern "c"`. Eider calls them on the thread of the event
// loop, which is the main one or a worker's (host/workers.cpp).
#include "host.h"

#include <JavaScriptCore/CallData.h>
#include <JavaScriptCore/Completion.h>
#include <JavaScriptCore/DeferredWorkTimer.h>
#include <JavaScriptCore/Error.h>
#include <JavaScriptCore/GCActivityCallback.h>
#include <JavaScriptCore/IncrementalSweeper.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSGenericTypedArrayViewInlines.h>
#include <JavaScriptCore/JSString.h>
#include <JavaScriptCore/JSTypedArrays.h>
#include <JavaScriptCore/TopExceptionScope.h>
#include <wtf/MainThread.h>
#include <wtf/RunLoop.h>
#include <atomic>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <string>
#include <unordered_map>
#include <sys/eventfd.h>
#include <unistd.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <sys/socket.h>

using namespace JSC;

namespace bao {

static JSGlobalObject* global()
{
    return reinterpret_cast<JSGlobalObject*>(state().global);
}

static JSString* text(VM& vm, const uint8_t* p, uint64_t n)
{
    return jsString(vm, String::fromUTF8ReplacingInvalidSequences(std::span { reinterpret_cast<const char8_t*>(p), static_cast<size_t>(n) }));
}

void finish(int code)
{
    // Eider's runtime threads and the engine's are still alive: leave without running
    // static destructors under them.
    fflush(stdout);
    fflush(stderr);
    restoreTerminal();
    _exit(code);
}

// What process.nextTick was given and the microtasks, in turns, until there are none of either.
static void settle(VM& vm)
{
    State& s = state();
    do {
        if (std::exchange(s.ticks, false) && s.runTicks) {
            MarkedArgumentBuffer none;
            call(global(), s.runTicks.get(), none, "not a function"_s);
            if (vm.hasPendingTerminationException())
                return;
        }
        vm.drainMicrotasks();
    } while (s.ticks && !vm.hasPendingTerminationException());
}

// After a turn. A rejected module ends the program, whatever else is pending, and so does a
// rejection that nothing handled before the microtasks ran out.
static void checkRejections()
{
    State& s = state();
    for (auto& [rejection, stores] : std::exchange(s.rejected, { })) {
        if (s.stopping)
            return;
        if (rejection->isHandled())
            continue;
        s.vm->setAsyncContext(stores.get());
        bool handled = programHandles(global(), rejection->result(), rejection.get());
        s.vm->setAsyncContext(JSValue());
        if (handled) {
            settle(*s.vm);
            continue;
        }
        s.failed = true;
        printError(global(), rejection->result());
    }
    auto* promise = s.entry.get();
    if (!promise || promise->status() == JSPromise::Status::Pending)
        return;
    if (promise->status() == JSPromise::Status::Rejected && !s.failed && !programHandles(global(), promise->result())) {
        s.failed = true;
        printError(global(), promise->result());
    }
    s.entry.clear();
}

// One turn: runs `work` with the engine lock held, then the microtasks it left. An exception
// that `work` lets out ends the program.
template<typename Work> static void turn(const Work& work)
{
    State& s = state();
    if (s.stopping)
        return;
    VM& vm = *s.vm;
    JSLockHolder lock(vm);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    vm.finalizeSynchronousJSExecution(); // what a WeakRef kept alive for the last turn
    if (s.loopStart)
        s.turns++;
    work(vm, global());
    vm.setAsyncContext(JSValue()); // what `enterWith` left
    // A worker that is told to stop: whatever it was doing ends with this exception.
    auto stopped = [&] {
        if (!vm.hasPendingTerminationException())
            return false;
        scope.clearException();
        s.stopping = true;
        return true;
    };
    if (stopped())
        return;
    if (auto* exception = scope.exception()) {
        JSValue value = exception->value();
        scope.clearException();
        if (!programHandles(global(), value)) {
            s.failed = true;
            printError(global(), value);
            return;
        }
    }
    settle(vm);
    if (stopped())
        return;
    checkRejections();
    if (s.ticks)
        settle(vm);
    fflush(stdout);
}

void start(const char* file)
{
    turn([&](VM& vm, JSGlobalObject* globalObject) {
        // "main.mjs" is a file here, not a package name.
        String name = String::fromUTF8(file);
        if (!name.startsWith('/') && !name.startsWith("node:"_s) && !name.startsWith("./"_s) && !name.startsWith("../"_s))
            name = makeString("./"_s, name);
        JSPromise* promise = loadAndEvaluateModule(globalObject, name, nullptr, nullptr);
        if (!promise)
            return;
        promise->markAsHandled();
        state().entry.set(vm, promise);
    });
}

void lastTurn()
{
    State& s = state();
    s.loopEnd = monotonic();
    if (!s.failed && s.entry) {
        if (s.worker)
            s.exitCode = s.entryCode;
        else {
            fprintf(stderr, "error: %s is still waiting on a promise that nothing will settle\n", s.file.c_str());
            s.failed = true;
        }
    }
    if (!s.failed && s.atExit) {
        turn([&](VM&, JSGlobalObject* globalObject) {
            MarkedArgumentBuffer arguments;
            arguments.append(jsNumber(s.exitCode));
            call(globalObject, s.atExit.get(), arguments, "not a function"_s);
        });
    }
}

// ---- The engine's run loop
//
// Garbage collection timers, FinalizationRegistry callbacks and finished WebAssembly compiles
// wait on WTF's run loop for the main thread. Nothing else runs it, so the event loop does:
// the engine says when it has scheduled something, and `bao_engine` runs what is due.

bool watchEngine()
{
    State* s = &state();
    s->engineFd = eventfd(0, EFD_CLOEXEC | EFD_NONBLOCK);
    if (s->engineFd < 0)
        return false;
    // Called on any thread, with the run loop's lock held.
    RunLoop::setWakeUpCallback([s] {
        // This thread looks at the flag before it waits, so only others need to wake it.
        if (!s->engineWoken.exchange(true) && !pthread_equal(s->thread, pthread_self())) {
            uint64_t one = 1;
            [[maybe_unused]] auto n = write(s->engineFd, &one, sizeof one);
        }
    });
    return true;
}

static int64_t nextEngineTimer(VM& vm, int64_t now)
{
    int64_t at = INT64_MAX;
    auto consider = [&](JSRunLoopTimer* timer) {
        if (!timer)
            return;
        if (auto left = timer->timeUntilFire(); left && *left < 3600_s)
            at = std::min(at, now + std::max<int64_t>(0, left->nanosecondsAs<int64_t>()) + 1);
    };
    consider(vm.deferredWorkTimer.ptr());
    consider(vm.heap.fullActivityCallback());
    consider(vm.heap.edenActivityCallback());
    consider(&vm.heap.sweeper());
    return at;
}

} // namespace bao

using bao::state;

extern "C" {

void bao_result(const uint8_t* p, uint64_t n)
{
    state().result.assign(reinterpret_cast<const char*>(p), n);
}

int32_t bao_next()
{
    bao::State& s = state();
    if (s.ops.empty())
        return bao::Op::None;
    s.op = std::move(s.ops.front());
    s.ops.pop_front();
    return s.op.kind;
}

int64_t bao_op_id() { return state().op.id; }
int64_t bao_op_number() { return state().op.number; }

int64_t bao_op_len(int32_t which)
{
    return which ? state().op.second.size() : state().op.first.size();
}

void bao_op_text(int32_t which, uint8_t* out, uint64_t n)
{
    const std::string& s = which ? state().op.second : state().op.first;
    memcpy(out, s.data(), std::min<size_t>(n, s.size()));
}

// Notes that all threads of the program share: what core/packages.ei read of each package.
static std::mutex noteLock;
static std::unordered_map<std::string, std::string>& notes()
{
    static auto* map = new std::unordered_map<std::string, std::string>; // never freed: workers may outlive main
    return *map;
}
static std::string noteName(const uint8_t* name, uint64_t n) { return std::string(reinterpret_cast<const char*>(name), n); }

int64_t bao_note_len(const uint8_t* name, uint64_t n)
{
    std::lock_guard lock(noteLock);
    auto found = notes().find(noteName(name, n));
    return found == notes().end() ? -1 : static_cast<int64_t>(found->second.size());
}

void bao_note_text(const uint8_t* name, uint64_t n, uint8_t* out, uint64_t size)
{
    std::lock_guard lock(noteLock);
    auto found = notes().find(noteName(name, n));
    if (found != notes().end())
        memcpy(out, found->second.data(), std::min<size_t>(size, found->second.size()));
}

void bao_note_put(const uint8_t* name, uint64_t n, const uint8_t* text, uint64_t size)
{
    std::lock_guard lock(noteLock);
    notes().emplace(noteName(name, n), std::string(reinterpret_cast<const char*>(text), size)); // the first stays, so that lengths do too
}

void bao_fire(int64_t timer)
{
    bao::turn([&](VM&, JSGlobalObject* globalObject) {
        MarkedArgumentBuffer arguments;
        arguments.append(jsNumber(timer));
        call(globalObject, state().fire.get(), arguments, "not a function"_s);
    });
}

// Settles the promise of operation `id`: with the bytes as a Uint8Array, or with an Error.
void bao_settle(int64_t id, bool ok, const uint8_t* p, uint64_t n)
{
    bao::turn([&](VM& vm, JSGlobalObject* globalObject) {
        auto entry = state().promises.find(id);
        if (entry == state().promises.end())
            return;
        JSPromise* promise = entry->second.get();
        EnsureStillAliveScope alive(promise);
        state().promises.erase(entry);
        if (!ok) {
            promise->reject(vm, createError(globalObject, bao::text(vm, p, n)->value(globalObject)));
            return;
        }
        auto scope = DECLARE_THROW_SCOPE(vm);
        auto buffer = ArrayBuffer::tryCreate(std::span { p, static_cast<size_t>(n) });
        if (!buffer) {
            promise->reject(vm, createOutOfMemoryError(globalObject));
            return;
        }
        auto* bytes = JSUint8Array::create(globalObject, globalObject->typedArrayStructure(TypeUint8, false), WTF::move(buffer), 0, n);
        RETURN_IF_EXCEPTION(scope, void());
        scope.release();
        promise->resolve(globalObject, vm, bytes);
    });
}

void bao_request(int64_t id, int64_t server, const uint8_t* method, uint64_t methodLength, const uint8_t* target, uint64_t targetLength,
    const uint8_t* headers, uint64_t headersLength, const uint8_t* body, uint64_t bodyLength)
{
    bao::turn([&](VM& vm, JSGlobalObject* globalObject) {
        MarkedArgumentBuffer arguments;
        arguments.append(jsNumber(id));
        arguments.append(jsNumber(server));
        arguments.append(bao::text(vm, method, methodLength));
        arguments.append(bao::text(vm, target, targetLength));
        // Header values are bytes, which JavaScript sees as Latin-1.
        arguments.append(jsString(vm, String(std::span { reinterpret_cast<const Latin1Character*>(headers), static_cast<size_t>(headersLength) })));
        if (bodyLength) {
            auto scope = DECLARE_THROW_SCOPE(vm);
            auto buffer = ArrayBuffer::tryCreate(std::span { body, static_cast<size_t>(bodyLength) });
            if (!buffer) {
                throwOutOfMemoryError(globalObject, scope);
                return;
            }
            auto* bytes = JSUint8Array::create(globalObject, globalObject->typedArrayStructure(TypeUint8, false), WTF::move(buffer), 0, bodyLength);
            RETURN_IF_EXCEPTION(scope, void());
            arguments.append(bytes);
            scope.release();
        }
        call(globalObject, state().dispatch.get(), arguments, "not a function"_s);
    });
}

void bao_event(int64_t id, int32_t kind, const uint8_t* p, uint64_t n)
{
    bao::turn([&](VM& vm, JSGlobalObject* globalObject) {
        auto scope = DECLARE_THROW_SCOPE(vm);
        auto buffer = ArrayBuffer::tryCreate(std::span { p, static_cast<size_t>(n) });
        if (!buffer) {
            throwOutOfMemoryError(globalObject, scope);
            return;
        }
        auto* bytes = JSUint8Array::create(globalObject, globalObject->typedArrayStructure(TypeUint8, false), WTF::move(buffer), 0, n);
        RETURN_IF_EXCEPTION(scope, void());
        MarkedArgumentBuffer arguments;
        arguments.append(jsNumber(id));
        arguments.append(jsNumber(kind));
        arguments.append(bytes);
        scope.release();
        call(globalObject, state().event.get(), arguments, "not a function"_s);
    });
}

int64_t bao_engine(int64_t now)
{
    bao::State& s = state();
    s.rounds++;
    if (!s.loopStart)
        s.loopStart = bao::monotonic();
    if (s.stopping)
        return s.engineAt;
    if (s.engineWoken.exchange(false) || s.engineAt <= now) {
        // Those that are here now; what they lead to waits for the next round.
        for (size_t n = bao::waitingMessages(); n && !s.stopping && !s.failed; n--)
            bao::turn([&](VM&, JSGlobalObject* globalObject) { bao::nextMessage(globalObject); });
        if (bao::waitingMessages())
            s.engineWoken = true;
        RunLoop::cycle(); // its timers take the engine lock themselves
        // What it ran, such as the code after a compile of WebAssembly, may have left ticks and rejections.
        bao::turn([](VM&, JSGlobalObject*) { });
        JSLockHolder lock(*s.vm);
        s.engineAt = bao::nextEngineTimer(*s.vm, now);
    }
    return s.engineAt;
}

void bao_waited(int64_t time) { state().idle += time / 1e6; }

bool bao_engine_ready() { return state().engineWoken.load(); }

bool bao_engine_pending()
{
    JSLockHolder lock(*state().vm);
    return state().vm->deferredWorkTimer->hasImminentlyScheduledWork();
}

int32_t bao_engine_fd() { return state().engineFd; }

bool bao_failed() { return state().failed || state().stopping; }

void bao_fail(const uint8_t* p, uint64_t n)
{
    fprintf(stderr, "error: %.*s\n", static_cast<int>(n), reinterpret_cast<const char*>(p));
    state().failed = true;
}

bool bao_arm()
{
#if defined(__aarch64__)
    return true;
#else
    return false;
#endif
}

// Changes how a TCP socket works. `how` is a letter and numbers: "n 1" for no delay, "k 1 60 1 10" to
// keep it alive (after how many seconds, how many between two probes, how many probes), "t 16" for
// the type of service, "r" to break the connection off so that the other side gets a reset, and "x"
// to wake whoever waits for it, as it is closed next.
void bao_tune(int32_t fd, const uint8_t* p, uint64_t n)
{
    std::string how(reinterpret_cast<const char*>(p), n);
    int values[4] = {};
    if (how.size() > 1)
        sscanf(how.c_str() + 1, "%d %d %d %d", &values[0], &values[1], &values[2], &values[3]);
    auto set = [&](int level, int name, int value) { setsockopt(fd, level, name, &value, sizeof value); };
    if (how[0] == 'n')
        set(IPPROTO_TCP, TCP_NODELAY, values[0]);
    else if (how[0] == 't') {
        set(IPPROTO_IP, IP_TOS, values[0]);
        set(IPPROTO_IPV6, IPV6_TCLASS, values[0]);
    } else if (how[0] == 'k') {
        set(SOL_SOCKET, SO_KEEPALIVE, values[0]);
        if (values[0]) {
            if (values[1])
                set(IPPROTO_TCP, TCP_KEEPIDLE, values[1]);
            set(IPPROTO_TCP, TCP_KEEPINTVL, values[2] ? values[2] : 1);
            set(IPPROTO_TCP, TCP_KEEPCNT, values[3] ? values[3] : 10);
        }
    } else if (how[0] == 'r') {
        sockaddr none {};
        none.sa_family = AF_UNSPEC;
        connect(fd, &none, sizeof none);
    } else if (how[0] == 'x') {
        // The end is not said here if nobody is stuck in a write: when bytes are left that nobody read,
        // closing resets the connection, and the other side is to learn that first.
        // What had come by now does not count: Node would have read it.
        char piece[65536];
        (void)!recv(fd, piece, sizeof piece, MSG_DONTWAIT);
        pollfd state { fd, POLLOUT, 0 };
        shutdown(fd, poll(&state, 1, 0) == 1 && (state.revents & POLLOUT) ? SHUT_RD : SHUT_RDWR);
    }
}

bool bao_idle()
{
    bool heard = false;
    if (!state().failed && state().atExit)
        bao::turn([&](VM&, JSGlobalObject* globalObject) {
            MarkedArgumentBuffer arguments;
            arguments.append(jsNumber(state().exitCode));
            arguments.append(jsBoolean(true));
            heard = call(globalObject, state().atExit.get(), arguments, "not a function"_s).isTrue();
        });
    return heard;
}

void bao_exit()
{
    bao::lastTurn();
    bao::finish(state().failed ? 1 : state().exitCode);
}

}
