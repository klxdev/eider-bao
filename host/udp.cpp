// UDP sockets for node:dgram, and the machine's network interfaces. The calls never wait: the event
// loop says when a socket has something to read (Op::Read with a text).
#include "host.h"

#include <arpa/inet.h>
#include <cerrno>
#include <climits>
#include <cstdlib>
#include <cstring>
#include <ifaddrs.h>
#include <net/if.h>
#include <netinet/in.h>
#include <netpacket/packet.h>
#include <string>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

namespace bao {

// js/node/dgram.js has the same list.
enum UdpCall { Open = 1, Bind, Connect, Disconnect, SendTo, Receive, NameOf, Option, Membership, SourceMembership, MulticastInterface, Shutdown, CloseIt, Adopt, Interfaces, ErrorName };
enum BindFlag { ReuseAddress = 1, OnlyIPv6 = 2, ReusePort = 4 };
enum UdpOption { Broadcast = 1, TTL, MulticastTTL, MulticastLoop, ReceiveBuffer, SendBuffer };

static int64_t result(int64_t n) { return n < 0 ? -errno : n; }

static int familyOf(int fd)
{
    int family = 0;
    socklen_t size = sizeof family;
    return getsockopt(fd, SOL_SOCKET, SO_DOMAIN, &family, &size) ? 0 : family;
}

// Only numeric addresses. IPv6 ones may have a scope (`fe80::1%eth0`), of which an unknown one is none.
static bool parse(int family, const std::string& address, int port, sockaddr_storage& out, socklen_t& size)
{
    if (family == AF_INET6) {
        auto& six = reinterpret_cast<sockaddr_in6&>(out);
        size = sizeof six;
        six.sin6_family = AF_INET6;
        six.sin6_port = htons(static_cast<uint16_t>(port));
        size_t end = address.find('%');
        if (end != std::string::npos)
            six.sin6_scope_id = if_nametoindex(address.c_str() + end + 1) ?: static_cast<uint32_t>(strtoul(address.c_str() + end + 1, nullptr, 10));
        return inet_pton(AF_INET6, address.substr(0, end).c_str(), &six.sin6_addr) == 1;
    }
    auto& four = reinterpret_cast<sockaddr_in&>(out);
    size = sizeof four;
    four.sin_family = AF_INET;
    four.sin_port = htons(static_cast<uint16_t>(port));
    return inet_pton(AF_INET, address.c_str(), &four.sin_addr) == 1;
}

// "address port", as Node shows them: the scope of a link-local address by name.
static std::string shown(const sockaddr_storage& at)
{
    char text[INET6_ADDRSTRLEN + 1 + IF_NAMESIZE] = "";
    if (at.ss_family == AF_INET6) {
        auto& six = reinterpret_cast<const sockaddr_in6&>(at);
        inet_ntop(AF_INET6, &six.sin6_addr, text, sizeof text);
        char name[IF_NAMESIZE];
        std::string all = text;
        if (six.sin6_scope_id && IN6_IS_ADDR_LINKLOCAL(&six.sin6_addr) && if_indextoname(six.sin6_scope_id, name))
            all += std::string("%") + name;
        return all + " " + std::to_string(ntohs(six.sin6_port));
    }
    if (at.ss_family == AF_UNIX)
        return std::string("unix:") + reinterpret_cast<const sockaddr_un&>(at).sun_path;
    auto& four = reinterpret_cast<const sockaddr_in&>(at);
    inet_ntop(AF_INET, &four.sin_addr, text, sizeof text);
    return std::string(text) + " " + std::to_string(ntohs(four.sin_port));
}

static int64_t setOption(int fd, int which, int64_t value)
{
    bool six = familyOf(fd) == AF_INET6;
    if ((which == TTL && (value < 1 || value > 255)) || (which == MulticastTTL && (value < 0 || value > 255)) || value > INT_MAX || value < INT_MIN)
        return -EINVAL;
    int n = static_cast<int>(value), level = six ? IPPROTO_IPV6 : IPPROTO_IP;
    auto set = [&](int at, int name) { return result(setsockopt(fd, at, name, &n, sizeof n)); };
    switch (which) {
    case Broadcast:
        return set(SOL_SOCKET, SO_BROADCAST);
    case TTL:
        return set(level, six ? IPV6_UNICAST_HOPS : IP_TTL);
    case MulticastTTL:
        return set(level, six ? IPV6_MULTICAST_HOPS : IP_MULTICAST_TTL);
    case MulticastLoop:
        return set(level, six ? IPV6_MULTICAST_LOOP : IP_MULTICAST_LOOP);
    }
    // A size of 0 asks for the one there is.
    int name = which == ReceiveBuffer ? SO_RCVBUF : SO_SNDBUF;
    if (n)
        return set(SOL_SOCKET, name);
    socklen_t size = sizeof n;
    return getsockopt(fd, SOL_SOCKET, name, &n, &size) ? -errno : n;
}

// The number of the interface that has this address, or that an IPv6 scope names; 0 for any.
static bool interfaceIndex(int family, const std::string& address, unsigned& index)
{
    index = 0;
    if (address.empty())
        return true;
    sockaddr_storage at { };
    socklen_t size;
    if (!parse(family, address, 0, at, size))
        return false;
    if (family == AF_INET6) {
        index = reinterpret_cast<sockaddr_in6&>(at).sin6_scope_id;
        return true;
    }
    in_addr wanted = reinterpret_cast<sockaddr_in&>(at).sin_addr;
    ifaddrs* all = nullptr;
    if (wanted.s_addr == INADDR_ANY || getifaddrs(&all))
        return true;
    for (ifaddrs* i = all; i; i = i->ifa_next) {
        if (i->ifa_addr && i->ifa_addr->sa_family == AF_INET && reinterpret_cast<sockaddr_in*>(i->ifa_addr)->sin_addr.s_addr == wanted.s_addr)
            index = if_nametoindex(i->ifa_name);
    }
    freeifaddrs(all);
    return index != 0;
}

static int64_t membership(int fd, const std::string& group, const std::string& source, const std::string& interface, bool join)
{
    int family = familyOf(fd);
    sockaddr_storage at { }, from { };
    socklen_t size;
    unsigned index;
    if (!parse(family, group, 0, at, size) || (!source.empty() && !parse(family, source, 0, from, size)))
        return -EINVAL;
    if (!interfaceIndex(family, interface, index))
        return family == AF_INET6 ? -EINVAL : -ENODEV;
    int level = family == AF_INET6 ? IPPROTO_IPV6 : IPPROTO_IP;
    if (source.empty()) {
        group_req request { };
        request.gr_interface = index;
        memcpy(&request.gr_group, &at, sizeof at);
        return result(setsockopt(fd, level, join ? MCAST_JOIN_GROUP : MCAST_LEAVE_GROUP, &request, sizeof request));
    }
    group_source_req request { };
    request.gsr_interface = index;
    memcpy(&request.gsr_group, &at, sizeof at);
    memcpy(&request.gsr_source, &from, sizeof from);
    return result(setsockopt(fd, level, join ? MCAST_JOIN_SOURCE_GROUP : MCAST_LEAVE_SOURCE_GROUP, &request, sizeof request));
}

// One line for each address: name, address, netmask, MAC, 1 for one that only this machine has, scope.
static int64_t interfaces(std::string& answer)
{
    ifaddrs* all = nullptr;
    if (getifaddrs(&all))
        return -errno;
    auto text = [](const sockaddr* a) {
        char out[INET6_ADDRSTRLEN] = "";
        if (a && a->sa_family == AF_INET6)
            inet_ntop(AF_INET6, &reinterpret_cast<const sockaddr_in6*>(a)->sin6_addr, out, sizeof out);
        else if (a)
            inet_ntop(AF_INET, &reinterpret_cast<const sockaddr_in*>(a)->sin_addr, out, sizeof out);
        return std::string(out);
    };
    for (ifaddrs* i = all; i; i = i->ifa_next) {
        if (!i->ifa_addr || !(i->ifa_flags & IFF_UP) || !(i->ifa_flags & IFF_RUNNING) || (i->ifa_addr->sa_family != AF_INET && i->ifa_addr->sa_family != AF_INET6))
            continue;
        char mac[18] = "00:00:00:00:00:00";
        for (ifaddrs* k = all; k; k = k->ifa_next) {
            if (!k->ifa_addr || k->ifa_addr->sa_family != AF_PACKET || strcmp(k->ifa_name, i->ifa_name))
                continue;
            auto& link = reinterpret_cast<const sockaddr_ll&>(*k->ifa_addr);
            if (link.sll_halen == 6)
                snprintf(mac, sizeof mac, "%02x:%02x:%02x:%02x:%02x:%02x", link.sll_addr[0], link.sll_addr[1], link.sll_addr[2], link.sll_addr[3], link.sll_addr[4], link.sll_addr[5]);
        }
        unsigned scope = i->ifa_addr->sa_family == AF_INET6 ? reinterpret_cast<const sockaddr_in6*>(i->ifa_addr)->sin6_scope_id : 0;
        answer += std::string(i->ifa_name) + " " + text(i->ifa_addr) + " " + text(i->ifa_netmask) + " " + mac + " " + (i->ifa_flags & IFF_LOOPBACK ? "1 " : "0 ") + std::to_string(scope) + "\n";
    }
    freeifaddrs(all);
    return 0;
}

int64_t udpCall(int call, int fd, const std::string& first, const std::string& second, int64_t a, int64_t b, std::string& answer)
{
    sockaddr_storage at { };
    socklen_t size = sizeof at;
    int on = 1;
    switch (call) {
    case Open:
        return result(socket(a == 6 ? AF_INET6 : AF_INET, SOCK_DGRAM | SOCK_CLOEXEC | SOCK_NONBLOCK, 0));
    case Bind:
        if (!parse(familyOf(fd), first, static_cast<int>(a), at, size))
            return -EINVAL;
        if (b & ReuseAddress)
            setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &on, sizeof on);
        if (b & ReusePort && setsockopt(fd, SOL_SOCKET, SO_REUSEPORT, &on, sizeof on))
            return -errno;
        if (b & OnlyIPv6 && setsockopt(fd, IPPROTO_IPV6, IPV6_V6ONLY, &on, sizeof on))
            return -errno;
        return result(bind(fd, reinterpret_cast<sockaddr*>(&at), size));
    case Connect:
        if (!parse(familyOf(fd), first, static_cast<int>(a), at, size))
            return -EINVAL;
        return result(connect(fd, reinterpret_cast<sockaddr*>(&at), size));
    case Disconnect:
        at.ss_family = AF_UNSPEC;
        return result(connect(fd, reinterpret_cast<sockaddr*>(&at), sizeof(sockaddr)));
    case SendTo: {
        if (!second.empty() && !parse(familyOf(fd), second, static_cast<int>(a), at, size))
            return -EINVAL;
        ssize_t n;
        do n = sendto(fd, first.data(), first.size(), MSG_NOSIGNAL, second.empty() ? nullptr : reinterpret_cast<sockaddr*>(&at), second.empty() ? 0 : size);
        while (n < 0 && errno == EINTR);
        return result(n);
    }
    case Receive: { // "address port", NUL, what came
        static thread_local char buffer[65536];
        ssize_t n;
        do n = recvfrom(fd, buffer, sizeof buffer, 0, reinterpret_cast<sockaddr*>(&at), &size);
        while (n < 0 && errno == EINTR);
        if (n < 0)
            return -errno;
        answer = shown(at) + '\0';
        answer.append(buffer, static_cast<size_t>(n));
        return n;
    }
    case NameOf: // a: 1 for the other end
        if (a ? getpeername(fd, reinterpret_cast<sockaddr*>(&at), &size) : getsockname(fd, reinterpret_cast<sockaddr*>(&at), &size))
            return -errno;
        answer = shown(at);
        return 0;
    case Option:
        return setOption(fd, static_cast<int>(a), b);
    case Membership: // group, interface, 1 to join
        return membership(fd, first, "", second, a);
    case SourceMembership: { // group, NUL, source
        size_t end = first.find('\0');
        return membership(fd, first.substr(0, end), first.substr(end + 1), second, a);
    }
    case MulticastInterface: {
        int family = familyOf(fd);
        if (!parse(family, first, 0, at, size))
            return -EINVAL;
        if (family == AF_INET6)
            return result(setsockopt(fd, IPPROTO_IPV6, IPV6_MULTICAST_IF, &reinterpret_cast<sockaddr_in6&>(at).sin6_scope_id, sizeof(uint32_t)));
        return result(setsockopt(fd, IPPROTO_IP, IP_MULTICAST_IF, &reinterpret_cast<sockaddr_in&>(at).sin_addr, sizeof(in_addr)));
    }
    case Shutdown: // wakes who waits for it, also when it says that there is no connection
        return result(shutdown(fd, SHUT_RDWR));
    case CloseIt:
        return result(close(fd));
    case Adopt: { // a socket from elsewhere: 4 or 6
        int type = 0;
        socklen_t length = sizeof type;
        if (getsockopt(fd, SOL_SOCKET, SO_TYPE, &type, &length))
            return -errno;
        return type != SOCK_DGRAM ? -EINVAL : familyOf(fd) == AF_INET6 ? 6 : 4;
    }
    case Interfaces:
        return interfaces(answer);
    case ErrorName: {
        const char* name = strerrorname_np(static_cast<int>(a));
        answer = name ? name : "";
        return 0;
    }
    }
    return -ENOSYS;
}

}
