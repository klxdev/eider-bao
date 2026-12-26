// TLS for node:tls and node:https, by AWS-LC's libssl (tls/build.sh). It knows no sockets: a
// connection takes the bytes that came and answers those to send, what they said, and what
// happened (js/node/tls.js). fetch and bao's own servers have the TLS of the Eider core instead.
#include "host.h"

#include <JavaScriptCore/ArrayAllocationProfile.h>
#include <JavaScriptCore/CallData.h>
#include <JavaScriptCore/JSArray.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSTypedArrays.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/TopExceptionScope.h>

#include <brotli/decode.h>
#include <brotli/encode.h>
#include <openssl/bio.h>
#include <openssl/bytestring.h>
#include <openssl/err.h>
#include <openssl/pem.h>
#include <openssl/pool.h>
#include <openssl/sha.h>
#include <openssl/ssl.h>
#include <openssl/x509.h>
#include <zlib.h>
#include <zstd.h>

#include <algorithm>
#include <memory>
#include <string_view>

namespace bao {
using namespace JSC;

namespace {

// What went wrong last: the library's part, its reason and the number of that.
thread_local std::string problem;
constexpr int Failed = -1;

int fail(std::string text)
{
    problem = std::move(text);
    ERR_clear_error();
    return Failed;
}
std::string libraryProblem()
{
    uint32_t error = ERR_get_error();
    ERR_clear_error();
    if (!error)
        return { };
    const char* reason = ERR_reason_error_string(error);
    return std::to_string(ERR_GET_LIB(error)) + '\0' + (reason ? reason : "unknown") + '\0' + std::to_string(ERR_GET_REASON(error));
}
int failLibrary() { return fail(libraryProblem()); }

struct Context {
    bssl::UniquePtr<SSL_CTX> ssl;
    bool ownStore = false;  // or the one of the system's authorities, that others use too
    bool finished = false;  // its chains have been looked for
    std::vector<uint16_t> suites; // of TLS 1.3, in the order of the program
    std::vector<bssl::UniquePtr<X509>> leaves; // its certificates, one for each kind of key
};
struct Event {
    int kind; // js/node/tls.js has the same list
    std::string first, second;
};
enum : int { Keylog = 1, NewSession, OcspResponse, HandshakeDone, Hello };
struct Connection {
    bssl::UniquePtr<SSL> ssl;
    BIO* in = nullptr;  // both belong to `ssl`
    BIO* out = nullptr;
    bool server = false, established = false, ended = false, broken = false;
    bool answered = false;     // the program has said how to go on after the client's first message
    bool keylog = false, sessions = false, ocsp = false, lookup = false;
    bool hasProtocols = false, chooses = false;
    std::string protocols;     // a server's, or the one chosen from the client's
    bssl::UniquePtr<SSL_SESSION> found; // by the program, for `resumeSession`
    std::vector<uint16_t> suites; // its context's
    bssl::UniquePtr<SSL_SESSION> offered; // a client's, from a connection before
    bssl::UniquePtr<SSL_SESSION> newest; // a client's: with TLS 1.3 they come after the handshake
    std::vector<Event> events;
    JSGlobalObject* globalObject = nullptr; // while JavaScript waits for a step
    JSValue ask;
};
// Each thread has its own, which end with it.
thread_local std::unordered_map<int64_t, std::unique_ptr<Context>> contexts;
thread_local std::unordered_map<int64_t, std::unique_ptr<Connection>> connections;
thread_local int64_t last = 0;
thread_local bssl::UniquePtr<X509_STORE> store; // the system's authorities, or what the program has in place of them

Connection& connectionOf(const SSL* ssl) { return *static_cast<Connection*>(SSL_get_ex_data(ssl, 0)); }
std::string textOf(const uint8_t* bytes, size_t size) { return { reinterpret_cast<const char*>(bytes), size }; }
const uint8_t* dataOf(const std::string& text) { return reinterpret_cast<const uint8_t*>(text.data()); }
bssl::UniquePtr<BIO> reader(const std::string& text) { return bssl::UniquePtr<BIO>(BIO_new_mem_buf(text.data(), static_cast<ossl_ssize_t>(text.size()))); }
int noPassphrase(char*, int, int, void*) { return 0; }

std::string derOf(X509* cert)
{
    uint8_t* bytes = nullptr;
    int size = cert ? i2d_X509(cert, &bytes) : 0;
    if (size <= 0)
        return { };
    std::string out = textOf(bytes, static_cast<size_t>(size));
    OPENSSL_free(bytes);
    return out;
}
std::string bytesOfSession(const SSL_SESSION* session)
{
    uint8_t* bytes = nullptr;
    size_t size = 0;
    if (!session || !SSL_SESSION_to_bytes(session, &bytes, &size))
        return { };
    std::string out = textOf(bytes, size);
    OPENSSL_free(bytes);
    return out;
}
bssl::UniquePtr<SSL_SESSION> sessionOf(const std::string& bytes, SSL_CTX* context)
{
    bssl::UniquePtr<SSL_SESSION> session(SSL_SESSION_from_bytes(dataOf(bytes), bytes.size(), context));
    ERR_clear_error();
    return session;
}
bssl::UniquePtr<X509> issuerOf(X509_STORE* from, X509* cert)
{
    X509* issuer = nullptr;
    bssl::UniquePtr<X509_STORE_CTX> look(X509_STORE_CTX_new());
    if (cert && look && X509_STORE_CTX_init(look.get(), from, nullptr, nullptr) && X509_STORE_CTX_get1_issuer(&issuer, look.get(), cert) != 1)
        issuer = nullptr;
    ERR_clear_error();
    return bssl::UniquePtr<X509>(issuer);
}
bool signsItself(X509* cert) { return X509_NAME_cmp(X509_get_subject_name(cert), X509_get_issuer_name(cert)) == 0; }

// ---- Compressed certificates (RFC 8879)
constexpr size_t LargestCertificate = 1 << 24;
template<int (*Pack)(uint8_t*, size_t*, const uint8_t*, size_t), size_t (*Bound)(size_t)>
int compressWith(SSL*, CBB* out, const uint8_t* in, size_t size)
{
    size_t room = Bound(size);
    uint8_t* to;
    return CBB_reserve(out, &to, room) && Pack(to, &room, in, size) && CBB_did_write(out, room);
}
template<bool (*Unpack)(uint8_t*, size_t, const uint8_t*, size_t)>
int decompressWith(SSL*, CRYPTO_BUFFER** out, size_t whole, const uint8_t* in, size_t size)
{
    uint8_t* to;
    if (whole > LargestCertificate)
        return 0;
    bssl::UniquePtr<CRYPTO_BUFFER> buffer(CRYPTO_BUFFER_alloc(&to, whole));
    if (!buffer || !Unpack(to, whole, in, size))
        return 0;
    *out = buffer.release();
    return 1;
}
size_t zlibBound(size_t size) { return size + size / 1000 + 64; }
int zlibPack(uint8_t* to, size_t* room, const uint8_t* in, size_t size)
{
    z_stream stream { };
    if (deflateInit(&stream, Z_BEST_COMPRESSION) != Z_OK)
        return 0;
    stream.next_in = const_cast<Bytef*>(in);
    stream.avail_in = static_cast<uInt>(size);
    stream.next_out = to;
    stream.avail_out = static_cast<uInt>(*room);
    int result = deflate(&stream, Z_FINISH);
    *room = stream.total_out;
    deflateEnd(&stream);
    return result == Z_STREAM_END;
}
bool zlibUnpack(uint8_t* to, size_t whole, const uint8_t* in, size_t size)
{
    z_stream stream { };
    if (inflateInit(&stream) != Z_OK)
        return false;
    stream.next_in = const_cast<Bytef*>(in);
    stream.avail_in = static_cast<uInt>(size);
    stream.next_out = to;
    stream.avail_out = static_cast<uInt>(whole);
    int result = inflate(&stream, Z_FINISH);
    bool good = result == Z_STREAM_END && stream.total_out == whole;
    inflateEnd(&stream);
    return good;
}
size_t brotliBound(size_t size) { return BrotliEncoderMaxCompressedSize(size); }
int brotliPack(uint8_t* to, size_t* room, const uint8_t* in, size_t size) { return BrotliEncoderCompress(BROTLI_DEFAULT_QUALITY, BROTLI_DEFAULT_WINDOW, BROTLI_MODE_GENERIC, size, in, room, to); }
bool brotliUnpack(uint8_t* to, size_t whole, const uint8_t* in, size_t size)
{
    size_t n = whole;
    return BrotliDecoderDecompress(size, in, &n, to) == BROTLI_DECODER_RESULT_SUCCESS && n == whole;
}
size_t zstdBound(size_t size) { return ZSTD_compressBound(size); }
int zstdPack(uint8_t* to, size_t* room, const uint8_t* in, size_t size)
{
    size_t n = ZSTD_compress(to, *room, in, size, ZSTD_CLEVEL_DEFAULT);
    *room = n;
    return !ZSTD_isError(n);
}
bool zstdUnpack(uint8_t* to, size_t whole, const uint8_t* in, size_t size) { return ZSTD_decompress(to, whole, in, size) == whole; }

// ---- What the library asks and tells while it shakes hands
JSValue bytesValue(JSGlobalObject* globalObject, const std::string& bytes)
{
    auto buffer = ArrayBuffer::tryCreate(std::span { dataOf(bytes), bytes.size() });
    if (!buffer)
        return jsUndefined();
    return JSUint8Array::create(globalObject, globalObject->typedArrayStructure(TypeUint8, false), WTF::move(buffer), 0, bytes.size());
}
std::string bytesOf(JSGlobalObject* globalObject, JSValue value)
{
    if (value.isUndefinedOrNull())
        return { };
    if (auto* view = dynamicDowncast<JSArrayBufferView>(value))
        return textOf(static_cast<const uint8_t*>(view->vector()), view->byteLength());
    auto text = value.toWTFString(globalObject).utf8();
    return std::string(text.data(), text.length());
}

// The key that the program has for an identity (or, on a client, for a hint), and the identity.
// The function in JavaScript throws nothing.
unsigned presharedKey(Connection& connection, const char* text, char* identity, unsigned identityRoom, uint8_t* key, unsigned keyRoom)
{
    auto* globalObject = connection.globalObject;
    if (!globalObject || !connection.ask.isObject())
        return 0;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    MarkedArgumentBuffer arguments;
    arguments.append(text ? jsString(vm, String::fromUTF8(text)) : jsNull());
    arguments.append(jsNumber(keyRoom));
    arguments.append(jsNumber(identityRoom));
    JSValue answer = call(globalObject, connection.ask, getCallData(connection.ask), jsUndefined(), arguments);
    if (scope.exception()) {
        (void)scope.tryClearException();
        return 0;
    }
    auto* pair = answer.isObject() ? asObject(answer) : nullptr;
    if (!pair)
        return 0;
    std::string found = bytesOf(globalObject, pair->getIndex(globalObject, 0)), name = bytesOf(globalObject, pair->getIndex(globalObject, 1));
    if (scope.exception()) {
        (void)scope.tryClearException();
        return 0;
    }
    if (found.empty() || found.size() > keyRoom || (identity && name.size() >= identityRoom))
        return 0;
    if (identity)
        memcpy(identity, name.c_str(), name.size() + 1);
    memcpy(key, found.data(), found.size());
    return static_cast<unsigned>(found.size());
}
unsigned clientKey(SSL* ssl, const char* hint, char* identity, unsigned identityRoom, uint8_t* key, unsigned keyRoom)
{
    return presharedKey(connectionOf(ssl), hint, identity, identityRoom, key, keyRoom);
}
unsigned serverKey(SSL* ssl, const char* identity, uint8_t* key, unsigned keyRoom)
{
    return presharedKey(connectionOf(ssl), identity, nullptr, 0, key, keyRoom);
}

// Stops at the client's first message, so that JavaScript can choose the certificate, the
// session and the protocol, with as much time as it needs.
ssl_select_cert_result_t onHello(const SSL_CLIENT_HELLO* hello)
{
    auto& connection = connectionOf(hello->ssl);
    if (connection.answered) {
        // The library would take the cipher that is the fastest here, whatever order the program gave.
        auto offers = [&](uint16_t suite) {
            for (size_t i = 0; i + 1 < hello->cipher_suites_len; i += 2)
                if (hello->cipher_suites[i] * 256 + hello->cipher_suites[i + 1] == suite)
                    return true;
            return false;
        };
        if (auto first = std::ranges::find_if(connection.suites, offers); first != connection.suites.end() && (SSL_get_options(hello->ssl) & SSL_OP_CIPHER_SERVER_PREFERENCE))
            SSL_set_ciphersuites(hello->ssl, SSL_CIPHER_standard_name(SSL_get_cipher_by_value(*first)));
        // A session goes on only for the name that it was made for, and, where the program names no
        // context for sessions, not where a certificate is asked for that nobody has checked then.
        const char* name = SSL_get_servername(hello->ssl, TLSEXT_NAMETYPE_host_name);
        size_t size = 0;
        const uint8_t* own = SSL_get0_session_id_context(hello->ssl, &size);
        std::string all = textOf(own, size) + (size || SSL_get_verify_mode(hello->ssl) == SSL_VERIFY_NONE ? "\1" : "\2") + (name ? name : "");
        uint8_t digest[SHA256_DIGEST_LENGTH];
        SHA256(dataOf(all), all.size(), digest);
        return SSL_set_session_id_context(hello->ssl, digest, sizeof digest) ? ssl_select_cert_success : ssl_select_cert_error;
    }
    auto extension = [&](uint16_t kind) {
        const uint8_t* bytes;
        size_t size;
        return SSL_early_callback_ctx_extension_get(hello, kind, &bytes, &size) ? std::make_pair(true, textOf(bytes, size)) : std::make_pair(false, std::string());
    };
    auto [hasTicket, ticket] = extension(TLSEXT_TYPE_session_ticket);
    auto [hasProtocols, protocols] = extension(TLSEXT_TYPE_application_layer_protocol_negotiation);
    auto [asksStatus, status] = extension(TLSEXT_TYPE_status_request);
    auto [hasAlgorithms, algorithms] = extension(TLSEXT_TYPE_signature_algorithms);
    // Flags, the name that the client asks for with its length, its protocols with theirs, and
    // the algorithms for signatures.
    const char* name = SSL_get_servername(hello->ssl, TLSEXT_NAMETYPE_host_name);
    std::string about, asked = name ? name : "";
    about += static_cast<char>((!ticket.empty() ? 1 : 0) | (asksStatus ? 2 : 0));
    for (auto* part : { &asked, &protocols }) {
        about += static_cast<char>(part->size() >> 8);
        about += static_cast<char>(part->size() & 255);
        about += *part;
    }
    connection.events.push_back({ Hello, textOf(hello->session_id, hello->session_id_len), about + algorithms });
    return ssl_select_cert_retry;
}
int chooseProtocol(SSL* ssl, const uint8_t** out, uint8_t* size, const uint8_t* offered, unsigned offeredSize, void*)
{
    auto& connection = connectionOf(ssl);
    if (!connection.hasProtocols)
        return SSL_TLSEXT_ERR_NOACK;
    uint8_t* found;
    if (SSL_select_next_proto(&found, size, dataOf(connection.protocols), static_cast<unsigned>(connection.protocols.size()), offered, offeredSize) != OPENSSL_NPN_NEGOTIATED)
        return SSL_TLSEXT_ERR_ALERT_FATAL;
    *out = found;
    return SSL_TLSEXT_ERR_OK;
}
int onNewSession(SSL* ssl, SSL_SESSION* session)
{
    auto& connection = connectionOf(ssl);
    if (connection.sessions) {
        unsigned size = 0;
        const uint8_t* id = SSL_SESSION_get_id(session, &size);
        connection.events.push_back({ NewSession, textOf(id, size), bytesOfSession(session) });
    }
    return 0;
}
SSL_SESSION* findSession(SSL* ssl, const uint8_t*, int, int* copy)
{
    *copy = 0;
    return connectionOf(ssl).found.release();
}
void onKeylog(const SSL* ssl, const char* line)
{
    auto& connection = connectionOf(ssl);
    if (connection.keylog)
        connection.events.push_back({ Keylog, std::string(line) + "\n", { } });
}
// The program decides what becomes of a certificate that is not good: SSL_get_verify_result says it.
// A certificate that a program trusts itself is good, also if it may not sign others.
int acceptAny(int good, X509_STORE_CTX* check)
{
    int error = X509_STORE_CTX_get_error(check);
    X509* cert = X509_STORE_CTX_get0_cert(check);
    if (good || !cert || (error != X509_V_ERR_DEPTH_ZERO_SELF_SIGNED_CERT && error != X509_V_ERR_UNABLE_TO_GET_ISSUER_CERT_LOCALLY && error != X509_V_ERR_UNABLE_TO_VERIFY_LEAF_SIGNATURE) || !signsItself(cert))
        return 1;
    auto* objects = X509_STORE_get0_objects(X509_STORE_CTX_get0_store(check));
    for (size_t i = 0; i < sk_X509_OBJECT_num(objects); i++)
        if (auto* one = X509_OBJECT_get0_X509(sk_X509_OBJECT_value(objects, i)); one && X509_cmp(one, cert) == 0) {
            X509_STORE_CTX_set_error(check, X509_V_OK);
            break;
        }
    return 1;
}

// ---- Contexts
bool addAuthorities(X509_STORE* to, SSL_CTX* names, const std::string& text)
{
    auto from = reader(text);
    size_t count = 0;
    while (bssl::UniquePtr<X509> cert { PEM_read_bio_X509_AUX(from.get(), nullptr, noPassphrase, nullptr) }) {
        X509_STORE_add_cert(to, cert.get());
        if (names)
            SSL_CTX_add_client_CA(names, cert.get());
        count++;
    }
    ERR_clear_error();
    return count > 0;
}
// A context's own authorities: those of the system are not to change for others.
X509_STORE* ownStoreOf(Context& context)
{
    auto* now = SSL_CTX_get_cert_store(context.ssl.get());
    if (context.ownStore)
        return now;
    auto* made = X509_STORE_new();
    auto* objects = X509_STORE_get0_objects(now);
    for (size_t i = 0; i < sk_X509_OBJECT_num(objects); i++)
        if (auto* cert = X509_OBJECT_get0_X509(sk_X509_OBJECT_value(objects, i)))
            X509_STORE_add_cert(made, cert);
    ERR_clear_error();
    SSL_CTX_set_cert_store(context.ssl.get(), made);
    context.ownStore = true;
    return made;
}
// A certificate without its chain gets what the authorities have of that, as in OpenSSL.
void finish(Context& context)
{
    if (std::exchange(context.finished, true))
        return;
    auto* ssl = context.ssl.get();
    for (auto& leaf : context.leaves) {
        STACK_OF(X509)* chain = nullptr;
        if (context.leaves.size() > 1 && !SSL_CTX_use_certificate(ssl, leaf.get()))
            continue;
        if (SSL_CTX_get0_chain_certs(ssl, &chain) && sk_X509_num(chain))
            continue;
        bssl::UniquePtr<X509> at = bssl::UpRef(leaf);
        for (int depth = 0; depth < 10 && !signsItself(at.get()); depth++) {
            auto issuer = issuerOf(SSL_CTX_get_cert_store(ssl), at.get());
            if (!issuer || !SSL_CTX_add1_chain_cert(ssl, issuer.get()))
                break;
            at = std::move(issuer);
        }
    }
    ERR_clear_error();
}

int64_t newContext(uint16_t least, uint16_t most)
{
    auto context = std::make_unique<Context>();
    context->ssl.reset(SSL_CTX_new(TLS_method()));
    auto* ssl = context->ssl.get();
    if (!ssl || !SSL_CTX_set_min_proto_version(ssl, least) || !SSL_CTX_set_max_proto_version(ssl, most))
        return failLibrary();
    SSL_CTX_set_session_cache_mode(ssl, SSL_SESS_CACHE_BOTH | SSL_SESS_CACHE_NO_INTERNAL | SSL_SESS_CACHE_NO_AUTO_CLEAR);
    SSL_CTX_sess_set_new_cb(ssl, onNewSession);
    SSL_CTX_sess_set_get_cb(ssl, findSession);
    SSL_CTX_set_select_certificate_cb(ssl, onHello);
    SSL_CTX_set_alpn_select_cb(ssl, chooseProtocol, nullptr);
    SSL_CTX_set_keylog_callback(ssl, onKeylog);
    contexts.emplace(++last, std::move(context));
    return last;
}

enum ContextPart : int {
    Authorities = 1, SystemAuthorities, Certificate, Key, Ciphers, Suites, Groups, Algorithms, Revoked, SessionContext, Timeout, TicketKeys, Options, PartialChain, Compression, Least, Most
};
int64_t setContext(Context& context, int part, const std::string& text, double number)
{
    auto* ssl = context.ssl.get();
    auto done = [](bool good) { return good ? 0 : failLibrary(); };
    switch (part) {
    case Authorities:
        ownStoreOf(context);
        addAuthorities(SSL_CTX_get_cert_store(ssl), ssl, text);
        return 0;
    case SystemAuthorities:
        // Without a text, those that were given last.
        if (!store || !text.empty()) {
            store.reset(X509_STORE_new());
            addAuthorities(store.get(), nullptr, text);
        }
        SSL_CTX_set_cert_store(ssl, bssl::UpRef(store).release());
        context.ownStore = false;
        return 0;
    case Certificate: {
        auto from = reader(text);
        bssl::UniquePtr<X509> leaf(PEM_read_bio_X509_AUX(from.get(), nullptr, noPassphrase, nullptr));
        if (!leaf || !SSL_CTX_use_certificate(ssl, leaf.get()))
            return failLibrary();
        SSL_CTX_clear_chain_certs(ssl);
        while (bssl::UniquePtr<X509> next { PEM_read_bio_X509(from.get(), nullptr, noPassphrase, nullptr) })
            if (!SSL_CTX_add1_chain_cert(ssl, next.get()))
                return failLibrary();
        ERR_clear_error(); // that there was no more
        context.leaves.push_back(std::move(leaf));
        return 0;
    }
    case Key: { // the library takes it for the certificate that was set last

        auto from = reader(text);
        bssl::UniquePtr<EVP_PKEY> key(PEM_read_bio_PrivateKey(from.get(), nullptr, noPassphrase, nullptr));
        if (!key)
            return failLibrary();
        X509* fits = nullptr;
        for (auto& leaf : context.leaves) {
            EVP_PKEY* has = X509_get0_pubkey(leaf.get());
            if (!has || EVP_PKEY_id(has) != EVP_PKEY_id(key.get()))
                continue;
            fits = leaf.get();
            if (EVP_PKEY_cmp(has, key.get()) == 1)
                break;
        }
        ERR_clear_error();
        if (fits && !SSL_CTX_use_certificate(ssl, fits))
            return failLibrary();
        return done(SSL_CTX_use_PrivateKey(ssl, key.get()));
    }
    case Ciphers:
        return done(SSL_CTX_set_cipher_list(ssl, text.c_str()));
    case Suites:
        if (!SSL_CTX_set_ciphersuites(ssl, text.c_str()))
            return failLibrary();
        context.suites.clear();
        for (uint16_t suite : { TLS1_3_CK_AES_128_GCM_SHA256 & 0xffff, TLS1_3_CK_AES_256_GCM_SHA384 & 0xffff, TLS1_3_CK_CHACHA20_POLY1305_SHA256 & 0xffff })
            if (text.find(SSL_CIPHER_standard_name(SSL_get_cipher_by_value(suite))) != std::string::npos)
                context.suites.push_back(suite);
        std::ranges::sort(context.suites, { }, [&](uint16_t suite) { return text.find(SSL_CIPHER_standard_name(SSL_get_cipher_by_value(suite))); });
        return 0;
    case Groups:
        return done(SSL_CTX_set1_groups_list(ssl, text.c_str()));
    case Algorithms:
        return done(SSL_CTX_set1_sigalgs_list(ssl, text.c_str()));
    case Revoked: {
        auto from = reader(text);
        auto* to = ownStoreOf(context);
        size_t count = 0;
        while (bssl::UniquePtr<X509_CRL> list { PEM_read_bio_X509_CRL(from.get(), nullptr, noPassphrase, nullptr) })
            count += static_cast<size_t>(X509_STORE_add_crl(to, list.get()));
        // A list that cannot be read must not go unnoticed.
        uint32_t why = ERR_peek_last_error();
        if (!count || (ERR_GET_LIB(why) == ERR_LIB_PEM && ERR_GET_REASON(why) != PEM_R_NO_START_LINE) || ERR_GET_LIB(why) == ERR_LIB_ASN1)
            return fail("crl");
        ERR_clear_error();
        X509_STORE_set_flags(to, X509_V_FLAG_CRL_CHECK | X509_V_FLAG_CRL_CHECK_ALL);
        return 0;
    }
    case SessionContext:
        return done(SSL_CTX_set_session_id_context(ssl, dataOf(text), text.size()));
    case Timeout:
        SSL_CTX_set_timeout(ssl, static_cast<uint32_t>(number));
        SSL_CTX_set_session_psk_dhe_timeout(ssl, static_cast<uint32_t>(number));
        return 0;
    case TicketKeys:
        return done(SSL_CTX_set_tlsext_ticket_keys(ssl, text.data(), text.size()));
    case Options:
        SSL_CTX_set_options(ssl, static_cast<uint32_t>(number));
        return 0;
    case PartialChain:
        X509_STORE_set_flags(ownStoreOf(context), X509_V_FLAG_PARTIAL_CHAIN);
        return 0;
    case Compression:
        if (number == TLSEXT_cert_compression_zlib)
            return done(SSL_CTX_add_cert_compression_alg(ssl, 1, compressWith<zlibPack, zlibBound>, decompressWith<zlibUnpack>));
        if (number == TLSEXT_cert_compression_brotli)
            return done(SSL_CTX_add_cert_compression_alg(ssl, 2, compressWith<brotliPack, brotliBound>, decompressWith<brotliUnpack>));
        return done(SSL_CTX_add_cert_compression_alg(ssl, 3, compressWith<zstdPack, zstdBound>, decompressWith<zstdUnpack>));
    case Least:
        return done(SSL_CTX_set_min_proto_version(ssl, static_cast<uint16_t>(number)));
    case Most:
        return done(SSL_CTX_set_max_proto_version(ssl, static_cast<uint16_t>(number)));
    }
    return 0;
}

// ---- Connections
int64_t newConnection(Context& context, bool server)
{
    finish(context);
    auto made = std::make_unique<Connection>();
    made->ssl.reset(SSL_new(context.ssl.get()));
    auto* ssl = made->ssl.get();
    if (!ssl)
        return failLibrary();
    SSL_set_ex_data(ssl, 0, made.get());
    made->suites = context.suites;
    made->in = BIO_new(BIO_s_mem());
    made->out = BIO_new(BIO_s_mem());
    BIO_set_mem_eof_return(made->in, -1);
    BIO_set_mem_eof_return(made->out, -1);
    SSL_set_bio(ssl, made->in, made->out);
    made->server = server;
    if (server)
        SSL_set_accept_state(ssl);
    else {
        SSL_set_connect_state(ssl);
        // A server may ask a client of TLS 1.2 to shake hands again.
        SSL_set_renegotiate_mode(ssl, ssl_renegotiate_freely);
        SSL_set_verify(ssl, SSL_VERIFY_PEER, acceptAny);
    }
    connections.emplace(++last, std::move(made));
    return last;
}

enum ConnectionPart : int {
    ServerName = 1, Protocols, Session, Verify, AskStatus, LogKeys, TellSessions, PresharedKeys, Hint, Fragment, UseContext, KeyAndCertificate, Status, FoundSession, Answered, MostVersion, NewestSession
};
int64_t setConnection(Connection& connection, int part, const std::string& text, double number)
{
    auto* ssl = connection.ssl.get();
    auto done = [](bool good) { return good ? 0 : failLibrary(); };
    auto given = [&]() -> Context* {
        auto at = contexts.find(static_cast<int64_t>(number));
        return at == contexts.end() ? nullptr : at->second.get();
    };
    switch (part) {
    case ServerName:
        return done(SSL_set_tlsext_host_name(ssl, text.c_str()));
    case Protocols:
        connection.protocols = text;
        connection.hasProtocols = true;
        if (!connection.server)
            SSL_set_alpn_protos(ssl, dataOf(text), static_cast<unsigned>(text.size()));
        return 0;
    case Session: {
        auto session = sessionOf(text, SSL_get_SSL_CTX(ssl));
        connection.offered = bssl::UpRef(session);
        return done(!session || SSL_set_session(ssl, session.get()));
    }
    case Verify: // 1 to ask for a certificate, 2 to insist on it
        SSL_set_verify(ssl, number == 0 ? SSL_VERIFY_NONE : number == 1 ? SSL_VERIFY_PEER : SSL_VERIFY_PEER | SSL_VERIFY_FAIL_IF_NO_PEER_CERT, acceptAny);
        return 0;
    case AskStatus:
        connection.ocsp = true;
        SSL_enable_ocsp_stapling(ssl);
        return 0;
    case LogKeys:
        connection.keylog = true;
        return 0;
    case TellSessions:
        connection.sessions = true;
        return 0;
    case PresharedKeys:
        if (connection.server)
            SSL_set_psk_server_callback(ssl, serverKey);
        else
            SSL_set_psk_client_callback(ssl, clientKey);
        return 0;
    case Hint:
        return done(SSL_use_psk_identity_hint(ssl, text.c_str()));
    case Fragment:
        return SSL_set_max_send_fragment(ssl, static_cast<size_t>(number)) == 1 ? 1 : (ERR_clear_error(), 0);
    case UseContext:
        if (auto* context = given()) {
            finish(*context);
            auto* from = context->ssl.get();
            if (!context->suites.empty())
                connection.suites = context->suites;
            if (!context->leaves.empty())
                return done(SSL_set_SSL_CTX(ssl, from) != nullptr);
            // One that has no certificate changes only whom to trust, if it says that.
            if (context->ownStore) {
                SSL_set1_verify_cert_store(ssl, SSL_CTX_get_cert_store(from));
                SSL_set_client_CA_list(ssl, SSL_dup_CA_list(SSL_CTX_get_client_CA_list(from)));
            }
            return 0;
        }
        return 0;
    case KeyAndCertificate:
        if (auto* context = given()) {
            finish(*context);
            auto* from = context->ssl.get();
            STACK_OF(X509)* chain = nullptr;
            SSL_CTX_get0_chain_certs(from, &chain);
            return done(SSL_use_cert_and_key(ssl, SSL_CTX_get0_certificate(from), SSL_CTX_get0_privatekey(from), chain, 1));
        }
        return 0;
    case Status:
        return done(SSL_set_ocsp_response(ssl, dataOf(text), text.size()));
    case FoundSession:
        connection.found = sessionOf(text, SSL_get_SSL_CTX(ssl));
        return 0;
    case Answered:
        connection.answered = true;
        return 0;
    case NewestSession: // that JavaScript has told of
        connection.newest = sessionOf(text, SSL_get_SSL_CTX(ssl));
        return 0;
    case MostVersion:
        return done(SSL_set_max_proto_version(ssl, static_cast<uint16_t>(number)));
    }
    return 0;
}

std::string taken(BIO* from)
{
    const uint8_t* bytes = nullptr;
    size_t size = 0;
    if (!BIO_mem_contents(from, &bytes, &size) || !size)
        return { };
    std::string out = textOf(bytes, size);
    BIO_reset(from);
    return out;
}

// Goes on as far as the bytes allow. Answers what they said.
std::string run(Connection& connection, std::string& wrong)
{
    auto* ssl = connection.ssl.get();
    std::string said;
    while (!connection.broken && !connection.ended) {
        ERR_clear_error();
        int result;
        if (!connection.established) {
            result = SSL_do_handshake(ssl);
            if (result == 1) {
                connection.established = true;
                if (connection.ocsp) {
                    const uint8_t* bytes = nullptr;
                    size_t size = 0;
                    SSL_get0_ocsp_response(ssl, &bytes, &size);
                    connection.events.push_back({ OcspResponse, textOf(bytes, size), { } });
                }
                connection.events.push_back({ HandshakeDone, { }, { } });
                continue;
            }
        } else {
            char piece[16384];
            result = SSL_read(ssl, piece, sizeof piece);
            if (result > 0) {
                said.append(piece, static_cast<size_t>(result));
                continue;
            }
        }
        int why = SSL_get_error(ssl, result);
        if (why == SSL_ERROR_ZERO_RETURN)
            connection.ended = true;
        else if (why == SSL_ERROR_SSL || why == SSL_ERROR_SYSCALL) {
            wrong = libraryProblem();
            // The library says nothing, to the other side neither, when it has no certificate to show.
            if (wrong.empty() && connection.server && !connection.established && connection.answered && !SSL_get_certificate(ssl)) {
                wrong = std::to_string(ERR_LIB_SSL) + '\0' + "NO_CERTIFICATE_SET" + '\0' + std::to_string(SSL_R_NO_CERTIFICATE_SET);
                SSL_send_fatal_alert(ssl, SSL_AD_HANDSHAKE_FAILURE);
            }
            if (wrong.empty())
                wrong = "closed";
            connection.broken = true;
        }
        break; // it waits for bytes, or for the program
    }
    return said;
}

// ---- What is known of a connection
enum Fact : int {
    Protocol = 1, Cipher, Name, Chosen, Chain, Verified, SessionBytes, Ticket, Reused, Finished, PeerFinished, Ephemeral, OwnCertificate, Material
};

JSValue texts(JSGlobalObject* globalObject, std::initializer_list<JSValue> list)
{
    MarkedArgumentBuffer values;
    for (auto value : list)
        values.append(value);
    return constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), values);
}
JSValue textValue(JSGlobalObject* globalObject, const char* text) { return text ? JSValue(jsString(globalObject->vm(), String::fromUTF8(text))) : jsUndefined(); }

