// Threads that run JavaScript of their own, and the messages between them. Each has an engine, a
// State and an event loop (core/loop.ei); nothing of the engine's is shared but the memory of
// SharedArrayBuffers. A message is text (js/workers.js writes and reads it) and buffers, which
// move without being copied.
#include "host.h"

#include <JavaScriptCore/CallData.h>
#include <JavaScriptCore/Error.h>
#include <JavaScriptCore/JSArray.h>
#include <JavaScriptCore/JSArrayBuffer.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSWebAssemblyModule.h>
#include <JavaScriptCore/WasmModule.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <wtf/Lock.h>
#include <wtf/RunLoop.h>
#include <memory>
#include <unistd.h>

using namespace JSC;

namespace bao {

// One end of a channel between threads. While its port is on the way to a thread it has no owner,
// and keeps what is sent to it.
struct End {
    int64_t peer;
    State* owner = nullptr;
    std::deque<Message> waiting;
};
struct Worker {
    std::string file, source;
    bool eval = false;
    Message boot;
    State* parent = nullptr;
    State* running = nullptr;
    bool stopped = false; // before it began
    std::deque<Message> early; // for it, before it began
};

static Lock lock; // of all below, and of every State's inbox
static std::unordered_map<int64_t, End> ends;
static std::unordered_map<int64_t, Worker> workers;
static std::unordered_map<int64_t, State*> threads; // by thread id; the main one is 0
static int64_t lastEnd = 0, lastWorker = 0;

// The environment variables that threads share, in their order.
struct Environment {
    int64_t version = 0;
    std::vector<std::pair<std::string, std::string>> all;
};
static std::unordered_map<int64_t, Environment> environments;
static int64_t lastEnvironment = 0;
// WebAssembly modules on their way to another thread.
static std::unordered_map<int64_t, Ref<Wasm::Module>> modules;
static int64_t lastModule = 0;

static void wake(State& s)
{
    if (!s.engineWoken.exchange(true) && !pthread_equal(s.thread, pthread_self())) {
        uint64_t one = 1;
        [[maybe_unused]] auto n = write(s.engineFd, &one, sizeof one);
    }
}

static void deliver(int64_t to, Message&& message)
{
    auto at = ends.find(to);
    if (at == ends.end())
        return;
    message.end = to;
    if (State* owner = at->second.owner) {
        owner->inbox.push_back(WTF::move(message));
        wake(*owner);
    } else
        at->second.waiting.push_back(WTF::move(message));
}

static void closeEnd(int64_t id)
{
    auto at = ends.find(id);
    if (at == ends.end())
        return;
    int64_t peer = at->second.peer;
    ends.erase(at);
    Message last;
    last.close = true;
    deliver(peer, WTF::move(last));
}

static std::string utf8(JSGlobalObject* globalObject, JSValue value)
{
    if (value.isUndefinedOrNull())
        return { };
    auto text = value.toWTFString(globalObject).utf8();
    return std::string(text.data(), text.length());
}

// Takes the text and the array of buffers; those that are not shared are detached.
static Message messageOf(JSGlobalObject* globalObject, JSValue text, JSValue buffers)
{
    VM& vm = globalObject->vm();
    Message message;
    message.text = utf8(globalObject, text);
    if (auto* array = dynamicDowncast<JSArray>(buffers)) {
        for (unsigned i = 0; i < array->length(); i++) {
            ArrayBufferContents contents;
            if (auto* buffer = dynamicDowncast<JSArrayBuffer>(array->getIndex(globalObject, i))) {
                if (buffer->impl()->isShared())
                    buffer->impl()->shareWith(contents);
                else
                    buffer->impl()->transferTo(vm, contents);
            }
            message.buffers.push_back(WTF::move(contents));
        }
    }
    return message;
}

static JSValue buffersOf(JSGlobalObject* globalObject, Message& message)
{
    VM& vm = globalObject->vm();
    MarkedArgumentBuffer list;
    for (auto& contents : message.buffers) {
        auto buffer = ArrayBuffer::create(WTF::move(contents));
        list.append(JSArrayBuffer::create(vm, globalObject->arrayBufferStructure(buffer->sharingMode()), WTF::move(buffer)));
    }
    return constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), list);
}
static JSValue textOf(JSGlobalObject* globalObject, const Message& message)
{
    if (message.close)
        return jsUndefined();
    return jsString(globalObject->vm(), String::fromUTF8(std::span { reinterpret_cast<const char8_t*>(message.text.data()), message.text.size() }));
}

