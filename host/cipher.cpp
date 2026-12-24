// What crypto.subtle and node:crypto need and the toolchain's crypto package does not offer: old
// or rarely used algorithms. The work is done by the library under that package, AWS-LC, whose
// headers do not come with the toolchain, so the functions are declared here.
#include <cstdint>
#include <cstring>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

extern "C" {
struct evp_cipher_st; struct evp_cipher_ctx_st; struct env_md_st; struct rsa_st; struct bignum_st; struct evp_pkey_st;
struct evp_pkey_ctx_st; struct evp_md_ctx_st; struct ec_key_st; struct ecdsa_sig_st; struct engine_st; struct ec_group_st; struct ec_point_st; struct aes_key_st;
const evp_cipher_st* EVP_get_cipherbyname(const char*);
evp_cipher_ctx_st* EVP_CIPHER_CTX_new();
void EVP_CIPHER_CTX_free(evp_cipher_ctx_st*);
int EVP_CipherInit_ex(evp_cipher_ctx_st*, const evp_cipher_st*, engine_st*, const uint8_t* key, const uint8_t* iv, int encrypt);
int EVP_CipherUpdate(evp_cipher_ctx_st*, uint8_t* out, int* outLength, const uint8_t* in, int inLength);
int EVP_CipherFinal_ex(evp_cipher_ctx_st*, uint8_t* out, int* outLength);
int EVP_CIPHER_CTX_ctrl(evp_cipher_ctx_st*, int command, int argument, void*);
int EVP_CIPHER_CTX_set_padding(evp_cipher_ctx_st*, int);
unsigned EVP_CIPHER_key_length(const evp_cipher_st*);
unsigned EVP_CIPHER_iv_length(const evp_cipher_st*);
const env_md_st* EVP_get_digestbyname(const char*);
size_t EVP_MD_size(const env_md_st*);
int EVP_Digest(const void*, size_t, uint8_t*, unsigned*, const env_md_st*, engine_st*);
uint8_t* HMAC(const env_md_st*, const void* key, size_t, const uint8_t* data, size_t, uint8_t* out, unsigned* outLength);
int PKCS5_PBKDF2_HMAC(const char*, size_t, const uint8_t* salt, size_t, uint32_t iterations, const env_md_st*, size_t keyLength, uint8_t* out);
int HKDF(uint8_t* out, size_t, const env_md_st*, const uint8_t* secret, size_t, const uint8_t* salt, size_t, const uint8_t* info, size_t);
bignum_st* BN_new();
void BN_free(bignum_st*);
bignum_st* BN_bin2bn(const uint8_t*, size_t, bignum_st*);
int BN_bn2bin_padded(uint8_t*, size_t, const bignum_st*);
rsa_st* RSA_new();
void RSA_free(rsa_st*);
int RSA_generate_key_ex(rsa_st*, int bits, const bignum_st* e, void*);
rsa_st* RSA_public_key_from_bytes(const uint8_t*, size_t);
rsa_st* RSA_private_key_from_bytes(const uint8_t*, size_t);
int RSA_private_key_to_bytes(uint8_t**, size_t*, const rsa_st*);
unsigned RSA_size(const rsa_st*);
void OPENSSL_free(void*);
void* OPENSSL_memdup(const void*, size_t);
evp_pkey_st* EVP_PKEY_new();
void EVP_PKEY_free(evp_pkey_st*);
int EVP_PKEY_set1_RSA(evp_pkey_st*, rsa_st*);
evp_pkey_ctx_st* EVP_PKEY_CTX_new(evp_pkey_st*, engine_st*);
void EVP_PKEY_CTX_free(evp_pkey_ctx_st*);
int EVP_PKEY_encrypt_init(evp_pkey_ctx_st*);
int EVP_PKEY_encrypt(evp_pkey_ctx_st*, uint8_t*, size_t*, const uint8_t*, size_t);
int EVP_PKEY_decrypt_init(evp_pkey_ctx_st*);
int EVP_PKEY_decrypt(evp_pkey_ctx_st*, uint8_t*, size_t*, const uint8_t*, size_t);
int EVP_PKEY_CTX_set_rsa_padding(evp_pkey_ctx_st*, int);
int EVP_PKEY_CTX_set_rsa_oaep_md(evp_pkey_ctx_st*, const env_md_st*);
int EVP_PKEY_CTX_set_rsa_mgf1_md(evp_pkey_ctx_st*, const env_md_st*);
int EVP_PKEY_CTX_set0_rsa_oaep_label(evp_pkey_ctx_st*, uint8_t*, size_t);
int EVP_PKEY_CTX_set_rsa_pss_saltlen(evp_pkey_ctx_st*, int);
evp_md_ctx_st* EVP_MD_CTX_new();
void EVP_MD_CTX_free(evp_md_ctx_st*);
int EVP_DigestSignInit(evp_md_ctx_st*, evp_pkey_ctx_st**, const env_md_st*, engine_st*, evp_pkey_st*);
int EVP_DigestSign(evp_md_ctx_st*, uint8_t*, size_t*, const uint8_t*, size_t);
int EVP_DigestVerifyInit(evp_md_ctx_st*, evp_pkey_ctx_st**, const env_md_st*, engine_st*, evp_pkey_st*);
int EVP_DigestVerify(evp_md_ctx_st*, const uint8_t* signature, size_t, const uint8_t*, size_t);
ec_key_st* EC_KEY_new_by_curve_name(int);
void EC_KEY_free(ec_key_st*);
int EC_KEY_generate_key(ec_key_st*);
int EC_KEY_set_private_key(ec_key_st*, const bignum_st*);
int EC_POINT_oct2point(const ec_group_st*, ec_point_st*, const uint8_t*, size_t, void*);
int EC_KEY_check_key(const ec_key_st*);
const ec_group_st* EC_KEY_get0_group(const ec_key_st*);
const ec_point_st* EC_KEY_get0_public_key(const ec_key_st*);
const bignum_st* EC_KEY_get0_private_key(const ec_key_st*);
int EC_KEY_set_public_key(ec_key_st*, const ec_point_st*);
ec_point_st* EC_POINT_new(const ec_group_st*);
void EC_POINT_free(ec_point_st*);
int EC_POINT_mul(const ec_group_st*, ec_point_st*, const bignum_st* n, const ec_point_st* q, const bignum_st* m, void*);
size_t EC_POINT_point2oct(const ec_group_st*, const ec_point_st*, int form, uint8_t*, size_t, void*);
int ECDH_compute_key(void* out, size_t, const ec_point_st*, const ec_key_st*, void* kdf);
ecdsa_sig_st* ECDSA_do_sign(const uint8_t* digest, size_t, const ec_key_st*);
int ECDSA_do_verify(const uint8_t* digest, size_t, const ecdsa_sig_st*, const ec_key_st*);
ecdsa_sig_st* ECDSA_SIG_new();
void ECDSA_SIG_free(ecdsa_sig_st*);
void ECDSA_SIG_get0(const ecdsa_sig_st*, const bignum_st** r, const bignum_st** s);
int ECDSA_SIG_set0(ecdsa_sig_st*, bignum_st* r, bignum_st* s);
void ERR_clear_error();
int AES_set_encrypt_key(const uint8_t*, unsigned bits, aes_key_st*);
int AES_set_decrypt_key(const uint8_t*, unsigned bits, aes_key_st*);
int AES_wrap_key(const aes_key_st*, const uint8_t* iv, uint8_t* out, const uint8_t* in, size_t);
int AES_unwrap_key(const aes_key_st*, const uint8_t* iv, uint8_t* out, const uint8_t* in, size_t);
}