// With TLS 1.3 the session of the connection itself cannot be used again: that is what the server
// sends later or, before that, the one that this connection went on with.
SSL_SESSION* sessionNow(Connection& connection)
{
    auto* ssl = connection.ssl.get();
    if (connection.newest)
        return connection.newest.get();
    if (connection.offered && connection.established && SSL_version(ssl) == TLS1_3_VERSION && SSL_session_reused(ssl))
        return connection.offered.get();
    return SSL_get_session(ssl);
}

JSValue fact(JSGlobalObject* globalObject, Connection& connection, CallFrame* callFrame)
{
    auto* ssl = connection.ssl.get();
    auto handshake = [&](size_t (*take)(const SSL*, void*, size_t)) {
        std::string out(EVP_MAX_MD_SIZE, '\0');
        out.resize(std::min(take(ssl, out.data(), out.size()), out.size()));
        return out.empty() ? jsUndefined() : bytesValue(globalObject, out);
    };
    switch (static_cast<int>(callFrame->argument(1).asNumber())) {
    case Protocol:
        return textValue(globalObject, SSL_get_version(ssl));
    case Cipher: {
        auto* cipher = SSL_get_current_cipher(ssl);
        return cipher ? texts(globalObject, { textValue(globalObject, SSL_CIPHER_get_name(cipher)), textValue(globalObject, SSL_CIPHER_standard_name(cipher)), textValue(globalObject, SSL_CIPHER_get_version(cipher)) }) : jsUndefined();
    }
    case Name:
        return textValue(globalObject, SSL_get_servername(ssl, TLSEXT_NAMETYPE_host_name));
    case Chosen: {
        const uint8_t* bytes = nullptr;
        unsigned size = 0;
        SSL_get0_alpn_selected(ssl, &bytes, &size);
        return size ? bytesValue(globalObject, textOf(bytes, size)) : jsUndefined();
    }
    case Chain: { // with what the authorities have above it
        MarkedArgumentBuffer out;
        bssl::UniquePtr<X509> top;
        auto* chain = SSL_get_peer_full_cert_chain(ssl);
        std::vector<X509*> rest;
        for (size_t i = 0; chain && i < sk_X509_num(chain); i++)
            rest.push_back(sk_X509_value(chain, i));
        if (!rest.empty()) {
            // In the order in which each vouches for the one before, whatever else was sent.
            top = bssl::UpRef(rest[0]);
            rest.erase(rest.begin());
            out.append(bytesValue(globalObject, derOf(top.get())));
            for (bool more = true; more;) {
                more = false;
                for (size_t i = 0; i < rest.size(); i++)
                    if (X509_check_issued(rest[i], top.get()) == X509_V_OK && !signsItself(top.get())) {
                        top = bssl::UpRef(rest[i]);
                        rest.erase(rest.begin() + static_cast<ptrdiff_t>(i));
                        out.append(bytesValue(globalObject, derOf(top.get())));
                        more = true;
                        break;
                    }
            }
            for (int depth = 0; depth < 10 && !signsItself(top.get()); depth++) {
                auto issuer = issuerOf(SSL_CTX_get_cert_store(SSL_get_SSL_CTX(ssl)), top.get());
                if (!issuer)
                    break;
                out.append(bytesValue(globalObject, derOf(issuer.get())));
                top = std::move(issuer);
            }
        }
        ERR_clear_error();
        return constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), out);
    }
    case Verified:
        return texts(globalObject, { jsNumber(static_cast<double>(SSL_get_verify_result(ssl))), textValue(globalObject, X509_verify_cert_error_string(SSL_get_verify_result(ssl))) });
    case SessionBytes: {
        std::string bytes = bytesOfSession(sessionNow(connection));
        ERR_clear_error();
        return bytes.empty() ? jsUndefined() : bytesValue(globalObject, bytes);
    }
    case Ticket: {
        const uint8_t* bytes = nullptr;
        size_t size = 0;
        if (auto* session = sessionNow(connection))
            SSL_SESSION_get0_ticket(session, &bytes, &size);
        return size ? bytesValue(globalObject, textOf(bytes, size)) : jsUndefined();
    }
    case Reused:
        return jsBoolean(SSL_session_reused(ssl));
    case Finished:
        return handshake(SSL_get_finished);
    case PeerFinished:
        return handshake(SSL_get_peer_finished);
    case Ephemeral:
        return textValue(globalObject, SSL_get_group_name(SSL_get_group_id(ssl)));
    case OwnCertificate:
        return bytesValue(globalObject, derOf(SSL_get_certificate(ssl)));
    case Material: { // the length, the label and the context, if there is one
        std::string label = bytesOf(globalObject, callFrame->argument(3)), about = bytesOf(globalObject, callFrame->argument(4));
        std::string out(static_cast<size_t>(callFrame->argument(2).asNumber()), '\0');
        if (!SSL_export_keying_material(ssl, reinterpret_cast<uint8_t*>(out.data()), out.size(), label.data(), label.size(), dataOf(about), about.size(), !callFrame->argument(4).isUndefined()))
            return jsNumber(failLibrary());
        return bytesValue(globalObject, out);
    }
    }
    return jsUndefined();
}

