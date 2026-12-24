// Running other programs: package.json's scripts, and this one again when its files change.
#include "host.h"

#include <cerrno>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <fcntl.h>
#include <sys/prctl.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

#include "baocore.h"

namespace bao {

static std::string ownPath()
{
    char path[4096];
    ssize_t n = readlink("/proc/self/exe", path, sizeof path);
    return n > 0 ? std::string(path, static_cast<size_t>(n)) : "bao";
}

static std::string environment(const char* name)
{
    const char* value = getenv(name);
    return value ? value : "";
}

static bool onPath(const std::string& name, const std::string& path)
{
    for (size_t at = 0; at <= path.size();) {
        size_t end = std::min(path.find(':', at), path.size());
        std::string file = path.substr(at, end - at) + "/" + name;
        struct stat s;
        if (!stat(file.c_str(), &s) && S_ISREG(s.st_mode) && !access(file.c_str(), X_OK))
            return true;
        at = end + 1;
    }
    return false;
}

// Packages' commands start with `#!/usr/bin/env node`. Where there is no Node, bao stands in for
// it, under that name in a directory of the user's own.
static std::string nodeDirectory(const std::string& exe)
{
    std::string home = environment("HOME");
    if (home.empty())
        return { };
    std::string directory = home + "/.bao";
    mkdir(directory.c_str(), 0755);
    directory += "/node";
    mkdir(directory.c_str(), 0755);
    std::string link = directory + "/node", target(4096, '\0');
    ssize_t n = readlink(link.c_str(), target.data(), target.size());
    target.resize(n > 0 ? static_cast<size_t>(n) : 0);
    if (target != exe) {
        unlink(link.c_str());
        if (symlink(exe.c_str(), link.c_str()) && errno != EEXIST)
            return { };
    }
    return directory;
}

static std::string quoted(const std::string& text)
{
    std::string out = "'";
    for (char c : text)
        out += c == '\'' ? std::string("'\\''") : std::string(1, c);
    return out + "'";
}

struct Scripts {
    std::string directory, bins, package, version;
    std::vector<std::pair<std::string, std::string>> steps; // name and command
};

static bool findScripts(const std::string& name, Scripts& out)
{
    int code = eider_find_script(name.c_str());
    if (code == 1)
        return false;
    if (code) {
        fprintf(stderr, "error: %s\n", state().result.c_str());
        finish(1);
    }
    std::vector<std::string> parts;
    const std::string& all = state().result;
    for (size_t at = 0; at < all.size();) {
        size_t end = all.find('\0', at);
        parts.push_back(all.substr(at, end - at));
        at = end + 1;
    }
    out = { parts[0], parts[1], parts[2], parts[3], { } };
    for (size_t i = 4; i + 1 < parts.size(); i += 2)
        out.steps.emplace_back(parts[i], parts[i + 1]);
    return true;
}

[[noreturn]] static void execute(const std::string& file, std::vector<std::string> arguments)
{
    std::vector<char*> argv;
    for (auto& argument : arguments)
        argv.push_back(argument.data());
    argv.push_back(nullptr);
    execv(file.c_str(), argv.data());
    fprintf(stderr, "error: cannot run %s: %s\n", file.c_str(), strerror(errno));
    _exit(errno == ENOENT ? 127 : 126);
}

// The exit code of a child, as a shell gives it.
static int waitFor(pid_t child)
{
    int status = 0;
    while (waitpid(child, &status, 0) < 0 && errno == EINTR) { }
    return WIFSIGNALED(status) ? 128 + WTERMSIG(status) : WEXITSTATUS(status);
}

bool runScript(const std::string& name, const std::vector<std::string>& arguments)
{
    Scripts found;
    if (!findScripts(name, found))
        return false;
    std::string exe = ownPath(), path = environment("PATH");
    std::string search = found.bins + ":" + exe.substr(0, exe.rfind('/')) + (path.empty() ? "" : ":" + path);
    if (!onPath("node", search)) {
        if (std::string directory = nodeDirectory(exe); !directory.empty())
            search += ":" + directory;
    }
    setenv("PATH", search.c_str(), 1);
    char here[4096];
    if (getcwd(here, sizeof here))
        setenv("INIT_CWD", here, 0);
    setenv("npm_execpath", exe.c_str(), 1);
    setenv("npm_package_name", found.package.c_str(), 1);
    setenv("npm_package_version", found.version.c_str(), 1);
    setenv("npm_package_json", (found.directory + "/package.json").c_str(), 1);
    setenv("npm_config_user_agent", "bao/0.0.1", 0);

    for (size_t i = 0; i < found.steps.size(); i++) {
        auto [event, command] = found.steps[i];
        bool last = i + 1 == found.steps.size();
        std::vector<std::string> run;
        if (event.empty()) { // a package's command, where the user is
            run = { command };
            run.insert(run.end(), arguments.begin(), arguments.end());
        } else {
            if (event == name) {
                for (auto& argument : arguments)
                    command += " " + quoted(argument);
            }
            fprintf(stderr, "$ %s\n", command.c_str());
            setenv("npm_lifecycle_event", event.c_str(), 1);
            setenv("npm_lifecycle_script", command.c_str(), 1);
            if (chdir(found.directory.c_str())) {
                perror(found.directory.c_str());
                finish(1);
            }
            run = { "/bin/sh", "-c", command };
        }
        if (last) // in this process, so that signals reach it
            execute(run[0], run);
        pid_t child = fork();
        if (!child)
            execute(run[0], run);
        if (child < 0) {
            perror("bao: fork");
            finish(1);
        }
        if (int code = waitFor(child)) {
            fprintf(stderr, "error: script \"%s\" exited with code %d\n", event.c_str(), code);
            finish(code);
        }
    }
    finish(0);
}

void listScripts()
{
    Scripts found;
    if (!findScripts("", found) || found.steps.empty()) {
        fprintf(stderr, "There are no scripts in package.json.\n");
        return;
    }
    printf("Scripts of %s:\n", found.package.empty() ? "package.json" : found.package.c_str());
    for (auto& [name, command] : found.steps)
        printf("  bao run %-16s %s\n", name.c_str(), command.c_str());
}

// ---- --watch

static constexpr auto kWatchFile = "BAO_WATCH_FILE"; // where a watched program writes what it loads

void loaded(const std::string& path)
{
    static int file = [] {
        const char* name = getenv(kWatchFile);
        return name ? open(name, O_WRONLY | O_APPEND | O_CLOEXEC) : -1;
    }();
    if (file < 0)
        return;
    std::string line = path + '\n';
    [[maybe_unused]] ssize_t n = write(file, line.data(), line.size());
}

struct Seen {
    int64_t time = 0, size = -1;
    bool operator==(const Seen&) const = default;
};

static Seen look(const std::string& path)
{
    struct stat s;
    if (stat(path.c_str(), &s))
        return { };
    return { s.st_mtim.tv_sec * 1000000000 + s.st_mtim.tv_nsec, s.st_size };
}

static volatile sig_atomic_t stopping = 0;

void watch(std::vector<std::string> arguments)
{
    std::string exe = ownPath();
    char name[] = "/tmp/bao-watch-XXXXXX";
    int list = mkostemp(name, O_CLOEXEC);
    if (list < 0) {
        perror("bao: --watch");
        finish(1);
    }
    setenv(kWatchFile, name, 1);
    for (int which : { SIGINT, SIGTERM, SIGHUP })
        signal(which, [](int number) { stopping = number; });

    while (true) {
        std::map<std::string, Seen> files;
        off_t read = 0;
        std::string rest, changed;
        if (ftruncate(list, 0))
            perror("bao: --watch");
        pid_t child = fork();
        if (!child) {
            prctl(PR_SET_PDEATHSIG, SIGTERM);
            execute(exe, arguments);
        }
        bool running = child > 0;
        while (changed.empty() && !stopping) {
            usleep(100000);
            char buffer[65536];
            for (ssize_t n; (n = pread(list, buffer, sizeof buffer, read)) > 0; read += n)
                rest.append(buffer, static_cast<size_t>(n));
            for (size_t end; (end = rest.find('\n')) != std::string::npos; rest.erase(0, end + 1)) {
                std::string path = rest.substr(0, end);
                files.try_emplace(path, look(path));
            }
            for (auto& [path, before] : files) {
                if (look(path) == before)
                    continue;
                usleep(20000); // editors write in several steps
                changed = path;
                break;
            }
            int status;
            if (running && waitpid(child, &status, WNOHANG) == child) {
                running = false;
                fprintf(stderr, "(bao) the program ended; waiting for changes\n");
            }
        }
        if (running) {
            kill(child, stopping ? stopping : SIGTERM);
            for (int i = 0; running && i < 200; i++) {
                running = waitpid(child, nullptr, WNOHANG) != child;
                if (running)
                    usleep(10000);
            }
            if (running) {
                kill(child, SIGKILL);
                waitpid(child, nullptr, 0);
            }
        }
        if (stopping) {
            unlink(name);
            finish(128 + stopping);
        }
        fprintf(stderr, "(bao) %s changed\n", changed.c_str());
    }
}

} // namespace bao