size_t waitingMessages()
{
    Locker locker { lock };
    return state().inbox.size();
}

bool nextMessage(JSGlobalObject* globalObject)
{
    Message message;
    {
        Locker locker { lock };
        State& s = state();
        if (s.inbox.empty())
            return false;
        message = WTF::move(s.inbox.front());
        s.inbox.pop_front();
    }
    if (!state().onMessage)
        return true;
    MarkedArgumentBuffer arguments;
    arguments.append(message.channel.empty() ? jsNumber(message.end) : jsString(globalObject->vm(), String::fromUTF8(message.channel.c_str())));
    arguments.append(textOf(globalObject, message));
    arguments.append(buffersOf(globalObject, message));
    call(globalObject, state().onMessage.get(), arguments, "not a function"_s);
    return true;
}

// With the lock held.
static void stop(Worker& worker)
{
    worker.stopped = true;
    if (State* s = worker.running) {
        s->stopping = true;
        s->vm->setHasTerminationRequest(); // for a thread in Atomics.wait
        s->vm->notifyNeedTermination();
        wake(*s);
    }
}

// __bao_ends(): a new channel's first end; the second is the number after it
static JSC_DECLARE_HOST_FUNCTION(newEnds);
JSC_DEFINE_HOST_FUNCTION(newEnds, (JSGlobalObject*, CallFrame*))
{
    Locker locker { lock };
    int64_t a = lastEnd + 1, b = lastEnd += 2;
    ends[a].peer = b;
    ends[b].peer = a;
    return JSValue::encode(jsNumber(a));
}

// __bao_own(end, mine): takes an end for this thread, with what waits at it, or lets it go
static JSC_DECLARE_HOST_FUNCTION(ownEnd);
JSC_DEFINE_HOST_FUNCTION(ownEnd, (JSGlobalObject*, CallFrame* callFrame))
{
    Locker locker { lock };
    auto at = ends.find(callFrame->argument(0).asAnyInt());
    if (at == ends.end())
        return JSValue::encode(jsBoolean(false));
    State& s = state();
    End& end = at->second;
    if (callFrame->argument(1).isTrue()) {
        end.owner = &s;
        for (auto& message : std::exchange(end.waiting, { }))
            s.inbox.push_back(WTF::move(message));
        wake(s);
    } else {
        end.owner = nullptr;
        std::deque<Message> rest;
        for (auto& message : s.inbox)
            (message.channel.empty() && message.end == at->first ? end.waiting : rest).push_back(WTF::move(message));
        s.inbox = WTF::move(rest);
    }
    return JSValue::encode(jsBoolean(true));
}

// __bao_post(end, text, buffers, back): sends to the other end, or with `back` puts it in front
// of what waits at this one. Without a text it closes the channel.
static JSC_DECLARE_HOST_FUNCTION(post);
JSC_DEFINE_HOST_FUNCTION(post, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    int64_t id = callFrame->argument(0).asAnyInt();
    if (callFrame->argument(1).isUndefined()) {
        Locker locker { lock };
        closeEnd(id);
        return JSValue::encode(jsUndefined());
    }
    Message message = messageOf(globalObject, callFrame->argument(1), callFrame->argument(2));
    Locker locker { lock };
    auto at = ends.find(id);
    if (at == ends.end())
        return JSValue::encode(jsUndefined());
    if (callFrame->argument(3).isTrue()) {
        message.end = id;
        at->second.waiting.push_front(WTF::move(message));
    } else
        deliver(at->second.peer, WTF::move(message));
    return JSValue::encode(jsUndefined());
}

