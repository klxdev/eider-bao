// Serving HTTP on one CPU without other threads. eider-http gives each connection a task on a thread of
// its own, and hands each request over to the thread with JavaScript and the answer back. With several
// CPUs that is what makes it fast; with one it only costs. There the event loop reads the requests, runs
// the handler and sends the answer itself, one after the other.
//
// Only what is plain is done here: a request that has come whole, has nothing in its head that says how the
// connection goes on, and gets an answer that is whole too. All else goes to the connection's task
// with the bytes that were read (`Over`), for good. So this has no rules of its own: what it
// takes, eider-http reads in the same way, and what is not valid, that refuses.
//
// Everything here belongs to one event loop and runs on its thread, except bao_direct_wake.
#include "host.h"

#include <algorithm>
#include <array>
#include <cstring>
#include <ctime>
#include <memory>
#include <string_view>
#include <sys/epoll.h>
#include <sys/eventfd.h>
#include <sys/socket.h>
#include <unistd.h>

extern "C" {
void bao_request(int64_t, int64_t, const uint8_t*, uint64_t, const uint8_t*, uint64_t, const uint8_t*, uint64_t, const uint8_t*, uint64_t);
void bao_event(int64_t, int32_t, const uint8_t*, uint64_t);
}

namespace bao {

bool oneCPU = false;

namespace {

constexpr int kLeft = 8; // LEFT in core/sockets.ei
constexpr int64_t kSecond = 1000000000, kLook = 100000000; // LOOK in core/loop.ei
// eider-http's limits.
constexpr size_t kMostLine = 8192, kMostHeaders = 100, kMostHead = 65536;

struct Server {
    int64_t idle; // nanoseconds
    uint64_t mostBody;
    bool stopping = false;
};

struct Connection {
    int fd;
    int64_t slot, server;
    std::string peer;
    std::string in; // read and not answered; a request stays until its answer has gone out
    size_t from = 0;
    size_t size = 0; // of the request that is being answered
    int64_t id = 0; // its number, or 0
    int64_t since = 0; // when it began to wait, for a request or an answer
    bool readable = true; // there may be more to read
    bool ended = false; // the other side sends no more
    bool queued = false;
};

// A connection that its task goes on with.
struct Over {
    enum Kind : int32_t { GoOn = 0, Close = 1, Linger = 2 };
    int64_t slot = 0;
    Kind kind = Close;
    std::string send, input;
    int64_t tag = 0; // the request at the beginning of `input` that has its answer already
};

struct Request {
    std::string_view method, target, body;
    size_t size;
};
enum class Found { Nothing, Whole, Other };

struct Direct {
    int epoll = -1, wake = -1;
    std::unordered_map<int64_t, Server> servers;
    std::unordered_map<int64_t, std::unique_ptr<Connection>> connections; // by slot
    std::unordered_map<int64_t, Connection*> asked; // by the request's number
    std::deque<int64_t> ready;
    std::deque<Over> over;
    std::vector<int64_t> leaving; // requests whose client may have left
    Over taken;
    int64_t last = int64_t(1) << 40; // far from the numbers that core/loop.ei gives
    int64_t sweepAt = INT64_MAX;
    time_t dateAt = -1;
    std::string date, head, out;