template<typename Kind> Kind* find(std::unordered_map<int64_t, std::unique_ptr<Kind>>& in, CallFrame* callFrame)
{
    auto at = in.find(static_cast<int64_t>(callFrame->argument(0).asNumber()));
    return at == in.end() ? nullptr : at->second.get();
}
double numberIn(JSValue value) { return value.isNumber() ? value.asNumber() : 0; }

} // namespace

// __bao_tls_problem(): what went wrong last, after an answer of -1
JSC_DEFINE_HOST_FUNCTION(tlsProblem, (JSGlobalObject* globalObject, CallFrame*))
{
    return JSValue::encode(jsString(globalObject->vm(), String::fromUTF8(std::span { problem.data(), problem.size() })));
}

// __bao_tls_context(least, most): the number of a new one
JSC_DEFINE_HOST_FUNCTION(tlsContext, (JSGlobalObject*, CallFrame* callFrame))
{
    return JSValue::encode(jsNumber(static_cast<double>(newContext(static_cast<uint16_t>(callFrame->argument(0).asNumber()), static_cast<uint16_t>(callFrame->argument(1).asNumber())))));
}

// __bao_tls_configure(context, part, value): 0, or -1 if the library does not take it
JSC_DEFINE_HOST_FUNCTION(tlsConfigure, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue value = callFrame->argument(2);
    std::string text = value.isNumber() ? std::string() : bytesOf(globalObject, value);
    RETURN_IF_EXCEPTION(scope, { });
    auto* context = find(contexts, callFrame);
    return JSValue::encode(jsNumber(static_cast<double>(context ? setContext(*context, static_cast<int>(callFrame->argument(1).asNumber()), text, numberIn(value)) : 0)));
}