// __bao_receive(end): [text, buffers] of the next message that waits for it, or undefined
static JSC_DECLARE_HOST_FUNCTION(receive);
JSC_DEFINE_HOST_FUNCTION(receive, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    int64_t id = callFrame->argument(0).asAnyInt();
    Message message;
    {
        Locker locker { lock };
        auto& inbox = state().inbox;
        auto at = std::find_if(inbox.begin(), inbox.end(), [&](auto& m) { return m.channel.empty() && m.end == id && !m.close; });
        if (at == inbox.end())
            return JSValue::encode(jsUndefined());
        message = WTF::move(*at);
        inbox.erase(at);
    }
    MarkedArgumentBuffer pair;
    pair.append(textOf(globalObject, message));
    pair.append(buffersOf(globalObject, message));
    return JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), pair));
}

// __bao_on_message(tell): `tell(end, text, buffers)` for each message, with the name that
// __bao_broadcast was given in place of the end for one to a thread
static JSC_DECLARE_HOST_FUNCTION(onMessage);
JSC_DEFINE_HOST_FUNCTION(onMessage, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    state().onMessage.set(globalObject->vm(), asObject(callFrame->argument(0)));
    return JSValue::encode(jsUndefined());
}

// __bao_threads(): the other threads. __bao_broadcast(thread, name, text, buffers) sends to one, and
// answers whether there is such a thread. One that has not begun gets it when it does.
static JSC_DECLARE_HOST_FUNCTION(otherThreads);
JSC_DEFINE_HOST_FUNCTION(otherThreads, (JSGlobalObject* globalObject, CallFrame*))
{
    MarkedArgumentBuffer list;
    {
        Locker locker { lock };
        for (auto& [id, s] : threads) {
            if (s != &state())
                list.append(jsNumber(id));
        }
    }
    return JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), list));
}
static JSC_DECLARE_HOST_FUNCTION(broadcast);
JSC_DEFINE_HOST_FUNCTION(broadcast, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    Message message = messageOf(globalObject, callFrame->argument(2), callFrame->argument(3));
    message.channel = utf8(globalObject, callFrame->argument(1));
    JSValue thread = callFrame->argument(0);
    int64_t id = thread.isAnyInt() ? thread.asAnyInt() : -1;
    Locker locker { lock };
    if (auto at = threads.find(id); at != threads.end()) {
        at->second->inbox.push_back(WTF::move(message));
        wake(*at->second);
        return JSValue::encode(jsBoolean(true));
    }
    auto at = workers.find(id);
    if (at != workers.end())
        at->second.early.push_back(WTF::move(message));
    return JSValue::encode(jsBoolean(at != workers.end()));
}

// __bao_shared_env(): the number of new variables that threads can share.
// __bao_shared_env(id, seen): [version, name, value, ...] unless the version is `seen`
static JSC_DECLARE_HOST_FUNCTION(sharedEnvironment);
JSC_DEFINE_HOST_FUNCTION(sharedEnvironment, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    MarkedArgumentBuffer list;
    {
        Locker locker { lock };
        if (!callFrame->argumentCount()) {
            environments[++lastEnvironment];
            return JSValue::encode(jsNumber(lastEnvironment));
        }
        Environment& environment = environments[callFrame->argument(0).asAnyInt()];
        if (environment.version == callFrame->argument(1).asAnyInt())
            return JSValue::encode(jsUndefined());
        list.append(jsNumber(environment.version));
        for (auto& [name, value] : environment.all) {
            list.append(jsString(vm, String::fromUTF8ReplacingInvalidSequences(std::span { reinterpret_cast<const char8_t*>(name.data()), name.size() })));
            list.append(jsString(vm, String::fromUTF8ReplacingInvalidSequences(std::span { reinterpret_cast<const char8_t*>(value.data()), value.size() })));
        }
    }
    return JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), list));
}
// __bao_share_env(id, name, value): sets one of them, or without a value takes it away
static JSC_DECLARE_HOST_FUNCTION(shareEnvironment);
JSC_DEFINE_HOST_FUNCTION(shareEnvironment, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    std::string name = utf8(globalObject, callFrame->argument(1)), value = utf8(globalObject, callFrame->argument(2));
    Locker locker { lock };
    Environment& environment = environments[callFrame->argument(0).asAnyInt()];
    environment.version++;
    auto at = std::find_if(environment.all.begin(), environment.all.end(), [&](auto& one) { return one.first == name; });
    if (callFrame->argument(2).isUndefined()) {
        if (at != environment.all.end())
            environment.all.erase(at);
    } else if (at != environment.all.end())
        at->second = value;
    else
        environment.all.emplace_back(name, value);
    return JSValue::encode(jsUndefined());
}

