// Starting programs with any number of streams, the channel between a program and one it forked,
// and ports that several programs share. js/node/child_process.js and js/bao/channel.js use these
// through host/files.cpp.
#include <algorithm>
#include <cerrno>
#include <chrono>
#include <csignal>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include <fcntl.h>
#include <grp.h>
#include <netdb.h>
#include <netinet/in.h>
#include <poll.h>
#include <spawn.h>
#include <sys/syscall.h>
#include <sys/socket.h>
#include <sys/wait.h>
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

// As posix_spawn, for a program that is to run as another user or group, which that cannot do.
// Between fork and exec there are only calls that are allowed there.
static int startAs(pid_t& pid, const char* file, char** arguments, char** variables, const std::vector<int>& theirs, const std::string& directory, bool detached, const std::string& user, const std::string& group)
{
    int report[2];
    if (pipe2(report, O_CLOEXEC))
        return errno;
    // Out of the way of the numbers that the child fills.
    int out = fcntl(report[1], F_DUPFD_CLOEXEC, static_cast<int>(theirs.size()));
    close(report[1]);
    uid_t uid = static_cast<uid_t>(atoll(user.c_str()));
    gid_t gid = static_cast<gid_t>(atoll(group.c_str()));
    sigset_t all, before, none;
    sigfillset(&all);
    sigemptyset(&none);
    pthread_sigmask(SIG_SETMASK, &all, &before); // no handler of ours runs in the child
    pid = out < 0 ? -1 : fork();
    int error = errno;
    if (!pid) {
        for (int n = 1; n < NSIG; n++) {
            if (n != SIGKILL && n != SIGSTOP)
                signal(n, SIG_DFL);
        }
        bool fine = !detached || setsid() >= 0;
        for (int i = 0; fine && i < static_cast<int>(theirs.size()); i++) {
            if (theirs[i] >= 0)
                fine = dup2(theirs[i], i) >= 0;
            else if (int flags = fcntl(i, F_GETFD); i > 2 && flags >= 0)
                fcntl(i, F_SETFD, flags & ~FD_CLOEXEC);
        }
        fine = fine && (directory.empty() || !chdir(directory.c_str()));
        // Our other groups are not the other user's. Without the right to drop them it goes on, as in Node.
        int kept = errno;
        setgroups(0, nullptr);
        errno = kept;
        fine = fine && (group.empty() || !setgid(gid)) && (user.empty() || !setuid(uid));
        if (fine) {
            sigprocmask(SIG_SETMASK, &none, nullptr);
            execve(file, arguments, variables);
        }
        int why = errno;
        [[maybe_unused]] ssize_t told = write(out, &why, sizeof why);
        _exit(127);
    }
    pthread_sigmask(SIG_SETMASK, &before, nullptr);
    if (out >= 0)
        close(out);
    if (pid > 0) {
        error = 0;
        ssize_t n;
        do n = read(report[0], &error, sizeof error);
        while (n < 0 && errno == EINTR);
        if (n > 0)
            waitpid(pid, nullptr, 0);
        else
            error = 0;
    }
    close(report[0]);
    return error;
}

// `what`, each part ended by a NUL: how many streams, each one ("pipe", "duplex", "ignore",
// "inherit" or a descriptor), 1 to detach, the directory or nothing, how many variables, the
// variables, the arguments with the name that the program goes by first. After the directory come
// the user and the group, or nothing for ours, and the program. Answers the process and our end of
// each stream, -1 for none.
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
            // Room for as much as in the sockets that Node uses: some programs wait for others to read.
            if (kind == "pipe")
                fcntl(pair[0], F_SETPIPE_SZ, 262144);
            bool input = i == 0 && kind == "pipe";
            ours[i] = pair[input ? 1 : 0];
            theirs[i] = lift(pair[input ? 0 : 1]);
            close(pair[input ? 0 : 1]);
        } else if (kind == "ignore") {
            int null = open("/dev/null", O_RDWR | O_CLOEXEC);
            theirs[i] = lift(null);
            close(null);
        } else {
            theirs[i] = lift(atoi(kind.c_str()));
            // Programs expect to wait for their input and output.
            if (int flags = fcntl(theirs[i], F_GETFL); i < 3 && flags >= 0 && flags & O_NONBLOCK)
                fcntl(theirs[i], F_SETFL, flags & ~O_NONBLOCK);
        }
    }
    bool detached = !next().empty();
    std::string directory = next(), user = next(), group = next(), name = next();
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
        auto launch = [&](const char* file, char** list) {
            if (!user.empty() || !group.empty())
                return startAs(pid, file, list, variables.data(), theirs, directory, detached, user, group);
            return posix_spawn(&pid, file, &actions, &attributes, list, variables.data());
        };
        auto start = [&](std::string file) {
            error = launch(file.c_str(), arguments.data());
            if (error == ENOEXEC) { // a script without #!, as a shell does it
                std::string shell = "/bin/sh";
                std::vector<char*> script { shell.data(), file.data() };
                script.insert(script.end(), arguments.begin() + 1, arguments.end());
                error = launch(shell.c_str(), script.data());
            }
        };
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