    ~Direct()
    {
        close(epoll);
        close(wake);
    }
};
thread_local std::unique_ptr<Direct> direct;

int64_t now()
{
    timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec * kSecond + t.tv_nsec;
}

constexpr auto kToken = [] {
    std::array<bool, 256> is {};
    for (int c = '0'; c <= '9'; c++) is[c] = true;
    for (int c = 'a'; c <= 'z'; c++) is[c] = is[c - 32] = true;
    for (char c : { '!', '#', '$', '%', '&', '\'', '*', '+', '-', '.', '^', '_', '`', '|', '~' }) is[static_cast<uint8_t>(c)] = true;
    return is;
}();
bool isToken(std::string_view s)
{
    for (uint8_t c : s)
        if (!kToken[c])
            return false;
    return !s.empty();
}
bool isValue(std::string_view s)
{
    for (uint8_t c : s)
        if ((c < 32 && c != '\t') || c == 127)
            return false;
    return true;
}
bool same(std::string_view a, std::string_view lower)
{
    return a.size() == lower.size() && std::equal(a.begin(), a.end(), lower.begin(), [](char x, char y) { return (x >= 'A' && x <= 'Z' ? x + 32 : x) == y; });
}

// Looks for a request at the beginning of `in`. `head` becomes what js/http.js wants: the headers, Host
// first, and who sent them.
Found find(std::string_view in, const Connection& c, uint64_t mostBody, std::string& head, Request& found)
{
    if (in.empty())
        return Found::Nothing;
    size_t line = in.find("\r\n");
    if (line == in.npos || line > kMostLine - 1)
        return Found::Other;
    std::string_view first = in.substr(0, line);
    size_t space = first.find(' ');
    if (space == first.npos || !first.ends_with(" HTTP/1.1"))
        return Found::Other;
    found.method = first.substr(0, space);
    // An answer to HEAD has rules of its own.
    if (!isToken(found.method) || found.method == "HEAD" || found.method == "CONNECT" || first.size() < space + 1 + 9)
        return Found::Other;
    found.target = first.substr(space + 1, first.size() - space - 1 - 9);
    if (!found.target.starts_with('/'))
        return Found::Other;
    for (uint8_t t : found.target)
        if (t <= 32 || t >= 127 || t == '#')
            return Found::Other;

    head.clear();
    size_t at = line + 2, headers = 0, length = 0;
    bool host = false, sized = false;
    for (;;) {
        size_t end = in.find("\r\n", at);
        if (end == in.npos || end - at > kMostLine - 1 || end + 2 > kMostHead)
            return Found::Other;
        if (end == at) {
            at += 2;
            break;
        }
        std::string_view field = in.substr(at, end - at);
        at = end + 2;
        size_t colon = field.find(':');
        if (++headers > kMostHeaders || colon == field.npos)
            return Found::Other;
        std::string_view name = field.substr(0, colon), value = field.substr(colon + 1);
        while (!value.empty() && (value.front() == ' ' || value.front() == '\t')) value.remove_prefix(1);
        while (!value.empty() && (value.back() == ' ' || value.back() == '\t')) value.remove_suffix(1);
        if (!isToken(name) || !isValue(value))
            return Found::Other;
        if (same(name, "host")) {
            if (host)
                return Found::Other;
            host = true;
            std::string text("host\0", 5);
            text.append(value).push_back('\0');
            head.insert(0, text);
            continue;
        }
        if (same(name, "content-length")) {
            if (sized || value.empty() || value.size() > 15)
                return Found::Other;
            sized = true;
            for (char d : value) {
                if (d < '0' || d > '9')
                    return Found::Other;
                length = length * 10 + (d - '0');
            }
        } else if (same(name, "connection") ? !same(value, "keep-alive") : same(name, "transfer-encoding") || same(name, "expect") || same(name, "upgrade"))
            return Found::Other;
        for (char n : name)
            head.push_back(n >= 'A' && n <= 'Z' ? n + 32 : n);
        head.push_back('\0');
        head.append(value).push_back('\0');
    }
    if (!host || length > mostBody || in.size() - at < length)
        return Found::Other;
    head.append(c.peer);
    found.body = in.substr(at, length);
    found.size = at + length;
    return Found::Whole;
}

void queue(Direct& d, Connection& c)
{
    if (!c.queued) {
        c.queued = true;
        d.ready.push_back(c.slot);
    }
}

// Gives the connection to its task; it is not here any more after this.
void release(Direct& d, Connection& c, Over::Kind kind, std::string&& send = { }, std::string&& input = { }, int64_t tag = 0)
{
    epoll_ctl(d.epoll, EPOLL_CTL_DEL, c.fd, nullptr);
    if (c.id)
        d.asked.erase(c.id);
    d.over.push_back({ c.slot, kind, std::move(send), std::move(input), tag });
    d.connections.erase(c.slot);
}

// Reads the next request of a connection that waits for one, and has it answered.
void serve(Direct& d, Connection& c)
{
    const Server& server = d.servers[c.server];
    for (;;) {
        Request request;
        switch (find(std::string_view(c.in).substr(c.from), c, server.mostBody, d.head, request)) {
        case Found::Whole:
            c.id = ++d.last;
            c.size = request.size;
            c.since = now();
            d.asked.emplace(c.id, &c);
            if (c.ended)
                d.leaving.push_back(c.id);
            {
                auto bytes = [](std::string_view s) { return reinterpret_cast<const uint8_t*>(s.data()); };
                // It may be answered, and `c` be gone, when this returns.
                bao_request(c.id, c.server, bytes(request.method), request.method.size(), bytes(request.target), request.target.size(),
                    bytes(d.head), d.head.size(), bytes(request.body), request.body.size());
            }
            return;
        case Found::Other:
            // What has not come whole may still come, but its task can wait for that.
            return release(d, c, Over::GoOn, { }, c.in.substr(c.from));
        case Found::Nothing:
            break;
        }
        c.in.clear();
        c.from = 0;
        if (!c.readable) {
            if (server.stopping)
                return release(d, c, Over::Close);
            c.since = now();
            return;
        }
        static thread_local char piece[65536];
        ssize_t n = recv(c.fd, piece, sizeof piece, MSG_DONTWAIT);
        if (n > 0) {
            c.in.assign(piece, n);
            // Less than there was room for is all there was; what comes later is told of again.
            c.readable = c.ended || n == sizeof piece;
        } else if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK))
            c.readable = false;
        else if (n == 0 || errno != EINTR)
            return release(d, c, Over::Close);
    }
}

