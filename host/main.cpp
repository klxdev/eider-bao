// `bao`: install packages, or evaluate a JavaScript module, then hand the main thread to the event loop.
#include "host.h"

#include <JavaScriptCore/BytecodeCacheError.h>
#include <JavaScriptCore/CachedBytecode.h>
#include <JavaScriptCore/Completion.h>
#include <JavaScriptCore/InitializeThreading.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/Options.h>
#include <JavaScriptCore/SourceCode.h>
#include <wtf/FileHandle.h>
#include <wtf/MainThread.h>
#include <algorithm>
#include <cerrno>
#include <csignal>
#include <cstdio>
#include <string>
#include <string_view>
#include <vector>
#include <fcntl.h>
#include <sched.h>
#include <unistd.h>

#include "baocore.h"
#include "prelude.h"

using namespace JSC;

// The prelude's bytecode, which scripts/build.sh makes with a first bao, so that starting does not
// parse the prelude. The engine compares it with the source and its own build, and parses if they differ.
extern "C" const uint8_t bao_bytecode[], bao_bytecode_end[];

class PreludeSource final : public StringSourceProvider {
public:
    static SourceCode make() { return SourceCode(adoptRef(*new PreludeSource), 1, 1); }
    RefPtr<CachedBytecode> cachedBytecode() const final
    {
        size_t size = static_cast<size_t>(bao_bytecode_end - bao_bytecode);
        if (!size)
            return nullptr;
        // Not a copy, so it must never be freed. Each engine has its own, as it fills in a table.
        if (!bytecode)
            bytecode = &CachedBytecode::create(adoptMallocSpan<uint8_t, VMMalloc>(std::span(const_cast<uint8_t*>(bao_bytecode), size)), { }).leakRef();
        return bytecode;
    }

    // When this thread's engine is gone.
    static void forget()
    {
        if (bytecode)
            std::exchange(bytecode, nullptr)->leafExecutables().clear(); // all but a few bytes of it
    }

private:
    static thread_local CachedBytecode* bytecode;
    PreludeSource()
        : StringSourceProvider(String::fromUTF8(kPrelude), SourceOrigin { }, SourceTaintedOrigin::Untainted, "bao:prelude"_s, TextPosition(), SourceProviderSourceType::Program)
    {
    }
};

thread_local CachedBytecode* PreludeSource::bytecode = nullptr;

static void initializeEngine()
{
    WTF::initializeMainThread();
    JSC::initialize([] { Options::useSharedArrayBuffer() = true; });
}

static int writeBytecode(const std::string& file)
{
    initializeEngine();
    VM& vm = VM::create(HeapType::Large).leakRef();
    JSLockHolder lock(vm);
    BytecodeCacheError error;
    auto out = FileSystem::openFile(String::fromUTF8(file.c_str()), FileSystem::FileOpenMode::ReadWrite);
    bool ok = out && generateProgramBytecode(vm, PreludeSource::make(), out, error) && !error.isValid();
    if (!ok)
        fprintf(stderr, "error: cannot make the prelude's bytecode: %s\n", error.message().utf8().data());
    return !ok;
}

bool bao::createEngine()
{
    bao::State& s = bao::state();
    s.engineStart = bao::monotonic();
    VM& vm = VM::create(HeapType::Large).leakRef();
    s.vm = &vm;
    JSLockHolder lock(vm);
    if (s.worker)
        vm.ensureTerminationException(); // which has to be there before it is needed
    if (s.coverage) {
        vm.enableControlFlowProfiler();
        vm.enableTypeProfiler();
    }
    auto* global = reinterpret_cast<JSGlobalObject*>(s.global = bao::createGlobalObject(vm));
    gcProtect(global);

    NakedPtr<Exception> exception;
    evaluate(global, PreludeSource::make(), JSValue(), exception);
    if (exception)
        bao::printError(global, exception->value());
    return !exception;
}