// __bao_wasm_give(module): a number, for which __bao_wasm_take(number) makes the module again, once,
// in any thread. The compiled code is the same.
static JSC_DECLARE_HOST_FUNCTION(giveModule);
JSC_DEFINE_HOST_FUNCTION(giveModule, (JSGlobalObject*, CallFrame* callFrame))
{
    auto* module = dynamicDowncast<JSWebAssemblyModule>(callFrame->argument(0));
    if (!module)
        return JSValue::encode(jsNumber(0));
    Locker locker { lock };
    modules.emplace(++lastModule, Ref { module->module() });
    return JSValue::encode(jsNumber(lastModule));
}
static JSC_DECLARE_HOST_FUNCTION(takeModule);
JSC_DEFINE_HOST_FUNCTION(takeModule, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    RefPtr<Wasm::Module> module;
    {
        Locker locker { lock };
        if (auto at = modules.find(callFrame->argument(0).asAnyInt()); at != modules.end()) {
            module = at->second.ptr();
            modules.erase(at);
        }
    }
    if (!module)
        return JSValue::encode(jsUndefined());
    return JSValue::encode(JSWebAssemblyModule::create(globalObject->vm(), globalObject->webAssemblyModuleStructure(), module.releaseNonNull()));
}

// __bao_track(fd, open): the files that a worker has open, which are closed when it ends. Answers
// whether it was one of them.
static JSC_DECLARE_HOST_FUNCTION(track);
JSC_DEFINE_HOST_FUNCTION(track, (JSGlobalObject*, CallFrame* callFrame))
{
    int fd = callFrame->argument(0).asInt32();
    auto& files = state().files;
    bool known = files.contains(fd);
    if (callFrame->argument(1).isTrue())
        files.insert(fd);
    else
        files.erase(fd);
    return JSValue::encode(jsBoolean(known));
}

// __bao_worker(file, source, text, buffers): a new thread's id, for the operation that starts it.
// With a source, the file is only its name. The text and buffers are what __bao_boot() answers there.
static JSC_DECLARE_HOST_FUNCTION(newWorker);
JSC_DEFINE_HOST_FUNCTION(newWorker, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    Worker worker;
    worker.file = utf8(globalObject, callFrame->argument(0));
    worker.eval = !callFrame->argument(1).isUndefined();
    worker.source = utf8(globalObject, callFrame->argument(1));
    worker.boot = messageOf(globalObject, callFrame->argument(2), callFrame->argument(3));
    worker.parent = &state();
    Locker locker { lock };
    int64_t id = ++lastWorker;
    workers.emplace(id, WTF::move(worker));
    return JSValue::encode(jsNumber(id));
}
static JSC_DECLARE_HOST_FUNCTION(terminate);
JSC_DEFINE_HOST_FUNCTION(terminate, (JSGlobalObject*, CallFrame* callFrame))
{
    Locker locker { lock };
    if (auto at = workers.find(callFrame->argument(0).asAnyInt()); at != workers.end())
        stop(at->second);
    return JSValue::encode(jsUndefined());
}

// __bao_boot(): [text, buffers, thread id] in a worker, undefined in the main thread
static JSC_DECLARE_HOST_FUNCTION(boot);
JSC_DEFINE_HOST_FUNCTION(boot, (JSGlobalObject* globalObject, CallFrame*))
{
    State& s = state();
    if (!s.worker)
        return JSValue::encode(jsUndefined());
    Message message;
    {
        Locker locker { lock };
        message = WTF::move(workers[s.worker].boot);
    }
    MarkedArgumentBuffer list;
    list.append(textOf(globalObject, message));
    list.append(buffersOf(globalObject, message));
    list.append(jsNumber(s.worker));
    return JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), list));
}

// __bao_wake(): has the engine look at its own timers, such as one of Atomics.waitAsync
static JSC_DECLARE_HOST_FUNCTION(wakeEngine);
JSC_DEFINE_HOST_FUNCTION(wakeEngine, (JSGlobalObject*, CallFrame*))
{
    state().engineWoken = true;
    return JSValue::encode(jsUndefined());
}