// Runs a program to its end. `what`: a time limit in ms or 0, how much it may write or -1, the
// signal that stops it when that is too much, and what spawnProgram takes. Answers the process,
// its code, the signal that ended it and the system's error number, then for each stream how much
// came from it, or -1 for none; a NUL; and what came.
int64_t runProgram(const std::string& what, const std::string& input, std::string& answer)
{
    using Clock = std::chrono::steady_clock;
    size_t at = 0;
    auto next = [&]() -> long long {
        size_t end = std::min(what.find('\0', at), what.size());
        long long value = atoll(what.substr(at, end - at).c_str());
        at = std::min(end + 1, what.size());
        return value;
    };
    long long limit = next(), most = next();
    int stop = static_cast<int>(next());
    auto end = Clock::now() + std::chrono::milliseconds(limit);
    std::string started;
    if (int64_t failed = spawnProgram(what.substr(at), started); failed < 0)
        return failed;

    struct Stream {
        int fd;
        bool read;
        std::string got;
    };
    std::vector<Stream> streams;
    char* rest = nullptr;
    pid_t pid = static_cast<pid_t>(strtol(started.c_str(), &rest, 10));
    while (*rest) {
        int fd = static_cast<int>(strtol(rest, &rest, 10));
        if (fd >= 0)
            fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK);
        streams.push_back({ fd, fd >= 0 && !streams.empty(), { } });
    }
    auto shut = [](Stream& s) {
        if (s.fd >= 0)
            close(s.fd);
        s.fd = -1;
    };
    // glibc has pidfd_open from 2.36 on; releases are built with 2.34.
    int watch = static_cast<int>(syscall(SYS_pidfd_open, pid, 0)), status = 0, error = 0;
    bool ended = false;
    long long total = 0;
    size_t sent = 0;
    auto fail = [&](int why) {
        error = why;
        for (Stream& s : streams)
            shut(s);
        if (!ended && kill(pid, stop) && errno != ESRCH)
            kill(pid, SIGKILL);
    };
    if (input.empty())
        shut(streams[0]);
    std::vector<char> room(65536);
    while (true) {
        std::vector<pollfd> list;
        for (Stream& s : streams) {
            if (s.fd >= 0)
                list.push_back({ s.fd, static_cast<short>(s.read ? POLLIN : POLLOUT), 0 });
        }
        if (ended && list.empty())
            break;
        if (!ended && watch >= 0)
            list.push_back({ watch, POLLIN, 0 });
        long long left = limit > 0 && !error ? std::max<long long>(0, std::chrono::ceil<std::chrono::milliseconds>(end - Clock::now()).count()) : -1;
        // Without a descriptor for the process it is looked for now and then.
        long long wait = watch < 0 && !ended && (left < 0 || left > 5) ? 5 : left;
        poll(list.data(), list.size(), static_cast<int>(std::min<long long>(wait, 1000000000)));
        for (Stream& s : streams) {
            if (s.fd < 0)
                continue;
            if (!s.read) {
                ssize_t n = write(s.fd, input.data() + sent, std::min<size_t>(input.size() - sent, 65536));
                if (n > 0)
                    sent += static_cast<size_t>(n);
                // One that does not read its input is no error.
                if (sent == input.size() || (n < 0 && errno != EAGAIN && errno != EINTR))
                    shut(s);
                continue;
            }
            ssize_t n = read(s.fd, room.data(), room.size());
            if (n > 0) {
                s.got.append(room.data(), static_cast<size_t>(n));
                total += n;
                if (most >= 0 && total > most) {
                    fail(ENOBUFS);
                    break;
                }
            } else if (!n || (errno != EAGAIN && errno != EINTR))
                shut(s);
        }
        if (!ended && waitpid(pid, &status, WNOHANG) == pid)
            ended = true;
        if (!error && limit > 0 && Clock::now() >= end && !(ended && std::ranges::all_of(streams, [](const Stream& s) { return s.fd < 0; })))
            fail(ETIMEDOUT);
    }
    if (watch >= 0)
        close(watch);
    answer = std::to_string(pid) + " " + std::to_string(WIFEXITED(status) ? WEXITSTATUS(status) : 0) + " " + std::to_string(WIFSIGNALED(status) ? WTERMSIG(status) : 0) + " " + std::to_string(error);
    for (Stream& s : streams)
        answer += " " + std::to_string(s.read ? static_cast<long long>(s.got.size()) : -1);
    answer += '\0';
    for (Stream& s : streams)
        answer += s.got;
    return 0;
}