void bao::dropEngine()
{
    State& s = state();
    {
        VM& vm = *s.vm;
        JSLockHolder lock(vm); // and it goes when this lock does
        for (auto* function : { &s.fire, &s.dispatch, &s.event, &s.describe, &s.atExit, &s.onError, &s.onMessage })
            function->clear();
        s.entry.clear();
        s.promises.clear();
        s.rejected.clear();
        s.covered.clear();
        gcUnprotect(reinterpret_cast<JSGlobalObject*>(s.global));
        s.vm = nullptr;
        vm.derefSuppressingSaferCPPChecking();
    }
    PreludeSource::forget();
}

static constexpr auto kUsage = R"(usage: bao [options] <file.ts|file.tsx|file.js> [arguments]
       bao <command> [arguments]

Commands
  run [<script|file>]     Runs a script of package.json, a command of a package, or a file
  build <file>...         Puts a program and its modules in one file; see bao build --help
  test [<name>...]        Runs the tests in *.test.ts and similar files; see bao test --help
  install                 Installs what package.json asks for; --production: without devDependencies
  ci                      Installs exactly what bao.lock has
  add [-d] <package>...   Adds packages and installs them; -d: for development only, -E: this version only
  remove <package>...     Removes packages
  update [<package>...]   Installs the newest versions that package.json allows; --latest: the newest of all

Options
  --watch                 Starts again when a file that was loaded changes
  --env-file <file>       Reads this file of variables, not .env, .env.<NODE_ENV> and .env.local
  --no-env-file           Reads none
  -e, --eval <code>       Runs TypeScript from the command line; - reads it from standard input
  -p, --print <code>      Prints the value of an expression, or of the last statement
  --max-http-header-size <bytes>  How long the head of an HTTP/1 message may be in node:http
  --insecure-http-parser  node:http takes messages that break the rules, too
  -v, --version           Prints bao's version
  -h, --help              Prints this
)";

[[noreturn]] static void misuse(const std::string& why)
{
    fprintf(stderr, "error: %s\n\n%s", why.c_str(), kUsage);
    bao::finish(2);
}

// With one CPU, JavaScript and the tasks of the server take turns on it. By default a
// thread that is woken interrupts the one that woke it, so each request costs two switches;
// SCHED_BATCH leaves that one its turn, and work is handed over in batches. Eider's four workers
// would only wake each other: a worker that blocks still gets a replacement.
static void suitOneCPU()
{
    cpu_set_t cpus;
    if (sched_getaffinity(0, sizeof cpus, &cpus) || CPU_COUNT(&cpus) != 1)
        return;
    sched_param none { };
    if (sched_getscheduler(0) == SCHED_OTHER)
        sched_setscheduler(0, SCHED_BATCH, &none); // the threads that follow have it too
    if (getenv("EIDER_WORKERS"))
        return;
    setenv("EIDER_WORKERS", "1", 1);
    eider_start_tasks();
    unsetenv("EIDER_WORKERS"); // it is not for the programs that this one starts
}

[[noreturn]] static void runProgram(const std::string& name, std::vector<std::string> arguments)
{
    initializeEngine();
    bao::state().file = name;
    bao::state().arguments = std::move(arguments);
    if (!bao::watchEngine()) {
        perror("bao: eventfd");
        bao::finish(1);
    }
    bao::registerThread();
    if (!bao::createEngine())
        bao::finish(1);
    bao::start(name.c_str());
    suitOneCPU();
    eider_run_loop(); // ends the process
    bao::finish(1);
}

bao::Program bao::program;

// What `bao build --compile` appends (core/build.ei): the program, its length in 8 bytes, the least first, and this.
static constexpr std::string_view kCompiled { "\0bao program 1\0\0", 16 };