// Takes what has happened to the connections, after `wait` milliseconds at most; -1 is for ever.
void look(Direct& d, int wait)
{
    epoll_event events[64];
    int n = epoll_wait(d.epoll, events, 64, wait);
    for (int i = 0; i < n; i++) {
        int64_t slot = events[i].data.u64;
        if (!slot) {
            uint64_t count;
            [[maybe_unused]] auto got = read(d.wake, &count, sizeof count);
            continue;
        }
        auto found = d.connections.find(slot);
        if (found == d.connections.end())
            continue;
        Connection& c = *found->second;
        c.readable = true;
        if (events[i].events & (EPOLLRDHUP | EPOLLHUP | EPOLLERR)) {
            if (!c.ended && c.id)
                d.leaving.push_back(c.id);
            c.ended = true;
        }
        if (!c.id)
            queue(d, c);
    }
}

const std::string& dateNow(Direct& d)
{
    time_t t = time(nullptr);
    if (t != d.dateAt) {
        static constexpr const char *kDays[] = { "Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat" },
            *kMonths[] = { "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec" };
        tm parts;
        gmtime_r(&t, &parts);
        char text[64];
        snprintf(text, sizeof text, "%s, %02d %s %d %02d:%02d:%02d GMT", kDays[parts.tm_wday], parts.tm_mday, kMonths[parts.tm_mon], parts.tm_year + 1900, parts.tm_hour, parts.tm_min, parts.tm_sec);
        d.date = text;
        d.dateAt = t;
    }
    return d.date;
}

const char* reasonOf(int status)
{
    switch (status) {
    case 200: return "OK";
    case 201: return "Created";
    case 202: return "Accepted";
    case 204: return "No Content";
    case 206: return "Partial Content";
    case 301: return "Moved Permanently";
    case 302: return "Found";
    case 303: return "See Other";
    case 304: return "Not Modified";
    case 307: return "Temporary Redirect";
    case 308: return "Permanent Redirect";
    case 400: return "Bad Request";
    case 401: return "Unauthorized";
    case 403: return "Forbidden";
    case 404: return "Not Found";
    case 405: return "Method Not Allowed";
    case 406: return "Not Acceptable";
    case 409: return "Conflict";
    case 410: return "Gone";
    case 412: return "Precondition Failed";
    case 415: return "Unsupported Media Type";
    case 422: return "Unprocessable Content";
    case 429: return "Too Many Requests";
    case 500: return "Internal Server Error";
    case 501: return "Not Implemented";
    case 502: return "Bad Gateway";
    case 503: return "Service Unavailable";
    case 504: return "Gateway Timeout";
    }
    return nullptr; // eider-http knows the others
}

