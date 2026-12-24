// Starting programs with any number of streams, the channel between a program and one it forked,
// and ports that several programs share. js/node/child_process.js and js/bao/channel.js use these
// through host/files.cpp.
#include <cerrno>
#include <csignal>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include <fcntl.h>
#include <netdb.h>
#include <netinet/in.h>
#include <poll.h>
#include <spawn.h>
#include <sys/socket.h>
#include <unistd.h>

namespace bao {

static std::vector<std::string> partsOf(const std::string& text)
{
    std::vector<std::string> parts;
    for (size_t at = 0; at < text.size();) {
        size_t end = std::min(text.find('\0', at), text.size());
        parts.push_back(text.substr(at, end - at));
        at = end + 1;
    }
    return parts;
}

// `what`, each part ended by a NUL: how many streams, each one ("pipe", "duplex", "ignore",
// "inherit" or a descriptor), 1 to detach, the directory or nothing, how many variables, the
// variables, the arguments. Answers the process and our end of each stream, -1 for none.
//
// posix_spawn gives the child its descriptors by itself, so none can leak into another program
// that starts at the same time.
int64_t spawnProgram(const std::string& what, std::string& answer)
{
    std::vector<std::string> parts = partsOf(what);
    size_t at = 0;
    auto next = [&]() -> std::string { return at < parts.size() ? parts[at++] : std::string(); };
    int count = atoi(next().c_str());
    if (count < 3 || count > 1024)
        return -EINVAL;
    std::vector<int> ours(count, -1), theirs(count, -1);
    int error = 0;
    // A descriptor for the child must not be one of the numbers that it is about to fill.
    auto lift = [&](int fd) {
        int high = fcntl(fd, F_DUPFD_CLOEXEC, count);
        if (high < 0 && !error)
            error = errno;
        return high;
    };
    for (int i = 0; i < count; i++) {
        std::string kind = next();
        int pair[2] = { -1, -1 };
        if (error || kind == "inherit")
            continue;
        if (kind == "pipe" || kind == "duplex") {
            if (kind == "duplex" ? socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, pair) : pipe2(pair, O_CLOEXEC)) {
                error = errno;
                continue;
            }
            bool input = i == 0 && kind == "pipe";
            ours[i] = pair[input ? 1 : 0];
            theirs[i] = lift(pair[input ? 0 : 1]);
            close(pair[input ? 0 : 1]);
        } else if (kind == "ignore") {
            int null = open("/dev/null", O_RDWR | O_CLOEXEC);
            theirs[i] = lift(null);
            close(null);
        } else
            theirs[i] = lift(atoi(kind.c_str()));
    }
    bool detached = !next().empty();
    std::string directory = next();
    std::vector<char*> variables, arguments;
    std::string path = "/usr/local/bin:/bin:/usr/bin";
    for (int n = atoi(next().c_str()); n > 0 && at < parts.size(); n--, at++) {
        variables.push_back(parts[at].data());
        if (parts[at].starts_with("PATH="))
            path = parts[at].substr(5);
    }
    for (; at < parts.size(); at++)
        arguments.push_back(parts[at].data());
    if (arguments.empty() && !error)
        error = EINVAL;
    variables.push_back(nullptr);
    arguments.push_back(nullptr);