// __bao_tls_of(context, what): 0 its certificate, 1 the issuer of that, 2 the keys of its tickets,
// 3 and 4 its least and most version, 5 the names of its ciphers
JSC_DEFINE_HOST_FUNCTION(tlsOf, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto* context = find(contexts, callFrame);
    if (!context)
        return JSValue::encode(jsUndefined());
    auto* ssl = context->ssl.get();
    auto bytes = [&](const std::string& text) { return JSValue::encode(text.empty() ? jsUndefined() : bytesValue(globalObject, text)); };
    switch (static_cast<int>(callFrame->argument(1).asNumber())) {
    case 0:
        return bytes(derOf(SSL_CTX_get0_certificate(ssl)));
    case 1: {
        finish(*context);
        X509* leaf = SSL_CTX_get0_certificate(ssl);
        STACK_OF(X509)* chain = nullptr;
        if (leaf && SSL_CTX_get0_chain_certs(ssl, &chain))
            for (size_t i = 0; i < sk_X509_num(chain); i++)
                if (X509_check_issued(sk_X509_value(chain, i), leaf) == X509_V_OK)
                    return bytes(derOf(sk_X509_value(chain, i)));
        return bytes(derOf(issuerOf(SSL_CTX_get_cert_store(ssl), leaf).get()));
    }
    case 2: {
        std::string keys(48, '\0');
        SSL_CTX_get_tlsext_ticket_keys(ssl, keys.data(), keys.size());
        return bytes(keys);
    }
    case 3:
        return JSValue::encode(jsNumber(SSL_CTX_get_min_proto_version(ssl)));
    case 4:
        return JSValue::encode(jsNumber(SSL_CTX_get_max_proto_version(ssl)));
    default: {
        std::string names;
        auto* ciphers = SSL_CTX_get_ciphers(ssl);
        for (size_t i = 0; i < sk_SSL_CIPHER_num(ciphers); i++)
            names += std::string(SSL_CIPHER_get_name(sk_SSL_CIPHER_value(ciphers, i))) + ":";
        return JSValue::encode(jsString(globalObject->vm(), String::fromUTF8(names.c_str())));
    }
    }
}