// Writes the answer as eider-http does; false if that has to.
bool write(Direct& d, int status, std::string_view headers, std::string_view body, bool last)
{
    const char* reason = reasonOf(status);
    if (!reason)
        return false;
    std::string& out = d.out;
    out.assign("HTTP/1.1 ").append(std::to_string(status)).append(" ").append(reason).append("\r\n");
    bool dated = false;
    while (!headers.empty()) {
        size_t middle = headers.find('\0'), end = middle == headers.npos ? middle : headers.find('\0', middle + 1);
        if (end == headers.npos)
            return false;
        std::string_view name = headers.substr(0, middle), value = headers.substr(middle + 1, end - middle - 1);
        headers.remove_prefix(end + 1);
        if (!isToken(name) || !isValue(value))
            return false;
        if (same(name, "content-length") || same(name, "transfer-encoding") || same(name, "connection"))
            continue;
        dated |= same(name, "date");
        out.append(name).append(": ").append(value).append("\r\n");
    }
    if (!dated)
        out.append("Date: ").append(dateNow(d)).append("\r\n");
    if (status != 204)
        out.append("Content-Length: ").append(std::to_string(body.size())).append("\r\n");
    if (last)
        out.append("Connection: close\r\n");
    out.append("\r\n");
    if (status != 204 && status != 304)
        out.append(body);
    return true;
}

} // namespace

bool respondDirectly(int64_t id, int32_t how, std::string_view headers, std::string_view body)
{
    if (!direct)
        return false;
    Direct& d = *direct;
    auto found = d.asked.find(id);
    if (found == d.asked.end())
        return false;
    Connection& c = *found->second;
    bool last = d.servers[c.server].stopping;
    if (how >= 1000 || !write(d, how, headers, body, last))
        return false; // core/loop.ei gives it to the task (bao_direct_pass)
    size_t sent = 0;
    while (sent < d.out.size()) {
        ssize_t n = send(c.fd, d.out.data() + sent, d.out.size() - sent, MSG_DONTWAIT | MSG_NOSIGNAL);
        if (n > 0)
            sent += n;
        else if (n < 0 && errno == EINTR)
            continue;
        else if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) {
            // The client reads slowly, for which its task can wait.
            release(d, c, last ? Over::Linger : Over::GoOn, d.out.substr(sent), c.in.substr(c.from + c.size));
            return true;
        } else {
            release(d, c, Over::Close);
            return true;
        }
    }
    if (d.out.capacity() > 1 << 20)
        std::string().swap(d.out);
    if (last) {
        release(d, c, Over::Linger);
        return true;
    }
    d.asked.erase(found);
    c.id = 0;
    c.from += c.size;
    if (c.from == c.in.size()) {
        c.from = 0;
        c.in.capacity() > 65536 ? std::string().swap(c.in) : c.in.clear();
    }
    c.since = now();
    if (c.readable || !c.in.empty())
        queue(d, c);
    return true;
}

} // namespace bao

using namespace bao;