static bool readProgram()
{
    char path[4096];
    ssize_t n = readlink("/proc/self/exe", path, sizeof path);
    int fd = open("/proc/self/exe", O_RDONLY | O_CLOEXEC);
    if (fd < 0)
        return false;
    char end[24];
    off_t size = lseek(fd, 0, SEEK_END);
    bool ok = n > 0 && size > 24 && pread(fd, end, 24, size - 24) == 24 && std::string_view(end + 8, 16) == kCompiled;
    uint64_t length = 0;
    for (int i = 8; ok && i--;)
        length = length << 8 | static_cast<uint8_t>(end[i]);
    ok = ok && length <= static_cast<uint64_t>(size - 24);
    if (ok) {
        std::string source(length, '\0');
        for (size_t at = 0; ok && at < length;) {
            ssize_t got = pread(fd, source.data() + at, length - at, size - 24 - static_cast<off_t>(length - at));
            ok = got > 0 || (got < 0 && errno == EINTR);
            at += got > 0 ? static_cast<size_t>(got) : 0;
        }
        if (ok)
            bao::program = { std::string(path, static_cast<size_t>(n)) + ".js", std::move(source) };
        else
            fputs("error: cannot read the program in this executable\n", stderr);
    }
    close(fd);
    return ok;
}

static bool isFile(const std::string& name)
{
    return !eider_resolve_module(name.c_str(), "", 0);
}