// __bao_tls_open(context, server): the number of a new connection
JSC_DEFINE_HOST_FUNCTION(tlsOpen, (JSGlobalObject*, CallFrame* callFrame))
{
    auto* context = find(contexts, callFrame);
    return JSValue::encode(jsNumber(static_cast<double>(context ? newConnection(*context, callFrame->argument(1).isTrue()) : fail("context"))));
}

// __bao_tls_set(connection, part, value): 0, or -1 if the library does not take it
JSC_DEFINE_HOST_FUNCTION(tlsSet, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue value = callFrame->argument(2);
    std::string text = value.isNumber() ? std::string() : bytesOf(globalObject, value);
    RETURN_IF_EXCEPTION(scope, { });
    auto* connection = find(connections, callFrame);
    return JSValue::encode(jsNumber(static_cast<double>(connection ? setConnection(*connection, static_cast<int>(callFrame->argument(1).asNumber()), text, numberIn(value)) : 0)));
}

// __bao_tls_get(connection, fact, ...)
JSC_DEFINE_HOST_FUNCTION(tlsGet, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto* connection = find(connections, callFrame);
    return JSValue::encode(connection ? fact(globalObject, *connection, callFrame) : jsUndefined());
}

// __bao_tls_step(connection, what, bytes, ask): goes on, with bytes that came (0), or with what is to
// be said (1), or with the end of that (2). Answers [bytes to send, what came, whether the other side
// has ended, what went wrong, events], each event as its kind and two pieces of bytes.
JSC_DEFINE_HOST_FUNCTION(tlsStep, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* connection = find(connections, callFrame);
    // A step within another, from a callback, would change what the library works with.
    if (!connection || connection->globalObject)
        return JSValue::encode(jsUndefined());
    auto* ssl = connection->ssl.get();
    auto* view = dynamicDowncast<JSArrayBufferView>(callFrame->argument(2));
    int what = static_cast<int>(callFrame->argument(1).asNumber());
    std::string said, wrong;
    connection->globalObject = globalObject;
    connection->ask = callFrame->argument(3);
    if (what == 0) {
        if (view && view->byteLength())
            BIO_write_all(connection->in, view->vector(), view->byteLength());
        said = run(*connection, wrong);
    } else if (!connection->broken) {
        ERR_clear_error();
        if (what == 2)
            SSL_shutdown(ssl);
        else if (view) {
            auto* from = static_cast<const uint8_t*>(view->vector());
            for (size_t left = view->byteLength(); left;) {
                int written = SSL_write(ssl, from, static_cast<int>(std::min<size_t>(left, 1 << 30)));
                if (written <= 0) {
                    wrong = libraryProblem();
                    if (wrong.empty())
                        wrong = "closed";
                    break;
                }
                from += written;
                left -= static_cast<size_t>(written);
            }
        }
        ERR_clear_error();
    }
    connection->globalObject = nullptr;
    connection->ask = { };
    std::string send = taken(connection->out);
    auto events = std::exchange(connection->events, { });
    MarkedArgumentBuffer told, out;
    for (auto& event : events) {
        told.append(jsNumber(event.kind));
        told.append(bytesValue(globalObject, event.first));
        told.append(bytesValue(globalObject, event.second));
    }
    out.append(send.empty() ? jsUndefined() : bytesValue(globalObject, send));
    out.append(said.empty() ? jsUndefined() : bytesValue(globalObject, said));
    out.append(jsBoolean(connection->ended));
    out.append(wrong.empty() ? jsUndefined() : JSValue(jsString(vm, String::fromUTF8(std::span { wrong.data(), wrong.size() }))));
    out.append(told.isEmpty() ? jsUndefined() : JSValue(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), told)));
    RETURN_IF_EXCEPTION(scope, { });
    RELEASE_AND_RETURN(scope, JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), out)));
}