extern "C" {

// Whether this event loop serves by itself: what wakes it from bao_direct_wait, or -1.
int32_t bao_direct_open()
{
    if (!oneCPU)
        return -1;
    auto d = std::make_unique<Direct>();
    d->epoll = epoll_create1(EPOLL_CLOEXEC);
    d->wake = eventfd(0, EFD_CLOEXEC | EFD_NONBLOCK);
    epoll_event event { .events = EPOLLIN, .data = { .u64 = 0 } };
    if (d->epoll < 0 || d->wake < 0 || epoll_ctl(d->epoll, EPOLL_CTL_ADD, d->wake, &event))
        return -1;
    direct = std::move(d);
    return direct->wake;
}

void bao_direct_close() { direct = nullptr; }

// From any thread.
void bao_direct_wake(int32_t wake)
{
    uint64_t one = 1;
    [[maybe_unused]] auto n = ::write(wake, &one, sizeof one);
}

void bao_direct_server(int64_t id, int64_t idleSeconds, int64_t mostBody)
{
    direct->servers.insert_or_assign(id, Server { std::min<int64_t>(idleSeconds, 1000000000) * kSecond, static_cast<uint64_t>(mostBody) });
}

// Takes a connection, which has to be known by a `slot` that no other had.
void bao_direct_add(int64_t slot, int64_t server, int32_t fd, const uint8_t* peer, uint64_t n)
{
    Direct& d = *direct;
    auto& c = *d.connections.emplace(slot, std::make_unique<Connection>()).first->second;
    c.fd = fd;
    c.slot = slot;
    c.server = server;
    c.peer.assign(reinterpret_cast<const char*>(peer), n);
    c.since = now();
    epoll_event event { .events = EPOLLIN | EPOLLRDHUP | EPOLLET, .data = { .u64 = static_cast<uint64_t>(slot) } };
    if (epoll_ctl(d.epoll, EPOLL_CTL_ADD, fd, &event))
        return release(d, c, Over::GoOn);
    d.sweepAt = std::min(d.sweepAt, c.since + kSecond);
    if (d.servers[server].stopping)
        queue(d, c);
}

// The server takes no more requests than have come already.
void bao_direct_stop(int64_t server)
{
    Direct& d = *direct;
    auto found = d.servers.find(server);
    if (found == d.servers.end())
        return;
    found->second.stopping = true;
    for (auto& [slot, c] : d.connections) {
        if (c->server != server || c->id)
            continue;
        c->readable = true;
        queue(d, *c);
    }
}

// Answers a request, if one waits: then true, and it is to be called again.
bool bao_direct_step()
{
    Direct& d = *direct;
    if (d.ready.empty())
        look(d, 0);
    if (d.ready.empty())
        return false;
    auto found = d.connections.find(d.ready.front());
    d.ready.pop_front();
    if (found != d.connections.end()) {
        found->second->queued = false;
        if (!found->second->id)
            serve(d, *found->second);
    }
    return true;
}

// Ends what has waited too long, and says when to come again.
int64_t bao_direct_due(int64_t at)
{
    Direct& d = *direct;
    int64_t next = INT64_MAX;
    if (!d.leaving.empty()) {
        for (int64_t id : std::exchange(d.leaving, { })) {
            auto found = d.asked.find(id);
            if (found == d.asked.end())
                continue;
            // A client may close its half when it has asked, and still wait for the answer; not for long, though.
            if (int64_t until = found->second->since + kLook; until > at) {
                d.leaving.push_back(id);
                next = std::min(next, until);
                continue;
            }
            release(d, *found->second, Over::Close);
            bao_event(id, kLeft, reinterpret_cast<const uint8_t*>(""), 0);
        }
    }
    if (at >= d.sweepAt) {
        std::vector<Connection*> idle;
        d.sweepAt = d.connections.empty() ? INT64_MAX : at + kSecond;
        for (auto& [slot, c] : d.connections)
            if (!c->id && !c->queued && at - c->since >= d.servers[c->server].idle)
                idle.push_back(c.get());
        for (auto* c : idle)
            release(d, *c, Over::Close);
    }
    return std::min(next, d.sweepAt);
}

// Waits for the connections, for bao_direct_wake and until `until`.
void bao_direct_wait(int64_t until)
{
    Direct& d = *direct;
    if (!d.ready.empty() || !d.over.empty())
        return;
    if (!d.leaving.empty()) // one may have been noticed after bao_direct_due
        until = std::min(until, now() + kLook);
    int64_t left = until == INT64_MAX ? -1 : std::max<int64_t>(0, until - now());
    look(d, left < 0 ? -1 : static_cast<int>(std::min<int64_t>((left + 999999) / 1000000, 3600000)));
}

// The answer to this request is not a plain one: its task gives it, after reading the request again.
bool bao_direct_pass(int64_t id)
{
    if (!direct)
        return false;
    auto found = direct->asked.find(id);
    if (found == direct->asked.end())
        return false;
    Connection& c = *found->second;
    release(*direct, c, Over::GoOn, { }, c.in.substr(c.from), id);
    return true;
}

// The next connection that goes to its task: its slot, or 0. The others are about that one.
int64_t bao_direct_over()
{
    Direct& d = *direct;
    if (d.over.empty())
        return 0;
    d.taken = std::move(d.over.front());
    d.over.pop_front();
    return d.taken.slot;
}
int32_t bao_direct_kind() { return direct->taken.kind; }
int64_t bao_direct_tag() { return direct->taken.tag; }
int64_t bao_direct_len(int32_t which) { return (which ? direct->taken.input : direct->taken.send).size(); }
void bao_direct_text(int32_t which, uint8_t* out, uint64_t n)
{
    const std::string& s = which ? direct->taken.input : direct->taken.send;
    memcpy(out, s.data(), std::min<size_t>(n, s.size()));
}

}
