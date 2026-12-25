// File system calls that Eider's library does not have, for core/files.ei. Eider calls them on
// any thread; the answer is kept for that thread until it asks for it.
#include <algorithm>
#include <cerrno>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <utility>
#include <vector>
#include <dirent.h>
#include <fcntl.h>
#include <linux/fs.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <sys/statfs.h>
#include <sys/sysmacros.h>
#include <sys/types.h>
#include <unistd.h>

static thread_local std::string answer;

namespace bao {
int64_t cipherCall(const std::string& head, const std::string& body, std::string& out);
int64_t spawnProgram(const std::string& what, std::string& answer);
int64_t runProgram(const std::string& what, const std::string& input, std::string& answer);
int64_t receiveOn(int fd, std::string& answer);
int64_t sendOn(int fd, const std::string& data, bool wait, int gift);
int64_t duplicate(int fd);
int64_t lookUp(const std::string& name, const std::string& what, std::string& answer);
int64_t nameAddress(const std::string& address, int port, std::string& answer);
int64_t codecStep(int64_t id);
int64_t sharedPort(const std::string& host, int port, bool listening);
}

// js/node/fs.js has the same list.
enum Call {
    Open = 20, Close, Read, Write, Stat, LStat, FStat, FTruncate, FSync, ReadLink, UTimes, Link, Chown, Access,
    Truncate, MkDir, RmDir, Unlink, FUTimes, FChmod, StatFS, FDataSync, LUTimes, MkDTemp, LChown, FChown,
    Spawn = 46, Send, Duplicate, KeepPort, // host/spawn.cpp
    ChDir = 50, CopyTree, CopyOver, SocketPair, Priority, CodecStep, ListKinds, MkSTemp,
    Run, Receive, // host/spawn.cpp
    LookUp = 60, NameAddress, // host/names.cpp
};

static int64_t result(int64_t n) { return n < 0 ? -errno : n; }

// dev mode nlink uid gid rdev blksize ino size blocks, then the seconds and nanoseconds of the last
// access, change of the content, change of anything, and of birth (where unknown, the one before).
static int64_t described(int at, const char* path, int flags)
{
    struct statx s;
    if (statx(at, path, flags | AT_NO_AUTOMOUNT, STATX_BASIC_STATS | STATX_BTIME, &s) < 0)
        return -errno;
    answer.clear();
    for (unsigned long long n : { static_cast<unsigned long long>(makedev(s.stx_dev_major, s.stx_dev_minor)), static_cast<unsigned long long>(s.stx_mode),
             static_cast<unsigned long long>(s.stx_nlink), static_cast<unsigned long long>(s.stx_uid), static_cast<unsigned long long>(s.stx_gid),
             static_cast<unsigned long long>(makedev(s.stx_rdev_major, s.stx_rdev_minor)), static_cast<unsigned long long>(s.stx_blksize),
             static_cast<unsigned long long>(s.stx_ino), static_cast<unsigned long long>(s.stx_size), static_cast<unsigned long long>(s.stx_blocks) })
        answer += std::to_string(n) + " ";
    for (const statx_timestamp& t : { s.stx_atime, s.stx_mtime, s.stx_ctime, s.stx_mask & STATX_BTIME ? s.stx_btime : s.stx_ctime })
        answer += std::to_string(static_cast<long long>(t.tv_sec)) + " " + std::to_string(t.tv_nsec) + " ";
    answer.pop_back();
    return 0;
}

// For each entry its kind, as core/files.ei numbers them, its name and a NUL; in order of the names.
static int64_t listKinds(const std::string& path)
{
    DIR* directory = opendir(path.c_str());
    if (!directory)
        return -errno;
    std::vector<std::pair<std::string, char>> all;
    errno = 0;
    while (dirent* entry = readdir(directory)) {
        std::string name = entry->d_name;
        if (name == "." || name == "..")
            continue;
        int type = entry->d_type;
        struct stat s;
        if (type == DT_UNKNOWN && !fstatat(dirfd(directory), entry->d_name, &s, AT_SYMLINK_NOFOLLOW))
            type = IFTODT(s.st_mode);
        char kind = type == DT_REG ? '1' : type == DT_DIR ? '2' : type == DT_LNK ? '4' : type == DT_FIFO ? '5' : type == DT_SOCK ? '6' : type == DT_CHR ? '7' : type == DT_BLK ? '8' : '3';
        all.emplace_back(std::move(name), kind);
        errno = 0;
    }
    int error = errno;
    closedir(directory);
    if (error)
        return -error;
    std::sort(all.begin(), all.end());
    for (auto& [name, kind] : all) {
        answer += kind;
        answer += name;
        answer += '\0';
    }
    return 0;
}