namespace bao {

template<auto free> struct Free {
    template<typename T> void operator()(T* p) const { free(p); }
};
template<typename T, auto free> using Owned = std::unique_ptr<T, Free<free>>;
using Pkey = Owned<evp_pkey_st, EVP_PKEY_free>;
using EcKey = Owned<ec_key_st, EC_KEY_free>;

static const uint8_t* data(const std::string& s) { return reinterpret_cast<const uint8_t*>(s.data()); }
static uint8_t* data(std::string& s) { return reinterpret_cast<uint8_t*>(s.data()); }

static bool cipher(const std::string& name, bool encrypt, bool padding, const std::string& key, const std::string& iv, const std::string& in, std::string& out)
{
    const evp_cipher_st* kind = EVP_get_cipherbyname(name.c_str());
    if (!kind || EVP_CIPHER_key_length(kind) != key.size() || EVP_CIPHER_iv_length(kind) != iv.size())
        return false;
    Owned<evp_cipher_ctx_st, EVP_CIPHER_CTX_free> context(EVP_CIPHER_CTX_new());
    if (!EVP_CipherInit_ex(context.get(), kind, nullptr, data(key), data(iv), encrypt) || !EVP_CIPHER_CTX_set_padding(context.get(), padding))
        return false;
    out.resize(in.size() + 32);
    int first = 0, last = 0;
    if (in.size() > INT32_MAX - 64 || !EVP_CipherUpdate(context.get(), data(out), &first, data(in), static_cast<int>(in.size())) || !EVP_CipherFinal_ex(context.get(), data(out) + first, &last))
        return false;
    out.resize(static_cast<size_t>(first + last));
    return true;
}

// Only the last `bits` of the counter count; EVP counts with all 128.
static bool counter(const std::string& key, std::string iv, unsigned bits, const std::string& in, std::string& out)
{
    std::string name = "aes-" + std::to_string(key.size() * 8) + "-ctr";
    if (iv.size() != 16 || !bits || bits > 128)
        return false;
    // How many blocks there are before those bits wrap around.
    uint64_t blocks = (in.size() + 15) / 16, before = UINT64_MAX;
    if (bits < 64) {
        uint64_t low = 0;
        for (int i = 8; i < 16; i++)
            low = low << 8 | static_cast<uint8_t>(iv[static_cast<size_t>(i)]);
        uint64_t mask = (uint64_t(1) << bits) - 1;
        if (blocks > mask + 1)
            return false;
        before = mask + 1 - (low & mask);
    } else if (bits < 128) {
        uint64_t low = 0;
        for (int i = 8; i < 16; i++)
            low = low << 8 | static_cast<uint8_t>(iv[static_cast<size_t>(i)]);
        bool ones = true; // in the counter's bits above the lowest 64
        for (unsigned bit = 64; bit < bits; bit++)
            ones = ones && (static_cast<uint8_t>(iv[15 - bit / 8]) >> (bit % 8) & 1);
        if (ones && low)
            before = 0 - low;
        else if (ones)
            before = UINT64_MAX;
    }
    if (blocks <= before)
        return cipher(name, true, false, key, iv, in, out);
    std::string rest;
    if (!cipher(name, true, false, key, iv, in.substr(0, before * 16), out))
        return false;
    for (unsigned bit = 0; bit < bits; bit++)
        iv[15 - bit / 8] = static_cast<char>(iv[15 - bit / 8] & ~(1 << (bit % 8)));
    if (!cipher(name, true, false, key, iv, in.substr(before * 16), rest))
        return false;
    out += rest;
    return true;
}

static bool gcm(bool encrypt, size_t tag, const std::string& key, const std::string& iv, const std::string& extra, const std::string& in, std::string& out)
{
    const evp_cipher_st* kind = EVP_get_cipherbyname(("aes-" + std::to_string(key.size() * 8) + "-gcm").c_str());
    if (!kind || iv.empty() || tag > 16 || (!encrypt && in.size() < tag) || in.size() > INT32_MAX - 64 || extra.size() > INT32_MAX)
        return false;
    Owned<evp_cipher_ctx_st, EVP_CIPHER_CTX_free> context(EVP_CIPHER_CTX_new());
    auto* c = context.get();
    size_t n = encrypt ? in.size() : in.size() - tag;
    int size = 0;
    if (!EVP_CipherInit_ex(c, kind, nullptr, nullptr, nullptr, encrypt) || !EVP_CIPHER_CTX_ctrl(c, 0x9, static_cast<int>(iv.size()), nullptr)
        || !EVP_CipherInit_ex(c, nullptr, nullptr, data(key), data(iv), encrypt))
        return false;
    if (!encrypt && !EVP_CIPHER_CTX_ctrl(c, 0x11, static_cast<int>(tag), const_cast<char*>(in.data() + n)))
        return false;
    if (!extra.empty() && !EVP_CipherUpdate(c, nullptr, &size, data(extra), static_cast<int>(extra.size())))
        return false;
    out.resize(n + tag);
    if (n && !EVP_CipherUpdate(c, data(out), &size, data(in), static_cast<int>(n)))
        return false;
    uint8_t none[16];
    if (!EVP_CipherFinal_ex(c, none, &size))
        return false;
    out.resize(encrypt ? n + tag : n);
    return !encrypt || EVP_CIPHER_CTX_ctrl(c, 0x10, static_cast<int>(tag), out.data() + n);
}

static bool wrap(bool encrypt, const std::string& key, const std::string& in, std::string& out)
{
    alignas(16) uint8_t schedule[512]; // an AES_KEY is less than half of this
    auto* aes = reinterpret_cast<aes_key_st*>(schedule);
    unsigned bits = static_cast<unsigned>(key.size() * 8);
    if (encrypt ? AES_set_encrypt_key(data(key), bits, aes) : AES_set_decrypt_key(data(key), bits, aes))
        return false;
    out.resize(in.size() + 8);
    int n = encrypt ? AES_wrap_key(aes, nullptr, data(out), data(in), in.size()) : AES_unwrap_key(aes, nullptr, data(out), data(in), in.size());
    explicit_bzero(schedule, sizeof schedule);
    if (n < 0)
        return false;
    out.resize(static_cast<size_t>(n));
    return true;
}

static Pkey rsaKey(const std::string& der, bool secret)
{
    Owned<rsa_st, RSA_free> rsa(secret ? RSA_private_key_from_bytes(data(der), der.size()) : RSA_public_key_from_bytes(data(der), der.size()));
    Pkey key;
    if (rsa) {
        key.reset(EVP_PKEY_new());
        if (!EVP_PKEY_set1_RSA(key.get(), rsa.get()))
            key.reset();
    }
    return key;
}

static bool rsaCrypt(bool encrypt, const env_md_st* md, int padding, const std::string& der, const std::string& in, const std::string& label, std::string& out)
{
    Pkey key = rsaKey(der, !encrypt);
    if (!key)
        return false;
    Owned<evp_pkey_ctx_st, EVP_PKEY_CTX_free> context(EVP_PKEY_CTX_new(key.get(), nullptr));
    auto* c = context.get();
    if ((encrypt ? EVP_PKEY_encrypt_init(c) : EVP_PKEY_decrypt_init(c)) <= 0 || EVP_PKEY_CTX_set_rsa_padding(c, padding) <= 0)
        return false;
    if (padding == 4) {
        if (EVP_PKEY_CTX_set_rsa_oaep_md(c, md) <= 0 || EVP_PKEY_CTX_set_rsa_mgf1_md(c, md) <= 0)
            return false;
        if (!label.empty() && EVP_PKEY_CTX_set0_rsa_oaep_label(c, static_cast<uint8_t*>(OPENSSL_memdup(label.data(), label.size())), label.size()) <= 0)
            return false;
    }
    size_t n = 0;
    auto run = encrypt ? EVP_PKEY_encrypt : EVP_PKEY_decrypt;
    if (run(c, nullptr, &n, data(in), in.size()) <= 0)
        return false;
    out.resize(n);
    if (run(c, data(out), &n, data(in), in.size()) <= 0)
        return false;
    out.resize(n);
    return true;
}

// `salt` is less than 0 for PKCS #1 v1.5.
static int rsaSignature(bool sign, const env_md_st* md, int salt, const std::string& der, const std::string& message, const std::string& signature, std::string& out)
{
    Pkey key = rsaKey(der, sign);
    if (!key)
        return -1;
    Owned<evp_md_ctx_st, EVP_MD_CTX_free> context(EVP_MD_CTX_new());
    evp_pkey_ctx_st* c = nullptr;
    if ((sign ? EVP_DigestSignInit(context.get(), &c, md, nullptr, key.get()) : EVP_DigestVerifyInit(context.get(), &c, md, nullptr, key.get())) <= 0)
        return -1;
    if (salt >= 0 && (EVP_PKEY_CTX_set_rsa_padding(c, 6) <= 0 || EVP_PKEY_CTX_set_rsa_pss_saltlen(c, salt) <= 0))
        return -1;
    if (!sign)
        return EVP_DigestVerify(context.get(), data(signature), signature.size(), data(message), message.size()) == 1;
    size_t n = 0;
    if (EVP_DigestSign(context.get(), nullptr, &n, data(message), message.size()) <= 0)
        return -1;
    out.resize(n);
    if (EVP_DigestSign(context.get(), data(out), &n, data(message), message.size()) <= 0)
        return -1;
    out.resize(n);
    return 1;
}

static EcKey ecKey(int curve, const std::string* secret, const std::string* point)
{
    EcKey key(EC_KEY_new_by_curve_name(curve));
    if (key && secret) {
        const ec_group_st* group = EC_KEY_get0_group(key.get());
        Owned<ec_point_st, EC_POINT_free> own(EC_POINT_new(group));
        Owned<bignum_st, BN_free> number(BN_bin2bn(data(*secret), secret->size(), nullptr));
        if (!EC_KEY_set_private_key(key.get(), number.get()) || !EC_POINT_mul(group, own.get(), EC_KEY_get0_private_key(key.get()), nullptr, nullptr, nullptr)
            || !EC_KEY_set_public_key(key.get(), own.get()))
            key.reset();
    }
    if (key && point) {
        const ec_group_st* group = EC_KEY_get0_group(key.get());
        Owned<ec_point_st, EC_POINT_free> own(EC_POINT_new(group));
        if (!EC_POINT_oct2point(group, own.get(), data(*point), point->size(), nullptr) || !EC_KEY_set_public_key(key.get(), own.get()) || !EC_KEY_check_key(key.get()))
            key.reset();
    }
    return key;
}

// -1: it failed; else `out` has the answer.
int64_t cipherCall(const std::string& head, const std::string& body, std::string& out)
{
    std::vector<std::string> words, a;
    for (size_t at = 0; at < head.size();) {
        size_t end = std::min(head.find('\0', at), head.size());
        words.push_back(head.substr(at, end - at));
        at = end + 1;
    }
    for (size_t at = 0; at + 4 <= body.size();) {
        uint32_t n;
        memcpy(&n, body.data() + at, 4);
        a.push_back(body.substr(at + 4, n));
        at += 4 + size_t(n);
    }
    words.resize(std::max<size_t>(words.size(), 5));
    a.resize(std::max<size_t>(a.size(), 5));
    const std::string &op = words[0], &name = words[1];
    auto number = [&](size_t i) { return atoi(words[i].c_str()); };
    const env_md_st* md = EVP_get_digestbyname(name.c_str());
    ERR_clear_error();
    auto verdict = [&](bool ok) { return ok ? 0 : -1; };

    if (op == "@cipher")
        return verdict(cipher(name, number(2), number(3), a[0], a[1], a[2], out));
    if (op == "@counter")
        return verdict(counter(a[0], a[1], static_cast<unsigned>(number(2)), a[2], out));
    if (op == "@seal" || op == "@open")
        return verdict(gcm(op == "@seal", static_cast<size_t>(number(2)), a[0], a[1], a[2], a[3], out));
    if (op == "@wrap" || op == "@unwrap")
        return verdict(wrap(op == "@wrap", a[0], a[1], out));

    if (op.starts_with("@ec-")) {
        int curve = name == "P-521" ? 716 : name == "secp256k1" ? 714 : name == "P-384" ? 715 : name == "P-256" ? 415 : 0;
        size_t size = name == "P-521" ? 66 : name == "P-384" ? 48 : 32;
        if (!curve)
            return -1;
        if (op == "@ec-generate") {
            EcKey key(EC_KEY_new_by_curve_name(curve));
            out.resize(size);
            return verdict(EC_KEY_generate_key(key.get()) && BN_bn2bin_padded(data(out), size, EC_KEY_get0_private_key(key.get())));
        }
        if (op == "@ec-check")
            return verdict(ecKey(curve, nullptr, &a[0]) != nullptr);
        if (op == "@ec-expand") { // a compressed point
            EcKey key = ecKey(curve, nullptr, &a[0]);
            out.resize(1 + 2 * size);
            return verdict(key && EC_POINT_point2oct(EC_KEY_get0_group(key.get()), EC_KEY_get0_public_key(key.get()), 4, data(out), out.size(), nullptr) == out.size());
        }
        if (op == "@ec-verify") {
            EcKey key = ecKey(curve, nullptr, &a[0]);
            const env_md_st* hash = EVP_get_digestbyname(words[2].c_str());
            uint8_t digest[64];
            unsigned n = 0;
            if (!key || !hash || !EVP_Digest(a[1].data(), a[1].size(), digest, &n, hash, nullptr))
                return -1;
            out.assign(1, '\0');
            if (a[2].size() != 2 * size)
                return 0;
            Owned<ecdsa_sig_st, ECDSA_SIG_free> signature(ECDSA_SIG_new());
            ECDSA_SIG_set0(signature.get(), BN_bin2bn(data(a[2]), size, nullptr), BN_bin2bn(data(a[2]) + size, size, nullptr));
            out[0] = ECDSA_do_verify(digest, n, signature.get(), key.get()) == 1;
            return 0;
        }
        EcKey key = ecKey(curve, &a[0], nullptr);
        if (!key)
            return -1;
        const ec_group_st* group = EC_KEY_get0_group(key.get());
        if (op == "@ec-public") {
            out.resize(1 + 2 * size);
            return verdict(EC_POINT_point2oct(group, EC_KEY_get0_public_key(key.get()), 4, data(out), out.size(), nullptr) == out.size());
        }
        if (op == "@ec-agree") {
            EcKey other = ecKey(curve, nullptr, &a[1]);
            out.resize(size);
            return verdict(other && ECDH_compute_key(out.data(), size, EC_KEY_get0_public_key(other.get()), key.get(), nullptr) == static_cast<int>(size));
        }
        if (op == "@ec-sign") {
            const env_md_st* hash = EVP_get_digestbyname(words[2].c_str());
            uint8_t digest[64];
            unsigned n = 0;
            if (!hash || !EVP_Digest(a[1].data(), a[1].size(), digest, &n, hash, nullptr))
                return -1;
            Owned<ecdsa_sig_st, ECDSA_SIG_free> signature(ECDSA_do_sign(digest, n, key.get()));
            if (!signature)
                return -1;
            const bignum_st *r, *s;
            ECDSA_SIG_get0(signature.get(), &r, &s);
            out.resize(2 * size);
            return verdict(BN_bn2bin_padded(data(out), size, r) && BN_bn2bin_padded(data(out) + size, size, s));
        }
        return -1;
    }

    if (op == "@rsa-generate") {
        Owned<rsa_st, RSA_free> rsa(RSA_new());
        Owned<bignum_st, BN_free> e(BN_bin2bn(data(a[0]), a[0].size(), nullptr));
        uint8_t* der = nullptr;
        size_t n = 0;
        if (!RSA_generate_key_ex(rsa.get(), number(2), e.get(), nullptr) || !RSA_private_key_to_bytes(&der, &n, rsa.get()))
            return -1;
        out.assign(reinterpret_cast<char*>(der), n);
        OPENSSL_free(der);
        return 0;
    }
    if (op == "@rsa-encrypt" || op == "@rsa-decrypt")
        return verdict((md || number(2) != 4) && rsaCrypt(op == "@rsa-encrypt", md, number(2), a[0], a[1], a[2], out));

    if (!md)
        return -1;
    if (op == "@rsa-sign")
        return verdict(rsaSignature(true, md, number(2), a[0], a[1], a[2], out) == 1);
    if (op == "@rsa-verify") {
        int ok = rsaSignature(false, md, number(2), a[0], a[1], a[2], out);
        out.assign(1, static_cast<char>(ok == 1));
        return ok < 0 ? -1 : 0;
    }
    if (op == "@hash" || op == "@hmac") {
        unsigned n = 0;
        out.resize(EVP_MD_size(md));
        return verdict(op == "@hash" ? EVP_Digest(a[0].data(), a[0].size(), data(out), &n, md, nullptr) == 1 : HMAC(md, a[0].data(), a[0].size(), data(a[1]), a[1].size(), data(out), &n) != nullptr);
    }
    out.resize(static_cast<size_t>(std::max(0, number(2))));
    if (op == "@pbkdf2")
        return verdict(PKCS5_PBKDF2_HMAC(a[0].data(), a[0].size(), data(a[1]), a[1].size(), static_cast<uint32_t>(strtoul(words[3].c_str(), nullptr, 10)), md, out.size(), data(out)));
    if (op == "@hkdf")
        return verdict(HKDF(data(out), out.size(), md, data(a[0]), a[0].size(), data(a[1]), a[1].size(), data(a[2]), a[2].size()));
    return -1;
}

} // namespace bao