void addWorkerFunctions(VM& vm, JSGlobalObject* global)
{
    auto add = [&](ASCIILiteral name, NativeFunction function, unsigned arity) {
        global->putDirectNativeFunction(vm, global, Identifier::fromString(vm, name), arity, function,
            ImplementationVisibility::Public, NoIntrinsic, static_cast<unsigned>(PropertyAttribute::DontEnum));
    };
    add("__bao_ends"_s, newEnds, 0);
    add("__bao_own"_s, ownEnd, 2);
    add("__bao_post"_s, post, 4);
    add("__bao_receive"_s, receive, 1);
    add("__bao_on_message"_s, onMessage, 1);
    add("__bao_threads"_s, otherThreads, 0);
    add("__bao_broadcast"_s, broadcast, 4);
    add("__bao_worker"_s, newWorker, 4);
    add("__bao_terminate"_s, terminate, 1);
    add("__bao_boot"_s, boot, 0);
    add("__bao_wake"_s, wakeEngine, 0);
    add("__bao_shared_env"_s, sharedEnvironment, 2);
    add("__bao_share_env"_s, shareEnvironment, 3);
    add("__bao_wasm_give"_s, giveModule, 1);
    add("__bao_wasm_take"_s, takeModule, 1);
    add("__bao_track"_s, track, 2);
}

static thread_local State* current = nullptr;
State& state()
{
    static State* main = new State;
    return current ? *current : *main;
}

void registerThread()
{
    Locker locker { lock };
    threads[state().worker] = &state();
}

} // namespace bao

using namespace bao;

extern "C" {

// Starts worker `id` on this thread, which is its own. Answers whether its loop has to run.
bool bao_worker_begin(int64_t id)
{
    auto* s = new State;
    s->worker = id;
    s->entryCode = 13; // Node's, for a top-level await that nothing settles
    current = s;
    std::string file;
    {
        Locker locker { bao::lock };
        Worker& worker = workers[id];
        file = worker.file;
        if (worker.eval) {
            char here[4096];
            s->evalPath = std::string(getcwd(here, sizeof here) ? here : "") + "/[eval].tsx";
            s->evalSource = std::move(worker.source);
            file = "[eval].tsx";
        }
    }
    s->file = file;
    if (!watchEngine())
        return false;
    bool ok = createEngine();
    {
        Locker locker { bao::lock };
        Worker& worker = workers[id];
        worker.running = s;
        threads[id] = s;
        for (auto& message : std::exchange(worker.early, { }))
            s->inbox.push_back(WTF::move(message));
        if (!s->inbox.empty())
            wake(*s);
        if (worker.stopped)
            stop(worker);
    }
    s->loopStart = monotonic();
    if (ok && !s->stopping)
        start(file.c_str());
    return ok && !s->stopping;
}

// After its loop: says goodbye, gives the engine's memory back and answers the exit code, or
// NOT_STARTED (js/workers.js).
int64_t bao_worker_end()
{
    State& s = state();
    if (s.engineFd < 0) {
        Locker locker { bao::lock };
        workers.erase(s.worker);
        return -1000;
    }
    if (!s.stopping && !s.failed)
        lastTurn();
    int64_t code = s.failed ? 1 : s.exitCode;
    if (s.stopping && !s.exited)
        code = 1; // it was terminated
    {
        Locker locker { bao::lock };
        for (auto& [id, worker] : workers) {
            if (worker.parent == &s) {
                worker.parent = nullptr;
                stop(worker);
            }
        }
        workers.erase(s.worker);
        threads.erase(s.worker);
        std::vector<int64_t> mine;
        for (auto& [id, end] : ends) {
            if (end.owner == &s)
                mine.push_back(id);
        }
        for (int64_t id : mine)
            closeEnd(id);
        s.inbox.clear();
    }
    dropEngine();
    for (int fd : s.files)
        close(fd);
    // The task that watches this descriptor sees that nobody listens any more.
    uint64_t one = 1;
    [[maybe_unused]] auto n = write(s.engineFd, &one, sizeof one);
    return code;
}

// When no task of its loop is left.
void bao_worker_gone()
{
    RunLoop::setWakeUpCallback([] { });
    if (state().engineFd >= 0)
        close(state().engineFd);
    delete std::exchange(current, nullptr);
}

}