static timespec seconds(double t)
{
    double whole = std::floor(t);
    return { static_cast<time_t>(whole), static_cast<long>((t - whole) * 1e9) };
}

// Copies a file. Where the file system can, both share their blocks until one changes.
static int copyFile(const char* from, const char* to)
{
    int in = open(from, O_RDONLY | O_CLOEXEC);
    struct stat s;
    if (in < 0 || fstat(in, &s))
        return errno;
    int out = open(to, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, s.st_mode & 0777), error = out < 0 ? errno : 0;
    if (!error && ioctl(out, FICLONE, in)) {
        off_t left = s.st_size;
        while (left > 0 && !error) {
            ssize_t n = copy_file_range(in, nullptr, out, nullptr, static_cast<size_t>(left), 0);
            if (n > 0)
                left -= n;
            else if (!n)
                break;
            else if (errno != EINTR)
                error = errno;
        }
        if (error == EXDEV || error == EINVAL || error == ENOSYS || error == EOPNOTSUPP) { // from where it stopped
            error = 0;
            char buffer[65536];
            for (ssize_t n; !error && (n = read(in, buffer, sizeof buffer)) != 0;) {
                if (n < 0 || write(out, buffer, static_cast<size_t>(n)) != n)
                    error = errno ? errno : EIO;
            }
        }
    }
    close(in);
    if (out >= 0 && close(out) && !error)
        error = errno;
    return error;
}

// As copyFile, but over a file that is there, unless `exclusive`; the new one gets the mode of the
// other, whatever the umask is. A file that others may not read is at no time open to them.
static int copyOver(const char* from, const char* to, bool exclusive)
{
    int in = open(from, O_RDONLY | O_CLOEXEC);
    struct stat s, t;
    if (in < 0)
        return errno;
    int error = fstat(in, &s) ? errno : 0;
    int out = error ? -1 : open(to, O_WRONLY | O_CREAT | O_CLOEXEC | (exclusive ? O_EXCL : 0), s.st_mode & 0777);
    if (!error && out < 0)
        error = errno;
    if (!error && fstat(out, &t))
        error = errno;
    bool same = !error && s.st_dev == t.st_dev && s.st_ino == t.st_ino; // there is nothing to do
    if (!error && !same && fchmod(out, s.st_mode & 07777) && errno != EPERM)
        error = errno;
    if (!error && !same && ftruncate(out, 0))
        error = errno;
    if (!error && !same && ioctl(out, FICLONE, in)) {
        char buffer[65536];
        for (ssize_t n; !error && (n = read(in, buffer, sizeof buffer)) != 0;) {
            if (n < 0) {
                if (errno != EINTR)
                    error = errno;
                continue;
            }
            for (ssize_t done = 0; done < n && !error;) {
                ssize_t m = write(out, buffer + done, static_cast<size_t>(n - done));
                if (m >= 0)
                    done += m;
                else if (errno != EINTR)
                    error = errno;
            }
        }
    }
    close(in);
    if (out >= 0 && close(out) && !error)
        error = errno;
    return error;
}

// Copies a directory with everything in it; `project` leaves out node_modules and .git.
static int copyTree(const std::string& from, const std::string& to, bool project)
{
    if (mkdir(to.c_str(), 0755) && errno != EEXIST)
        return errno;
    DIR* directory = opendir(from.c_str());
    if (!directory)
        return errno;
    int error = 0;
    while (dirent* entry = error ? nullptr : readdir(directory)) {
        std::string name = entry->d_name;
        if (name == "." || name == ".." || (project && (name == "node_modules" || name == ".git")))
            continue;
        std::string source = from + "/" + name, target = to + "/" + name;
        struct stat s;
        if (lstat(source.c_str(), &s))
            error = errno;
        else if (S_ISDIR(s.st_mode))
            error = copyTree(source, target, false);
        else if (S_ISREG(s.st_mode))
            error = copyFile(source.c_str(), target.c_str());
    }
    closedir(directory);
    return error;
}

