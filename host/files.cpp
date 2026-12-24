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
#include <fcntl.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <sys/types.h>
#include <unistd.h>

static thread_local std::string answer;

namespace bao {
int64_t cipherCall(const std::string& head, const std::string& body, std::string& out);
int64_t spawnProgram(const std::string& what, std::string& answer);
int64_t sendOn(int fd, const std::string& data, bool wait);
int64_t duplicate(int fd);
int64_t sharedPort(const std::string& host, int port, bool listening);
}

// js/node/fs.js has the same list.
enum Call {
    Open = 20, Close, Read, Write, Stat, LStat, FStat, FTruncate, FSync, ReadLink, UTimes, Link, Chown, Access,
    Truncate, MkDir, RmDir, Unlink, FUTimes, FChmod, StatFS, FDataSync, LUTimes, MkDTemp, LChown, FChown,
    Spawn = 46, Send, Duplicate, KeepPort, // host/spawn.cpp
};

static int64_t result(int64_t n) { return n < 0 ? -errno : n; }

static int64_t described(int n, const struct stat& s)
{
    if (n < 0)
        return -errno;
    char text[512];
    auto ms = [](const timespec& t) { return static_cast<double>(t.tv_sec) * 1000 + static_cast<double>(t.tv_nsec) / 1e6; };
    snprintf(text, sizeof text, "%llu %llu %u %llu %u %u %llu %lld %lld %lld %.6f %.6f %.6f", static_cast<unsigned long long>(s.st_dev),
        static_cast<unsigned long long>(s.st_ino), s.st_mode, static_cast<unsigned long long>(s.st_nlink), s.st_uid, s.st_gid,
        static_cast<unsigned long long>(s.st_rdev), static_cast<long long>(s.st_size), static_cast<long long>(s.st_blksize),
        static_cast<long long>(s.st_blocks), ms(s.st_atim), ms(s.st_mtim), ms(s.st_ctim));
    answer = text;
    return 0;
}

static timespec seconds(double t)
{
    double whole = std::floor(t);
    return { static_cast<time_t>(whole), static_cast<long>((t - whole) * 1e9) };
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
    int fd = static_cast<int>(call == Write ? strtol(path.c_str(), nullptr, 10) : number(0));
    struct stat s;
    switch (call) {
    case Open:
        return result(open(path.c_str(), static_cast<int>(number(0)) | O_CLOEXEC, static_cast<mode_t>(number(1))));
    case Close:
        return result(close(fd));
    case Read: {
        size_t length = static_cast<size_t>(std::min(number(1), 1073741824.0));
        double at = number(2);
        answer.resize_and_overwrite(length, [&](char* out, size_t) -> size_t {
            ssize_t n;
            do n = at < 0 ? read(fd, out, length) : pread(fd, out, length, static_cast<off_t>(at));
            while (n < 0 && errno == EINTR);
            length = static_cast<size_t>(n);
            return n < 0 ? 0 : static_cast<size_t>(n);
        });
        return static_cast<ssize_t>(length) < 0 ? -errno : 0;
    }
    case Write: {
        const char* where = strchr(path.c_str(), ' ');
        double at = where ? strtod(where, nullptr) : -1;
        size_t done = 0;
        while (done < data.size()) {
            ssize_t n = at < 0 ? write(fd, data.data() + done, data.size() - done) : pwrite(fd, data.data() + done, data.size() - done, static_cast<off_t>(at) + done);
            if (n < 0 && errno == EINTR)
                continue;
            if (n < 0)
                return -errno;
            done += static_cast<size_t>(n);
        }
        return static_cast<int64_t>(done);
    }
    case Stat:
        return described(stat(path.c_str(), &s), s);
    case LStat:
        return described(lstat(path.c_str(), &s), s);
    case FStat:
        return described(fstat(fd, &s), s);
    case FTruncate:
        return result(ftruncate(fd, static_cast<off_t>(number(1))));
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
        return result(chown(path.c_str(), static_cast<uid_t>(number(0)), static_cast<gid_t>(number(1))));
    case LChown:
        return result(lchown(path.c_str(), static_cast<uid_t>(number(0)), static_cast<gid_t>(number(1))));
    case FChown:
        return result(fchown(fd, static_cast<uid_t>(number(1)), static_cast<gid_t>(number(2))));
    case Access:
        return result(access(path.c_str(), static_cast<int>(number(0))));
    case Truncate:
        return result(truncate(path.c_str(), static_cast<off_t>(number(0))));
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
    case Spawn:
        return bao::spawnProgram(path, answer);
    case Send: { // path: the descriptor, and 1 to wait until everything is sent
        char* wait = nullptr;
        int to = static_cast<int>(strtol(path.c_str(), &wait, 10));
        return bao::sendOn(to, data, *wait);
    }
    case Duplicate:
        return bao::duplicate(fd);
    case KeepPort: // the port; it is kept until this program ends
        if (int64_t kept = bao::sharedPort("::", 0, false); kept >= 0)
            return kept % 65536;
        else
            return kept;
    case StatFS: {
        struct statvfs f;
        if (statvfs(path.c_str(), &f) < 0)
            return -errno;
        for (auto n : { f.f_bsize, static_cast<unsigned long>(f.f_blocks), static_cast<unsigned long>(f.f_bfree), static_cast<unsigned long>(f.f_bavail),
                 static_cast<unsigned long>(f.f_files), static_cast<unsigned long>(f.f_ffree) })
            answer += std::to_string(n) + " ";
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
