// Names and addresses by the system's own functions, which follow /etc/hosts and /etc/nsswitch.conf.
// Both wait, so node:dns has them done in a task.
#include <arpa/inet.h>
#include <cerrno>
#include <cstring>
#include <netdb.h>
#include <netinet/in.h>
#include <string>

namespace bao {

// What went wrong, as node numbers it: from 3000 on, for what getaddrinfo has numbers of its own.
static int64_t failed(int error)
{
    switch (error) {
    case EAI_ADDRFAMILY: return -3000;
    case EAI_AGAIN: return -3001;
    case EAI_BADFLAGS: return -3002;
    case EAI_FAIL: return -3004;
    case EAI_FAMILY: return -3005;
    case EAI_MEMORY: return -3006;
    case EAI_NODATA: return -3007;
    case EAI_NONAME: return -3008;
    case EAI_OVERFLOW: return -3009;
    case EAI_SERVICE: return -3010;
    case EAI_SOCKTYPE: return -3011;
    default: return errno ? -errno : -EIO; // EAI_SYSTEM
    }
}

// what: the family (0, 4 or 6), flags, and the family that comes first or 0. Answers an address on each line.
int64_t lookUp(const std::string& name, const std::string& what, std::string& answer)
{
    int family = 0, flags = 0, first = 0;
    sscanf(what.c_str(), "%d %d %d", &family, &flags, &first);
    addrinfo hints { }, *found = nullptr;
    hints.ai_family = family == 4 ? AF_INET : family == 6 ? AF_INET6 : AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    hints.ai_flags = flags;
    errno = 0;
    if (int error = getaddrinfo(name.c_str(), nullptr, &hints, &found))
        return failed(error);
    answer.clear();
    auto add = [&](int wanted) {
        for (addrinfo* one = found; one; one = one->ai_next) {
            char text[INET6_ADDRSTRLEN];
            if ((wanted && one->ai_family != wanted) || (one->ai_family != AF_INET && one->ai_family != AF_INET6))
                continue;
            const void* address = one->ai_family == AF_INET ? static_cast<const void*>(&reinterpret_cast<sockaddr_in*>(one->ai_addr)->sin_addr)
                                                            : &reinterpret_cast<sockaddr_in6*>(one->ai_addr)->sin6_addr;
            if (inet_ntop(one->ai_family, address, text, sizeof text))
                answer += std::string(text) + "\n";
        }
    };
    if (first) {
        add(first == 4 ? AF_INET : AF_INET6);
        add(first == 4 ? AF_INET6 : AF_INET);
    } else
        add(0);
    freeaddrinfo(found);
    return answer.empty() ? -3007 : 0;
}

// The name of an address, and that of the service on a port, on two lines.
int64_t nameAddress(const std::string& address, int port, std::string& answer)
{
    sockaddr_storage at { };
    socklen_t size;
    if (auto* four = reinterpret_cast<sockaddr_in*>(&at); inet_pton(AF_INET, address.c_str(), &four->sin_addr) == 1) {
        four->sin_family = AF_INET;
        four->sin_port = htons(static_cast<uint16_t>(port));
        size = sizeof *four;
    } else if (auto* six = reinterpret_cast<sockaddr_in6*>(&at); inet_pton(AF_INET6, address.substr(0, address.find('%')).c_str(), &six->sin6_addr) == 1) {
        six->sin6_family = AF_INET6;
        six->sin6_port = htons(static_cast<uint16_t>(port));
        size = sizeof *six;
    } else
        return -EINVAL;
    char host[NI_MAXHOST], service[NI_MAXSERV];
    errno = 0;
    if (int error = getnameinfo(reinterpret_cast<sockaddr*>(&at), size, host, sizeof host, service, sizeof service, NI_NAMEREQD))
        return failed(error);
    answer = std::string(host) + "\n" + service;
    return 0;
}

}