    pid_t pid = -1;
    if (!error) {
        signal(SIGPIPE, SIG_IGN);
        posix_spawn_file_actions_t actions;
        posix_spawnattr_t attributes;
        posix_spawn_file_actions_init(&actions);
        posix_spawnattr_init(&attributes);
        for (int i = 0; i < count; i++) {
            // One that is inherited is kept open under its own number.
            if (theirs[i] >= 0 || (i > 2 && fcntl(i, F_GETFD) >= 0))
                posix_spawn_file_actions_adddup2(&actions, theirs[i] >= 0 ? theirs[i] : i, i);
        }
        if (!directory.empty())
            posix_spawn_file_actions_addchdir_np(&actions, directory.c_str());
        sigset_t none, all;
        sigemptyset(&none);
        sigfillset(&all);
        sched_param usual { }; // this process may have another class (suitOneCPU in host/main.cpp)
        posix_spawnattr_setschedpolicy(&attributes, SCHED_OTHER);
        posix_spawnattr_setschedparam(&attributes, &usual);
        posix_spawnattr_setsigmask(&attributes, &none);
        posix_spawnattr_setsigdefault(&attributes, &all);
        posix_spawnattr_setflags(&attributes, static_cast<short>(POSIX_SPAWN_SETSIGMASK | POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSCHEDULER | (detached ? POSIX_SPAWN_SETSID : 0)));
        auto start = [&](std::string file) {
            error = posix_spawn(&pid, file.c_str(), &actions, &attributes, arguments.data(), variables.data());
            if (error == ENOEXEC) { // a script without #!, as a shell does it
                std::string shell = "/bin/sh";
                std::vector<char*> script { shell.data(), file.data() };
                script.insert(script.end(), arguments.begin() + 1, arguments.end());
                error = posix_spawn(&pid, shell.c_str(), &actions, &attributes, script.data(), variables.data());
            }
        };
        std::string name = arguments[0];
        if (name.find('/') != std::string::npos)
            start(name);
        else {
            // The program is looked for on the PATH that it gets.
            error = ENOENT;
            bool denied = false;
            for (size_t from = 0; from <= path.size() && (error == ENOENT || error == ENOTDIR || error == EACCES);) {
                size_t end = std::min(path.find(':', from), path.size());
                std::string file = (end == from ? "." : path.substr(from, end - from)) + "/" + name;
                from = end + 1;
                if (file[0] == '/' && access(file.c_str(), F_OK))
                    continue;
                start(file);
                denied |= error == EACCES;
            }
            if (error == ENOENT && denied)
                error = EACCES;
        }
        posix_spawn_file_actions_destroy(&actions);
        posix_spawnattr_destroy(&attributes);
    }
    for (int fd : theirs) {
        if (fd >= 0)
            close(fd);
    }
    if (error) {
        for (int fd : ours) {
            if (fd >= 0)
                close(fd);
        }
        return -error;
    }
    answer = std::to_string(pid);
    for (int fd : ours)
        answer += " " + std::to_string(fd);
    return 0;
}

// Sends what fits at once, or with `wait` everything. How much was sent.
int64_t sendOn(int fd, const std::string& data, bool wait)
{
    size_t done = 0;
    while (done < data.size()) {
        ssize_t n = send(fd, data.data() + done, data.size() - done, MSG_NOSIGNAL | MSG_DONTWAIT);
        if (n >= 0)
            done += static_cast<size_t>(n);
        else if (errno == EAGAIN) {
            if (!wait)
                break;
            pollfd ready { fd, POLLOUT, 0 };
            poll(&ready, 1, 1000);
        } else if (errno != EINTR)
            return -errno;
    }
    return static_cast<int64_t>(done);
}

// Another descriptor for the same thing. Neither goes to programs that this one starts.
int64_t duplicate(int fd)
{
    if (fcntl(fd, F_SETFD, FD_CLOEXEC))
        return -errno;
    int other = fcntl(fd, F_DUPFD_CLOEXEC, 3);
    return other < 0 ? -errno : other;
}

// A socket that listens on a port that other programs of the same user may listen on too: the
// system spreads the connections. Without `listening` it only keeps the port. The socket times
// 65536 plus the port, or minus the system's error number.
int64_t sharedPort(const std::string& host, int port, bool listening)
{
    addrinfo hints { }, *found = nullptr;
    hints.ai_flags = AI_NUMERICHOST | AI_PASSIVE;
    hints.ai_socktype = SOCK_STREAM;
    if (getaddrinfo(host.c_str(), std::to_string(port).c_str(), &hints, &found))
        return -EINVAL;
    int fd = socket(found->ai_family, SOCK_STREAM | SOCK_CLOEXEC | SOCK_NONBLOCK, 0), on = 1, off = 0, error = 0;
    sockaddr_storage at { };
    socklen_t size = sizeof at;
    if (fd < 0)
        error = errno;
    else {
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &on, sizeof on);
        setsockopt(fd, SOL_SOCKET, SO_REUSEPORT, &on, sizeof on);
        if (found->ai_family == AF_INET6)
            setsockopt(fd, IPPROTO_IPV6, IPV6_V6ONLY, &off, sizeof off);
        if (bind(fd, found->ai_addr, found->ai_addrlen) || (listening && listen(fd, 1024)) || getsockname(fd, reinterpret_cast<sockaddr*>(&at), &size))
            error = errno;
    }
    freeaddrinfo(found);
    if (error) {
        if (fd >= 0)
            close(fd);
        return -error;
    }
    in_port_t real = at.ss_family == AF_INET6 ? reinterpret_cast<sockaddr_in6&>(at).sin6_port : reinterpret_cast<sockaddr_in&>(at).sin_port;
    return static_cast<int64_t>(fd) * 65536 + ntohs(real);
}

}