extern "C" {

// Does `call` on `path`, with numbers (and for Link, the new path) in `data`. 0 or more, or minus
// the system's error number.
int64_t bao_posix(int32_t call, const uint8_t* p, uint64_t pn, const uint8_t* d, uint64_t dn)
{
    answer.clear();
    std::string path(reinterpret_cast<const char*>(p), pn), data(reinterpret_cast<const char*>(d), dn);
    if (call == 200) // for core/crypto.ei: host/cipher.cpp
        return bao::cipherCall(path, data, answer);
    auto number = [&](int which) {
        const char* at = data.c_str();
        char* end = nullptr;
        double value = 0;
        for (int i = 0; i <= which; i++, at = end)
            value = strtod(at, &end);
        return value;
    };
    auto whole = [&](int which) { // what a double cannot hold
        const char* at = data.c_str();
        char* end = nullptr;
        long long value = 0;
        for (int i = 0; i <= which; i++, at = end)
            value = strtoll(at, &end, 10);
        return static_cast<int64_t>(value);
    };
    int fd = static_cast<int>(call == Write ? strtol(path.c_str(), nullptr, 10) : number(0));
    switch (call) {
    case Open:
        return result(open(path.c_str(), static_cast<int>(number(0)) | O_CLOEXEC, static_cast<mode_t>(number(1))));
    case Close:
        return result(close(fd));
    case CodecStep: // of js/node/zlib.js
        return bao::codecStep(strtoll(path.c_str(), nullptr, 10));
    case Read: {
        size_t length = static_cast<size_t>(std::min(number(1), 1073741824.0));
        int64_t at = whole(2);
        answer.resize_and_overwrite(length, [&](char* out, size_t) -> size_t {
            ssize_t n;
            do n = at < 0 ? read(fd, out, length) : pread(fd, out, length, at);
            while (n < 0 && errno == EINTR);
            length = static_cast<size_t>(n);
            return n < 0 ? 0 : static_cast<size_t>(n);
        });
        return static_cast<ssize_t>(length) < 0 ? -errno : 0;
    }
    case Write: {
        const char* where = strchr(path.c_str(), ' ');
        int64_t at = where ? strtoll(where, nullptr, 10) : -1;
        size_t done = 0;
        while (done < data.size()) {
            ssize_t n = at < 0 ? write(fd, data.data() + done, data.size() - done) : pwrite(fd, data.data() + done, data.size() - done, at + static_cast<int64_t>(done));
            if (n < 0 && errno == EINTR)
                continue;
            if (n < 0) // what has gone out before counts
                return done ? static_cast<int64_t>(done) : -errno;
            done += static_cast<size_t>(n);
        }
        return static_cast<int64_t>(done);
    }
    case Stat:
        return described(AT_FDCWD, path.c_str(), 0);
    case LStat:
        return described(AT_FDCWD, path.c_str(), AT_SYMLINK_NOFOLLOW);
    case FStat:
        return described(fd, "", AT_EMPTY_PATH);
    case FTruncate:
        return result(ftruncate(fd, whole(1)));
    case FSync:
        return result(fsync(fd));
    case FDataSync:
        return result(fdatasync(fd));
    case ReadLink: {
        char target[4096];
        ssize_t n = readlink(path.c_str(), target, sizeof target);
        if (n >= 0)
            answer.assign(target, static_cast<size_t>(n));
        return result(std::min<ssize_t>(n, 0));
    }
    case UTimes:
    case LUTimes: {
        timespec times[2] = { seconds(number(0)), seconds(number(1)) };
        return result(utimensat(AT_FDCWD, path.c_str(), times, call == LUTimes ? AT_SYMLINK_NOFOLLOW : 0));
    }
    case FUTimes: {
        timespec times[2] = { seconds(number(1)), seconds(number(2)) };
        return result(futimens(fd, times));
    }
    case Link:
        return result(link(path.c_str(), data.c_str()));
    case Chown:
        return result(chown(path.c_str(), static_cast<uid_t>(static_cast<int64_t>(number(0))), static_cast<gid_t>(static_cast<int64_t>(number(1)))));
    case LChown:
        return result(lchown(path.c_str(), static_cast<uid_t>(static_cast<int64_t>(number(0))), static_cast<gid_t>(static_cast<int64_t>(number(1)))));
    case FChown:
        return result(fchown(fd, static_cast<uid_t>(static_cast<int64_t>(number(1))), static_cast<gid_t>(static_cast<int64_t>(number(2)))));
    case Access:
        return result(access(path.c_str(), static_cast<int>(number(0))));
    case Truncate:
        return result(truncate(path.c_str(), whole(0)));
    case MkDir:
        return result(mkdir(path.c_str(), static_cast<mode_t>(number(0))));
    case RmDir:
        return result(rmdir(path.c_str()));
    case Unlink:
        return result(unlink(path.c_str()));
    case FChmod:
        return result(fchmod(fd, static_cast<mode_t>(number(1))));
    case MkDTemp:
        path += "XXXXXX";
        if (!mkdtemp(path.data()))
            return -errno;
        answer = path;
        return 0;
    case MkSTemp: { // the descriptor and the path
        path += "XXXXXX";
        int made = mkostemp(path.data(), O_CLOEXEC);
        if (made < 0)
            return -errno;
        answer = std::to_string(made) + " " + path;
        return 0;
    }
    case ListKinds:
        return listKinds(path);
    case Spawn:
        return bao::spawnProgram(path, answer);
    case Run:
        return bao::runProgram(path, data, answer);
    case Receive:
        return bao::receiveOn(fd, answer);
    case Send: { // path: the descriptor, 1 to wait until everything is sent, and one that goes along
        int to = -1, wait = 0, gift = -1;
        sscanf(path.c_str(), "%d %d %d", &to, &wait, &gift);
        return bao::sendOn(to, data, wait, gift);
    }
    case LookUp:
        return bao::lookUp(path, data, answer);
    case NameAddress: // data: the port
        return bao::nameAddress(path, static_cast<int>(number(0)), answer);
    case Duplicate:
        return bao::duplicate(fd);
    case KeepPort: // the port; it is kept until this program ends
        if (int64_t kept = bao::sharedPort("::", 0, false); kept >= 0)
            return kept % 65536;
        else
            return kept;
    case ChDir:
        return result(chdir(path.c_str()));
    case SocketPair: { // two numbers
        int pair[2];
        if (socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, pair))
            return -errno;
        answer = std::to_string(pair[0]) + " " + std::to_string(pair[1]);
        return 0;
    }
    case Priority: { // data: a process, and the new value if there is one; answers the value
        errno = 0;
        if (data.find(' ') != std::string::npos && setpriority(PRIO_PROCESS, static_cast<id_t>(static_cast<int>(number(0))), static_cast<int>(number(1))))
            return -errno;
        int value = getpriority(PRIO_PROCESS, static_cast<id_t>(static_cast<int>(number(0))));
        answer = std::to_string(value);
        return value == -1 && errno ? -errno : 0;
    }
    case CopyOver: // data: 1 if the new file must not be there yet, and its path
        return -copyOver(path.c_str(), data.c_str() + 1, data[0] == '1');
    case CopyTree: // data: 1 for a project, and the new directory
        return -copyTree(path, data.substr(1), data[0] == '1');
    case StatFS: {
        struct statfs f;
        if (statfs(path.c_str(), &f) < 0)
            return -errno;
        for (auto n : { static_cast<unsigned long>(f.f_type), static_cast<unsigned long>(f.f_bsize), static_cast<unsigned long>(f.f_frsize), static_cast<unsigned long>(f.f_blocks),
                 static_cast<unsigned long>(f.f_bfree), static_cast<unsigned long>(f.f_bavail), static_cast<unsigned long>(f.f_files), static_cast<unsigned long>(f.f_ffree) })
            answer += std::to_string(n) + " ";
        answer.pop_back();
        return 0;
    }
    }
    return -ENOSYS;
}

int64_t bao_posix_size() { return static_cast<int64_t>(answer.size()); }

void bao_posix_take(uint8_t* out, uint64_t n)
{
    memcpy(out, answer.data(), std::min<size_t>(n, answer.size()));
    answer.clear();
    if (answer.capacity() > 1048576)
        answer.shrink_to_fit();
}

}