// __bao_tls_close(number): forgets a context or a connection. Connections keep what they need of a context.
JSC_DEFINE_HOST_FUNCTION(tlsClose, (JSGlobalObject*, CallFrame* callFrame))
{
    auto id = static_cast<int64_t>(callFrame->argument(0).asNumber());
    if (auto at = connections.find(id); at != connections.end() && !at->second->globalObject)
        connections.erase(at);
    contexts.erase(id);
    return JSValue::encode(jsUndefined());
}

void addTlsFunctions(VM& vm, JSGlobalObject* globalObject)
{
    auto add = [&](ASCIILiteral name, NativeFunction function, unsigned arity) {
        globalObject->putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, name), arity, function,
            ImplementationVisibility::Public, NoIntrinsic, static_cast<unsigned>(PropertyAttribute::DontEnum));
    };
    add("__bao_tls_problem"_s, tlsProblem, 0);
    add("__bao_tls_context"_s, tlsContext, 2);
    add("__bao_tls_configure"_s, tlsConfigure, 3);
    add("__bao_tls_of"_s, tlsOf, 2);
    add("__bao_tls_open"_s, tlsOpen, 2);
    add("__bao_tls_set"_s, tlsSet, 3);
    add("__bao_tls_get"_s, tlsGet, 2);
    add("__bao_tls_step"_s, tlsStep, 4);
    add("__bao_tls_close"_s, tlsClose, 1);
}

} // namespace bao