int main(int argc, char** argv)
{
    // Writing to a pipe that nobody reads is an error, not the end. A handler, as programs that
    // are started would inherit that the signal is ignored.
    struct sigaction nothing { };
    nothing.sa_handler = [](int) { };
    nothing.sa_flags = SA_RESTART;
    sigaction(SIGPIPE, &nothing, nullptr);
    sigaction(SIGXFSZ, &nothing, nullptr); // a file that may not grow is an error of the write
    std::vector<std::string> arguments(argv + std::min(argc, 1), argv + argc);
    std::string called = argc ? argv[0] : "";
    // A program that was compiled gets all the arguments. With BAO_AS_BAO, which `fork` and Bao.build set,
    // its executable is bao, and the first argument says what to run.
    bool asBao = getenv("BAO_AS_BAO");
    unsetenv("BAO_AS_BAO");
    if (readProgram()) {
        bool own = !asBao || (!arguments.empty() && arguments[0] == bao::program.path);
        if (asBao && own)
            arguments.erase(arguments.begin());
        if (own)
            runProgram(bao::program.path, std::move(arguments));
    }
    // Packages' commands ask for Node, and may give it options that mean nothing here.
    bool node = called == "node" || called.ends_with("/node");
    if (arguments.size() == 2 && arguments[0] == "--write-bytecode")
        bao::finish(writeBytecode(arguments[1]));
    bool watch = false, eval = false;
    std::string env = node ? "-" : ""; // which `.env` files to read
    size_t at = 0;
    std::string code;
    for (; at < arguments.size() && arguments[at].starts_with('-'); at++) {
        const std::string& option = arguments[at];
        if (option == "-v" || option == "--version") {
            puts(node ? "v24.0.0" : "0.0.1");
            bao::finish(0);
        }
        if (option == "-h" || option == "--help") {
            fputs(kUsage, stdout);
            bao::finish(0);
        }
        if (option == "-e" || option == "--eval" || option == "-p" || option == "--print" || option == "-pe") {
            if (at + 1 == arguments.size())
                misuse(option + " needs code");
            code = arguments[++at];
            if (option.starts_with("-p") || option == "--print")
                code = "console.log((" + code + "\n))";
            eval = true;
            at++;
            break;
        }
        if (option == "-") {
            char buffer[65536];
            for (size_t n; (n = fread(buffer, 1, sizeof buffer, stdin)) > 0;)
                code.append(buffer, n);
            eval = true;
            at++;
            break;
        }
        if (option == "--") {
            at++;
            break;
        }
        if (option == "--watch")
            watch = true;
        else if (option == "--no-env-file")
            env = "-";
        else if (option == "--env-file" || option.starts_with("--env-file=")) {
            if (option == "--env-file" && at + 1 == arguments.size())
                misuse(option + " needs a file");
            if (env == "-")
                env.clear();
            env.append(option == "--env-file" ? arguments[++at] : option.substr(11)).push_back('\0');
        }
        else if (option == "--insecure-http-parser" || option == "--pending-deprecation" || option.starts_with("--max-http-header-size="))
            bao::nodeOptions.push_back(option);
        else if (option == "--max-http-header-size") {
            if (at + 1 == arguments.size())
                misuse(option + " needs a number of bytes");
            bao::nodeOptions.push_back(option + "=" + arguments[++at]);
        } else if (!node)
            misuse("unknown option " + option);
    }
    std::string command = eval || at == arguments.size() ? "" : arguments[at];
    std::vector<std::string> rest(arguments.begin() + static_cast<ptrdiff_t>(std::min(at + !eval, arguments.size())), arguments.end());
    // `bao run --watch main.ts` and `bao test --watch` too.
    if ((command == "run" && !rest.empty() && rest[0] == "--watch") || (command == "test" && std::find(rest.begin(), rest.end(), "--watch") != rest.end())) {
        rest.erase(std::find(rest.begin(), rest.end(), "--watch"));
        watch = true;
    }
    if (watch) {
        if (command.empty())
            misuse("--watch needs a program");
        std::vector<std::string> again { "bao" };
        if (env == "-")
            again.push_back("--no-env-file");
        else
            for (size_t from = 0, to; (to = env.find('\0', from)) != std::string::npos; from = to + 1)
                again.push_back("--env-file=" + env.substr(from, to - from));
        again.insert(again.end(), bao::nodeOptions.begin(), bao::nodeOptions.end());
        again.push_back(command);
        again.insert(again.end(), rest.begin(), rest.end());
        bao::watch(std::move(again));
    }
    bao::state().envFiles = env;
    if (eval) {
        char here[4096];
        bao::state().evalPath = std::string(getcwd(here, sizeof here) ? here : "") + "/[eval].tsx";
        bao::state().evalSource = std::move(code);
        runProgram("[eval].tsx", std::move(rest));
    }
    if (command.empty())
        misuse("which program?");
    if (node)
        runProgram(command, std::move(rest));

    static const struct { const char* name; const char* is; } kInstall[] = {
        { "install", "install" }, { "i", "install" }, { "add", "add" }, { "a", "add" }, { "ci", "ci" },
        { "remove", "remove" }, { "rm", "remove" }, { "uninstall", "remove" }, { "un", "remove" }, { "r", "remove" },
        { "update", "update" }, { "up", "update" }, { "upgrade", "update" },
    };
    for (auto& known : kInstall) {
        if (command != known.name)
            continue;
        // The command and its arguments.
        rest.insert(rest.begin(), known.is);
        for (auto& argument : rest)
            bao::state().op.first.append(argument).push_back('\0');
        eider_install(); // ends the process
    }
    if (command == "build") {
        for (auto& argument : rest)
            bao::state().op.first.append(argument).push_back('\0');
        eider_build(); // ends the process
    }
    if (command == "test") {
        bao::state().envFiles = "-"; // the processes for the files read them
        runProgram("node:bao:runner", std::move(rest));
    }
    if (command == "node:bao:testfile") { // what that starts for each file
        dup2(STDERR_FILENO, STDOUT_FILENO); // so that what tests print stays between their results
        if (!rest.empty())
            bao::state().testFile = rest[0];
        bao::state().coverage = !rest.empty() && rest.back() == "--coverage";
        runProgram(command, std::move(rest));
    }
    if (command == "run") {
        if (rest.empty()) {
            bao::listScripts();
            bao::finish(0);
        }
        command = rest[0];
        rest.erase(rest.begin());
        bao::runScript(command, rest);
    } else if (!isFile(command))
        bao::runScript(command, rest);
    if (!isFile(command) && command.find_first_of("./") == std::string::npos) {
        fprintf(stderr, "error: there is no script, command or file %s\n", command.c_str());
        bao::finish(1);
    }
    runProgram(command, std::move(rest));
}