// Sends what fits at once, or with `wait` everything. How much was sent. `gift`, if it is not
// negative, is a descriptor that goes along with the first byte.
int64_t sendOn(int fd, const std::string& data, bool wait, int gift)
{
    size_t done = 0;
    while (done < data.size()) {
        iovec part { const_cast<char*>(data.data()) + done, data.size() - done };
        msghdr message { };
        message.msg_iov = &part;
        message.msg_iovlen = 1;
        alignas(cmsghdr) char control[CMSG_SPACE(sizeof(int))] = { };
        if (gift >= 0 && !done) {
            message.msg_control = control;
            message.msg_controllen = sizeof control;
            cmsghdr* head = CMSG_FIRSTHDR(&message);
            head->cmsg_level = SOL_SOCKET;
            head->cmsg_type = SCM_RIGHTS;
            head->cmsg_len = CMSG_LEN(sizeof(int));
            memcpy(CMSG_DATA(head), &gift, sizeof gift);
        }
        ssize_t n = sendmsg(fd, &message, MSG_NOSIGNAL | MSG_DONTWAIT);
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

// What there is to read, after the descriptors that came with it and a NUL: only the NUL if there is
// nothing yet, and nothing at all at the end.
int64_t receiveOn(int fd, std::string& answer)
{
    std::vector<char> room(65536);
    alignas(cmsghdr) char control[CMSG_SPACE(64 * sizeof(int))];
    iovec part { room.data(), room.size() };
    msghdr message { };
    message.msg_iov = &part;
    message.msg_iovlen = 1;
    message.msg_control = control;
    message.msg_controllen = sizeof control;
    ssize_t n;
    do n = recvmsg(fd, &message, MSG_DONTWAIT | MSG_CMSG_CLOEXEC);
    while (n < 0 && errno == EINTR);
    if (n < 0 && errno != EAGAIN)
        return errno == ECONNRESET ? 0 : -errno;
    if (!n)
        return 0;
    if (n > 0) {
        for (cmsghdr* head = CMSG_FIRSTHDR(&message); head; head = CMSG_NXTHDR(&message, head)) {
            if (head->cmsg_level != SOL_SOCKET || head->cmsg_type != SCM_RIGHTS)
                continue;
            for (size_t i = 0; i < (head->cmsg_len - CMSG_LEN(0)) / sizeof(int); i++) {
                int got;
                memcpy(&got, CMSG_DATA(head) + i * sizeof got, sizeof got);
                answer += (answer.empty() ? "" : " ") + std::to_string(got);
            }
        }
    }
    answer += '\0';
    if (n > 0)
        answer.append(room.data(), static_cast<size_t>(n));
    return 0;
}

// Listens on a socket that is there already: as sharedPort.
int64_t givenPort(int fd)
{
    int on = 0;
    socklen_t size = sizeof on;
    if (getsockopt(fd, SOL_SOCKET, SO_ACCEPTCONN, &on, &size))
        return -EINVAL;
    if (!on && listen(fd, 1024))
        return -errno;
    fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK);
    fcntl(fd, F_SETFD, FD_CLOEXEC);
    sockaddr_storage at { };
    size = sizeof at;
    if (getsockname(fd, reinterpret_cast<sockaddr*>(&at), &size))
        return -errno;
    in_port_t port = at.ss_family == AF_INET6 ? reinterpret_cast<sockaddr_in6&>(at).sin6_port : at.ss_family == AF_INET ? reinterpret_cast<sockaddr_in&>(at).sin_port : 0;
    return static_cast<int64_t>(fd) * 65536 + ntohs(port);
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
