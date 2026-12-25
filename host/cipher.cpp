// What crypto.subtle and node:crypto need and the toolchain's crypto package does not offer: old
// or rarely used algorithms. The work is done by the library under that package, AWS-LC, whose
// headers do not come with the toolchain, so the functions are declared here.
#include <cstdint>
#include <cstring>
#include <memory>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

extern "C" {
struct evp_cipher_st; struct evp_cipher_ctx_st; struct env_md_st; struct rsa_st; struct bignum_st; struct evp_pkey_st;
struct evp_pkey_ctx_st; struct evp_md_ctx_st; struct ec_key_st; struct ecdsa_sig_st; struct engine_st; struct ec_group_st; struct ec_point_st; struct aes_key_st;
struct dsa_st; struct dsa_sig_st; struct pkcs12_st; struct x509_st; struct stack_st;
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
struct hmac_ctx_st;
hmac_ctx_st* HMAC_CTX_new();
void HMAC_CTX_free(hmac_ctx_st*);
int HMAC_Init_ex(hmac_ctx_st*, const void* key, size_t, const env_md_st*, engine_st*);
int HMAC_Update(hmac_ctx_st*, const uint8_t*, size_t);
int HMAC_Final(hmac_ctx_st*, uint8_t*, unsigned*);
int EVP_DigestInit_ex(evp_md_ctx_st*, const env_md_st*, engine_st*);
int EVP_DigestUpdate(evp_md_ctx_st*, const void*, size_t);
int EVP_DigestFinal_ex(evp_md_ctx_st*, uint8_t*, unsigned*);
int EVP_DigestFinalXOF(evp_md_ctx_st*, uint8_t*, size_t);
int EVP_MD_CTX_copy_ex(evp_md_ctx_st*, const evp_md_ctx_st*);
uint32_t EVP_MD_flags(const env_md_st*);
uint32_t EVP_CIPHER_mode(const evp_cipher_st*);
unsigned EVP_CIPHER_block_size(const evp_cipher_st*);
int EVP_CIPHER_nid(const evp_cipher_st*);
int RSA_private_encrypt(size_t, const uint8_t* from, uint8_t* to, rsa_st*, int padding);
int RSA_public_decrypt(size_t, const uint8_t* from, uint8_t* to, rsa_st*, int padding);
struct bignum_ctx;
bignum_ctx* BN_CTX_new();
void BN_CTX_free(bignum_ctx*);
int BN_mod_exp(bignum_st*, const bignum_st* base, const bignum_st* exponent, const bignum_st* modulus, bignum_ctx*);
unsigned BN_num_bytes(const bignum_st*);
int BN_is_zero(const bignum_st*);
int BN_generate_prime_ex(bignum_st*, int bits, int safe, const bignum_st* add, const bignum_st* rem, void*);
int BN_is_prime_ex(const bignum_st*, int checks, bignum_ctx*, void*);
bignum_st* BN_copy(bignum_st*, const bignum_st*);
int BN_rand(bignum_st*, int bits, int top, int bottom);
uint64_t BN_mod_word(const bignum_st*, uint64_t);
int BN_add_word(bignum_st*, uint64_t);
int BN_sub_word(bignum_st*, uint64_t);
int BN_rshift1(bignum_st*, const bignum_st*);
int BN_is_one(const bignum_st*);
int BN_set_word(bignum_st*, uint64_t);
unsigned BN_num_bits(const bignum_st*);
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
void AES_decrypt(const uint8_t* in, uint8_t* out, const aes_key_st*);
void AES_encrypt(const uint8_t* in, uint8_t* out, const aes_key_st*);
int AES_set_encrypt_key(const uint8_t*, unsigned bits, aes_key_st*);
int AES_set_decrypt_key(const uint8_t*, unsigned bits, aes_key_st*);
struct evp_aead_st; struct evp_aead_ctx_st;
const evp_aead_st* EVP_aead_chacha20_poly1305();
evp_aead_ctx_st* EVP_AEAD_CTX_new(const evp_aead_st*, const uint8_t* key, size_t, size_t tagLength);
void EVP_AEAD_CTX_free(evp_aead_ctx_st*);
int EVP_AEAD_CTX_seal(const evp_aead_ctx_st*, uint8_t* out, size_t* outLength, size_t most, const uint8_t* nonce, size_t, const uint8_t* in, size_t, const uint8_t* extra, size_t);
int EVP_AEAD_CTX_open(const evp_aead_ctx_st*, uint8_t* out, size_t* outLength, size_t most, const uint8_t* nonce, size_t, const uint8_t* in, size_t, const uint8_t* extra, size_t);
int ml_dsa_44_keypair_internal(uint8_t* open, uint8_t* secret, const uint8_t* seed);
int ml_dsa_65_keypair_internal(uint8_t* open, uint8_t* secret, const uint8_t* seed);
int ml_dsa_87_keypair_internal(uint8_t* open, uint8_t* secret, const uint8_t* seed);
int ml_dsa_44_sign(const uint8_t* secret, uint8_t* signature, size_t*, const uint8_t*, size_t, const uint8_t* context, size_t);
int ml_dsa_65_sign(const uint8_t* secret, uint8_t* signature, size_t*, const uint8_t*, size_t, const uint8_t* context, size_t);
int ml_dsa_87_sign(const uint8_t* secret, uint8_t* signature, size_t*, const uint8_t*, size_t, const uint8_t* context, size_t);
int ml_dsa_44_verify(const uint8_t* open, const uint8_t* signature, size_t, const uint8_t*, size_t, const uint8_t* context, size_t);
int ml_dsa_65_verify(const uint8_t* open, const uint8_t* signature, size_t, const uint8_t*, size_t, const uint8_t* context, size_t);
int ml_dsa_87_verify(const uint8_t* open, const uint8_t* signature, size_t, const uint8_t*, size_t, const uint8_t* context, size_t);
int OBJ_sn2nid(const char*);
evp_pkey_ctx_st* EVP_PKEY_CTX_new_id(int, engine_st*);
int EVP_PKEY_CTX_kem_set_params(evp_pkey_ctx_st*, int);
int EVP_PKEY_keygen_init(evp_pkey_ctx_st*);
int EVP_PKEY_keygen_deterministic(evp_pkey_ctx_st*, evp_pkey_st**, const uint8_t* seed, size_t*);
int EVP_PKEY_get_raw_public_key(const evp_pkey_st*, uint8_t*, size_t*);
evp_pkey_st* EVP_PKEY_kem_new_raw_public_key(int, const uint8_t*, size_t);
int EVP_PKEY_encapsulate(evp_pkey_ctx_st*, uint8_t* text, size_t*, uint8_t* secret, size_t*);
int EVP_PKEY_decapsulate(evp_pkey_ctx_st*, uint8_t* secret, size_t*, const uint8_t* text, size_t);
dsa_st* DSA_new();
int BN_gcd(bignum_st*, const bignum_st*, const bignum_st*, bignum_ctx*);
int BN_nnmod(bignum_st*, const bignum_st*, const bignum_st*, bignum_ctx*);
int BN_sub(bignum_st*, const bignum_st*, const bignum_st*);
int BN_add(bignum_st*, const bignum_st*, const bignum_st*);
int BN_is_odd(const bignum_st*);
void DSA_free(dsa_st*);
int DSA_set0_pqg(dsa_st*, bignum_st* p, bignum_st* q, bignum_st* g);
int DSA_set0_key(dsa_st*, bignum_st* open, bignum_st* secret);
void DSA_get0_pqg(const dsa_st*, const bignum_st** p, const bignum_st** q, const bignum_st** g);
void DSA_get0_key(const dsa_st*, const bignum_st** open, const bignum_st** secret);
int DSA_generate_key(dsa_st*);
dsa_sig_st* DSA_do_sign(const uint8_t* digest, size_t, const dsa_st*);
int DSA_do_verify(const uint8_t* digest, size_t, const dsa_sig_st*, const dsa_st*);
dsa_sig_st* DSA_SIG_new();
void DSA_SIG_free(dsa_sig_st*);
void DSA_SIG_get0(const dsa_sig_st*, const bignum_st** r, const bignum_st** s);
int DSA_SIG_set0(dsa_sig_st*, bignum_st* r, bignum_st* s);
evp_pkey_ctx_st* EVP_PKEY_CTX_new_id(int, engine_st*);
int EVP_PKEY_paramgen_init(evp_pkey_ctx_st*);
int EVP_PKEY_paramgen(evp_pkey_ctx_st*, evp_pkey_st**);
int EVP_PKEY_CTX_set_dsa_paramgen_bits(evp_pkey_ctx_st*, int);
int EVP_PKEY_CTX_set_dsa_paramgen_q_bits(evp_pkey_ctx_st*, int);
dsa_st* EVP_PKEY_get0_DSA(const evp_pkey_st*);
pkcs12_st* d2i_PKCS12(pkcs12_st**, const uint8_t**, size_t);
void PKCS12_free(pkcs12_st*);
int PKCS12_verify_mac(const pkcs12_st*, const char*, int);
int PKCS12_parse(const pkcs12_st*, const char*, evp_pkey_st**, x509_st**, stack_st**);
void X509_free(x509_st*);
int i2d_X509(x509_st*, uint8_t**);
size_t OPENSSL_sk_num(const stack_st*);
void* OPENSSL_sk_value(const stack_st*, size_t);
void OPENSSL_sk_free(stack_st*);
void CBB_zero(void*);
int CBB_init(void*, size_t);
int CBB_finish(void*, uint8_t**, size_t*);
void CBB_cleanup(void*);
int EVP_marshal_private_key(void*, const evp_pkey_st*);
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

static bool rsaCrypt(bool encrypt, const env_md_st* md, const env_md_st* mask, int padding, const std::string& der, const std::string& in, const std::string& label, std::string& out)
{
    Pkey key = rsaKey(der, !encrypt);
    if (!key)
        return false;
    Owned<evp_pkey_ctx_st, EVP_PKEY_CTX_free> context(EVP_PKEY_CTX_new(key.get(), nullptr));
    auto* c = context.get();
    if ((encrypt ? EVP_PKEY_encrypt_init(c) : EVP_PKEY_decrypt_init(c)) <= 0 || EVP_PKEY_CTX_set_rsa_padding(c, padding) <= 0)
        return false;
    if (padding == 4) {
        if (EVP_PKEY_CTX_set_rsa_oaep_md(c, md) <= 0 || EVP_PKEY_CTX_set_rsa_mgf1_md(c, mask ? mask : md) <= 0)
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

// `salt` is -1 for PKCS #1 v1.5, and -2 for the longest one, or whichever a signature has.
static int rsaSignature(bool sign, const env_md_st* md, const env_md_st* mask, int salt, const std::string& der, const std::string& message, const std::string& signature, std::string& out)
{
    Pkey key = rsaKey(der, sign);
    if (!key)
        return -1;
    Owned<evp_md_ctx_st, EVP_MD_CTX_free> context(EVP_MD_CTX_new());
    evp_pkey_ctx_st* c = nullptr;
    if ((sign ? EVP_DigestSignInit(context.get(), &c, md, nullptr, key.get()) : EVP_DigestVerifyInit(context.get(), &c, md, nullptr, key.get())) <= 0)
        return -1;
    if (salt != -1 && (EVP_PKEY_CTX_set_rsa_padding(c, 6) <= 0 || EVP_PKEY_CTX_set_rsa_pss_saltlen(c, salt) <= 0 || (mask && EVP_PKEY_CTX_set_rsa_mgf1_md(c, mask) <= 0)))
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

// ---- A hash, an HMAC or a cipher that gets its input piece by piece. JavaScript has its number,
// and frees it when the object goes away (js/node/crypto.js).
struct Stream {
    const env_md_st* md = nullptr;
    size_t length = 0; // of the hash, or of the tag
    Owned<evp_md_ctx_st, EVP_MD_CTX_free> hash;
    Owned<hmac_ctx_st, HMAC_CTX_free> mac;
    Owned<evp_cipher_ctx_st, EVP_CIPHER_CTX_free> cipher;
    bool encrypts = false, sealed = false;
};
static thread_local std::unordered_map<int, Stream> streams;
static thread_local int lastStream = 0;

static bool startCipher(Stream& s, const std::string& name, const std::string& key, const std::string& iv)
{
    const evp_cipher_st* kind = EVP_get_cipherbyname(name.c_str());
    if (!kind)
        return false;
    s.cipher.reset(EVP_CIPHER_CTX_new());
    auto* c = s.cipher.get();
    s.sealed = s.length > 0;
    if (!EVP_CipherInit_ex(c, kind, nullptr, nullptr, nullptr, s.encrypts))
        return false;
    if (EVP_CIPHER_key_length(kind) != key.size() || (s.sealed ? iv.empty() || !EVP_CIPHER_CTX_ctrl(c, 0x9, static_cast<int>(iv.size()), nullptr) : EVP_CIPHER_iv_length(kind) != iv.size()))
        return false;
    return EVP_CipherInit_ex(c, nullptr, nullptr, data(key), data(iv), s.encrypts);
}

static bool streamCall(const std::string& op, const std::string& name, int first, int second, const std::vector<std::string>& a, std::string& out)
{
    if (op == "@s-hash" || op == "@s-mac" || op == "@s-cipher") {
        Stream s;
        s.md = EVP_get_digestbyname(name.c_str());
        if (op == "@s-cipher") {
            s.encrypts = first;
            s.length = static_cast<size_t>(second);
            if (!startCipher(s, name, a[0], a[1]))
                return false;
        } else if (!s.md)
            return false;
        else if (op == "@s-mac") {
            s.length = EVP_MD_size(s.md);
            s.mac.reset(HMAC_CTX_new());
            if (!HMAC_Init_ex(s.mac.get(), a[0].data(), a[0].size(), s.md, nullptr))
                return false;
        } else {
            s.length = first < 0 ? EVP_MD_size(s.md) : static_cast<size_t>(first);
            if (s.length != EVP_MD_size(s.md) && !(EVP_MD_flags(s.md) & 4)) // EVP_MD_FLAG_XOF
                return false;
            s.hash.reset(EVP_MD_CTX_new());
            if (!EVP_DigestInit_ex(s.hash.get(), s.md, nullptr))
                return false;
        }
        streams[++lastStream] = std::move(s);
        out = std::to_string(lastStream);
        return true;
    }
    auto at = streams.find(atoi(name.c_str()));
    if (at == streams.end())
        return false;
    Stream& s = at->second;
    const std::string& in = a[0];
    if (op == "@s-free") {
        streams.erase(at);
        return true;
    }
    if (op == "@s-copy") {
        Stream other;
        other.md = s.md;
        other.length = first < 0 ? s.length : static_cast<size_t>(first);
        other.hash.reset(EVP_MD_CTX_new());
        if (!s.hash || !EVP_MD_CTX_copy_ex(other.hash.get(), s.hash.get()))
            return false;
        streams[++lastStream] = std::move(other); // `s` is not valid from here on
        out = std::to_string(lastStream);
        return true;
    }
    if (op == "@s-add") {
        if (s.hash)
            return EVP_DigestUpdate(s.hash.get(), in.data(), in.size());
        if (s.mac)
            return HMAC_Update(s.mac.get(), data(in), in.size());
        if (in.size() > INT32_MAX - 64)
            return false;
        out.resize(in.size() + 32);
        int n = 0;
        if (!EVP_CipherUpdate(s.cipher.get(), data(out), &n, data(in), static_cast<int>(in.size())))
            return false;
        out.resize(static_cast<size_t>(n));
        return true;
    }
    if (op == "@s-end") {
        unsigned n = 0;
        out.resize(s.cipher ? 32 : std::max<size_t>(s.length, 64));
        if (s.hash) {
            bool ok = EVP_MD_flags(s.md) & 4 ? EVP_DigestFinalXOF(s.hash.get(), data(out), s.length) : EVP_DigestFinal_ex(s.hash.get(), data(out), &n);
            out.resize(s.length);
            return ok;
        }
        if (s.mac) {
            bool ok = HMAC_Final(s.mac.get(), data(out), &n);
            out.resize(n);
            return ok;
        }
        int last = 0;
        if (!EVP_CipherFinal_ex(s.cipher.get(), data(out), &last))
            return false;
        out.resize(static_cast<size_t>(last));
        if (s.sealed && s.encrypts) { // the tag comes after what is left
            out.resize(static_cast<size_t>(last) + 16);
            if (!EVP_CIPHER_CTX_ctrl(s.cipher.get(), 0x10, static_cast<int>(s.length), out.data() + last))
                return false;
            out.resize(static_cast<size_t>(last) + s.length);
        }
        return true;
    }
    if (!s.cipher)
        return false;
    if (op == "@s-extra") {
        int n = 0;
        return s.sealed && in.size() <= INT32_MAX && EVP_CipherUpdate(s.cipher.get(), nullptr, &n, data(in), static_cast<int>(in.size()));
    }
    if (op == "@s-tag")
        return s.sealed && !s.encrypts && EVP_CIPHER_CTX_ctrl(s.cipher.get(), 0x11, static_cast<int>(in.size()), const_cast<char*>(in.data()));
    if (op == "@s-padding")
        return EVP_CIPHER_CTX_set_padding(s.cipher.get(), first);
    return false;
}

using Number = Owned<bignum_st, BN_free>;
static Number numberOf(const std::string& bytes) { return Number(BN_bin2bn(data(bytes), bytes.size(), nullptr)); }
static bool answerNumber(const bignum_st* n, std::string& out)
{
    out.resize(BN_num_bytes(n));
    return BN_bn2bin_padded(data(out), out.size(), n);
}

// A prime p for which q = (p - 1) / 2 is one too, and p % step == rest. The library looks for q
// and then tries p, which takes minutes; here a sieve drops what has a small factor in either.
static bool safePrime(bignum_st* p, int bits, uint64_t step, uint64_t rest)
{
    static const std::vector<uint32_t> small = [] {
        std::vector<uint32_t> out;
        std::vector<bool> crossed(65536);
        for (uint32_t i = 3; i < crossed.size(); i += 2) {
            if (crossed[i])
                continue;
            out.push_back(i);
            for (uint64_t k = uint64_t(i) * i; k < crossed.size(); k += 2 * i)
                crossed[k] = true;
        }
        return out;
    }();
    constexpr size_t span = 1 << 16;
    Owned<bignum_ctx, BN_CTX_free> context(BN_CTX_new());
    Number start(BN_new()), q(BN_new()), less(BN_new()), two(BN_new()), power(BN_new());
    BN_set_word(two.get(), 2);
    auto passes = [&](const bignum_st* n, bignum_st* below) { // Fermat's test, which is quick
        return BN_copy(below, n) && BN_sub_word(below, 1) && BN_mod_exp(power.get(), two.get(), below, n, context.get()) && BN_is_one(power.get());
    };
    while (true) {
        if (!BN_rand(start.get(), bits, 1, 1)) // the two highest bits are set
            return false;
        uint64_t now = BN_mod_word(start.get(), step);
        if (!BN_add_word(start.get(), (rest + step - now) % step))
            return false;
        std::vector<bool> crossed(span); // [i]: start + i * step has a small factor, or its half has
        for (uint32_t prime : small) {
            uint64_t first = BN_mod_word(start.get(), prime), by = step % prime;
            if (!by) {
                if (first <= 1)
                    return false; // there is none
                continue;
            }
            uint64_t inverse = 1; // of `by`, by Fermat
            for (uint64_t base = by, e = prime - 2; e; e >>= 1, base = base * base % prime)
                if (e & 1)
                    inverse = inverse * base % prime;
            for (uint64_t bad : { uint64_t(0), uint64_t(1) }) // p % prime == 1 is q % prime == 0
                for (uint64_t i = (bad + prime - first) % prime * inverse % prime; i < span; i += prime)
                    crossed[i] = true;
        }
        for (size_t i = 0; i < span; i++) {
            if (crossed[i])
                continue;
            if (!BN_copy(p, start.get()) || !BN_add_word(p, i * step) || !BN_rshift1(q.get(), p))
                return false;
            if (BN_num_bits(p) != static_cast<unsigned>(bits))
                break;
            if (passes(q.get(), less.get()) && passes(p, less.get()) && BN_is_prime_ex(q.get(), 64, context.get(), nullptr) == 1 && BN_is_prime_ex(p, 64, context.get(), nullptr) == 1)
                return true;
        }
    }
}

// A prime p with p % step == rest, for any step. The library's own search never ends for some.
static bool primeWith(bignum_st* p, int bits, bool safe, const bignum_st* step, const bignum_st* rest)
{
    Owned<bignum_ctx, BN_CTX_free> context(BN_CTX_new());
    Number over(BN_new()), half(BN_new());
    if (!BN_gcd(over.get(), step, rest, context.get()) || !BN_is_one(over.get()))
        return false; // all such numbers have a factor
    // Enough to find one if there is any: of numbers with n bits, one in 0.7 n is a prime.
    for (int64_t left = 10000 + int64_t(bits) * bits * (safe ? 16 : 1); left > 0;) {
        if (!BN_rand(p, bits, 0, 0) || !BN_nnmod(over.get(), p, step, context.get()) || !BN_sub(p, p, over.get()) || !BN_add(p, p, rest))
            return false;
        for (int i = 0; i < 64 && left > 0; i++, left--, BN_add(p, p, step)) {
            int size = static_cast<int>(BN_num_bits(p));
            if (size > bits)
                break;
            if (size == bits && BN_is_odd(p) && BN_is_prime_ex(p, 64, context.get(), nullptr) == 1
                && (!safe || (BN_rshift1(half.get(), p) && BN_is_prime_ex(half.get(), 64, context.get(), nullptr) == 1)))
                return true;
        }
    }
    return false;
}

static void addPart(std::string& out, const uint8_t* bytes, size_t n)
{
    uint32_t size = static_cast<uint32_t>(n);
    out.append(reinterpret_cast<char*>(&size), 4).append(reinterpret_cast<const char*>(bytes), n);
}
static bool addNumber(std::string& out, const bignum_st* n)
{
    std::string bytes;
    bool ok = answerNumber(n, bytes);
    addPart(out, data(bytes), bytes.size());
    return ok;
}

using Dsa = Owned<dsa_st, DSA_free>;
// p, q, g, the public number, and the secret one if there is one
static Dsa dsaKey(const std::vector<std::string>& a)
{
    Dsa key(DSA_new());
    DSA_set0_pqg(key.get(), numberOf(a[0]).release(), numberOf(a[1]).release(), numberOf(a[2]).release());
    DSA_set0_key(key.get(), numberOf(a[3]).release(), a[4].empty() ? nullptr : numberOf(a[4]).release());
    return key;
}
static bool dsaCall(const std::string& op, const env_md_st* md, int bits, int divisor, const std::vector<std::string>& a, std::string& out)
{
    if (op == "@dsa-generate") {
        Owned<evp_pkey_ctx_st, EVP_PKEY_CTX_free> context(EVP_PKEY_CTX_new_id(116, nullptr));
        evp_pkey_st* made = nullptr;
        if (EVP_PKEY_paramgen_init(context.get()) <= 0 || EVP_PKEY_CTX_set_dsa_paramgen_bits(context.get(), bits) <= 0
            || (divisor > 0 && EVP_PKEY_CTX_set_dsa_paramgen_q_bits(context.get(), divisor) <= 0) || EVP_PKEY_paramgen(context.get(), &made) <= 0)
            return false;
        Pkey owner(made);
        dsa_st* key = EVP_PKEY_get0_DSA(made);
        if (!key || !DSA_generate_key(key))
            return false;
        const bignum_st *p, *q, *g, *open, *secret;
        DSA_get0_pqg(key, &p, &q, &g);
        DSA_get0_key(key, &open, &secret);
        return addNumber(out, p) && addNumber(out, q) && addNumber(out, g) && addNumber(out, open) && addNumber(out, secret);
    }
    Dsa key = dsaKey(a);
    uint8_t digest[64];
    unsigned n = 0;
    size_t size = a[1].size();
    if (!md || !EVP_Digest(a[5].data(), a[5].size(), digest, &n, md, nullptr))
        return false;
    if (op == "@dsa-sign") {
        Owned<dsa_sig_st, DSA_SIG_free> signature(DSA_do_sign(digest, n, key.get()));
        if (!signature)
            return false;
        const bignum_st *r, *s;
        DSA_SIG_get0(signature.get(), &r, &s);
        out.resize(2 * size);
        return BN_bn2bin_padded(data(out), size, r) && BN_bn2bin_padded(data(out) + size, size, s);
    }
    out.assign(1, '\0');
    if (a[6].size() != 2 * size)
        return true;
    Owned<dsa_sig_st, DSA_SIG_free> signature(DSA_SIG_new());
    DSA_SIG_set0(signature.get(), BN_bin2bn(data(a[6]), size, nullptr), BN_bin2bn(data(a[6]) + size, size, nullptr));
    out[0] = DSA_do_verify(digest, n, signature.get(), key.get()) == 1;
    return true;
}

// What a PKCS #12 file has: the key as PKCS #8, its certificate, and the other certificates, each
// empty if it is not there. If that fails: one byte that says why.
static void openBundle(const std::string& bundle, const char* password, std::string& out)
{
    const uint8_t* at = data(bundle);
    Owned<pkcs12_st, PKCS12_free> file(d2i_PKCS12(nullptr, &at, bundle.size()));
    if (!file)
        return void(out = "1");
    if (!PKCS12_verify_mac(file.get(), password, password ? static_cast<int>(strlen(password)) : 0) && !(!password && PKCS12_verify_mac(file.get(), "", 0)))
        return void(out = "2");
    evp_pkey_st* key = nullptr;
    x509_st* own = nullptr;
    stack_st* others = nullptr;
    bool ok = PKCS12_parse(file.get(), password, &key, &own, &others);
    auto add = [&](x509_st* certificate) {
        uint8_t* der = nullptr;
        int n = certificate ? i2d_X509(certificate, &der) : 0;
        addPart(out, der, static_cast<size_t>(std::max(n, 0)));
        OPENSSL_free(der);
        X509_free(certificate);
    };
    if (ok) {
        alignas(16) uint8_t builder[256]; // a CBB is less than half of this
        uint8_t* der = nullptr;
        size_t n = 0;
        CBB_zero(builder);
        if (key && (!CBB_init(builder, 0) || !EVP_marshal_private_key(builder, key) || !CBB_finish(builder, &der, &n))) {
            CBB_cleanup(builder);
            ok = false;
        }
        addPart(out, der, n);
        if (der)
            explicit_bzero(der, n);
        OPENSSL_free(der);
        add(own);
        for (size_t i = 0; others && i < OPENSSL_sk_num(others); i++)
            add(static_cast<x509_st*>(OPENSSL_sk_value(others, i)));
        if (others)
            OPENSSL_sk_free(others);
        EVP_PKEY_free(key);
    }
    if (!ok)
        out = "3";
}

// -1: it failed; else `out` has the answer.
// Keccak with 24 rounds (SHAKE) or 12 (TurboSHAKE), FIPS 202 and RFC 9861. The library has only the former,
// and not with the padding that cSHAKE needs.
static void keccak(uint64_t (&s)[25], int rounds)
{
    static constexpr uint64_t CONSTANTS[24] = {
        0x1, 0x8082, 0x800000000000808a, 0x8000000080008000, 0x808b, 0x80000001, 0x8000000080008081, 0x8000000000008009,
        0x8a, 0x88, 0x80008009, 0x8000000a, 0x8000808b, 0x800000000000008b, 0x8000000000008089, 0x8000000000008003,
        0x8000000000008002, 0x8000000000000080, 0x800a, 0x800000008000000a, 0x8000000080008081, 0x8000000000008080, 0x80000001, 0x8000000080008008,
    };
    static constexpr int TURNS[24] = { 1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14, 27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44 };
    static constexpr int PLACES[24] = { 10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4, 15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1 };
    auto turn = [](uint64_t x, int n) { return x << n | x >> (64 - n); };
    for (int round = 24 - rounds; round < 24; round++) {
        uint64_t c[5];
        for (int i = 0; i < 5; i++)
            c[i] = s[i] ^ s[i + 5] ^ s[i + 10] ^ s[i + 15] ^ s[i + 20];
        for (int i = 0; i < 5; i++) {
            uint64_t d = c[(i + 4) % 5] ^ turn(c[(i + 1) % 5], 1);
            for (int j = 0; j < 25; j += 5)
                s[i + j] ^= d;
        }
        uint64_t moved = s[1];
        for (int i = 0; i < 24; i++) {
            uint64_t next = s[PLACES[i]];
            s[PLACES[i]] = turn(moved, TURNS[i]);
            moved = next;
        }
        for (int j = 0; j < 25; j += 5) {
            uint64_t row[5];
            memcpy(row, s + j, sizeof row);
            for (int i = 0; i < 5; i++)
                s[i + j] = row[i] ^ (~row[(i + 1) % 5] & row[(i + 2) % 5]);
        }
        s[0] ^= CONSTANTS[round];
    }
}
static std::string sponge(int rounds, size_t rate, uint8_t suffix, std::string_view text, size_t length)
{
    uint64_t state[25] = {};
    auto* bytes = reinterpret_cast<uint8_t*>(state); // little-endian, as all machines of bao are
    auto take = [&](std::string_view piece) { for (size_t i = 0; i < piece.size(); i++) bytes[i] ^= static_cast<uint8_t>(piece[i]); };
    for (; text.size() >= rate; text.remove_prefix(rate)) {
        take(text.substr(0, rate));
        keccak(state, rounds);
    }
    take(text);
    bytes[text.size()] ^= suffix;
    bytes[rate - 1] ^= 0x80;
    std::string out;
    out.reserve(length);
    while (out.size() < length) {
        keccak(state, rounds);
        out.append(reinterpret_cast<char*>(bytes), std::min(rate, length - out.size()));
    }
    return out;
}
// KT128 (rate 168) and KT256 (rate 136): a tree of TurboSHAKE over pieces of 8 KiB
static std::string kangaroo(size_t rate, std::string text, const std::string& customization, size_t length)
{
    constexpr size_t PIECE = 8192;
    auto count = [](size_t n) {
        std::string out;
        for (; n; n >>= 8)
            out.insert(out.begin(), static_cast<char>(n));
        out.push_back(static_cast<char>(out.size()));
        return out;
    };
    text += customization;
    text += count(customization.size());
    if (text.size() <= PIECE)
        return sponge(12, rate, 0x07, text, length);
    std::string_view all = text;
    std::string node(all.substr(0, PIECE));
    node.append("\x03\0\0\0\0\0\0\0", 8);
    size_t pieces = 0;
    for (size_t at = PIECE; at < all.size(); at += PIECE, pieces++)
        node += sponge(12, rate, 0x0b, all.substr(at, PIECE), rate == 168 ? 32 : 64);
    node += count(pieces);
    node += "\xff\xff";
    return sponge(12, rate, 0x06, node, length);
}

static bool chacha(bool seal, const std::string& key, const std::string& nonce, const std::string& extra, const std::string& in, std::string& out)
{
    if (key.size() != 32 || nonce.size() != 12 || (!seal && in.size() < 16))
        return false;
    Owned<evp_aead_ctx_st, EVP_AEAD_CTX_free> context(EVP_AEAD_CTX_new(EVP_aead_chacha20_poly1305(), data(key), key.size(), 16));
    size_t n = 0;
    out.resize(in.size() + 16);
    if (!context || !(seal ? EVP_AEAD_CTX_seal : EVP_AEAD_CTX_open)(context.get(), data(out), &n, out.size(), data(nonce), nonce.size(), data(in), in.size(), data(extra), extra.size()))
        return false;
    out.resize(n);
    return true;
}

// AES-OCB, RFC 7253, which the library does not have
static bool ocb(bool seal, size_t tagLength, const std::string& key, const std::string& nonce, const std::string& extra, const std::string& in, std::string& out)
{
    struct Block { uint8_t b[16] = {}; };
    alignas(16) uint8_t forward[256], backward[256]; // an AES_KEY is 244 bytes
    auto* open = reinterpret_cast<aes_key_st*>(forward);
    auto* shut = reinterpret_cast<aes_key_st*>(backward);
    unsigned bits = static_cast<unsigned>(key.size() * 8);
    if (nonce.empty() || nonce.size() > 15 || (!seal && in.size() < tagLength) || AES_set_encrypt_key(data(key), bits, open) || AES_set_decrypt_key(data(key), bits, shut))
        return false;
    auto add = [](Block& to, const Block& from) { for (int i = 0; i < 16; i++) to.b[i] ^= from.b[i]; };
    auto twice = [](const Block& x) {
        Block y;
        for (int i = 0; i < 16; i++)
            y.b[i] = static_cast<uint8_t>(x.b[i] << 1 | (i < 15 ? x.b[i + 1] >> 7 : 0));
        if (x.b[0] & 0x80)
            y.b[15] ^= 0x87;
        return y;
    };
    auto encrypt = [&](Block x) { AES_encrypt(x.b, x.b, open); return x; };
    Block star = encrypt({}), dollar = twice(star);
    std::vector<Block> l { twice(dollar) };
    while (l.size() < 40)
        l.push_back(twice(l.back()));
    // The hash of the additional data
    Block sum, offset;
    size_t at = 0;
    for (size_t i = 1; at + 16 <= extra.size(); at += 16, i++) {
        Block x;
        memcpy(x.b, extra.data() + at, 16);
        add(offset, l[static_cast<size_t>(__builtin_ctzll(i))]);
        add(x, offset);
        add(sum, encrypt(x));
    }
    if (at < extra.size()) {
        Block x;
        memcpy(x.b, extra.data() + at, extra.size() - at);
        x.b[extra.size() - at] = 0x80;
        add(offset, star);
        add(x, offset);
        add(sum, encrypt(x));
    }
    // The first offset, from the nonce
    Block start;
    start.b[0] = static_cast<uint8_t>((tagLength * 8 % 128) << 1);
    memcpy(start.b + 16 - nonce.size(), nonce.data(), nonce.size());
    start.b[15 - nonce.size()] |= 1;
    unsigned bottom = start.b[15] & 63;
    start.b[15] &= 0xc0;
    Block top = encrypt(start);
    uint8_t stretch[25] = {};
    memcpy(stretch, top.b, 16);
    for (int i = 0; i < 8; i++)
        stretch[16 + i] = top.b[i] ^ top.b[i + 1];
    for (unsigned i = 0; i < 16; i++)
        offset.b[i] = static_cast<uint8_t>((stretch[i + bottom / 8] << 8 | stretch[i + bottom / 8 + 1]) >> (8 - bottom % 8));
    size_t size = seal ? in.size() : in.size() - tagLength;
    std::string made(size, '\0');
    Block check;
    at = 0;
    for (size_t i = 1; at + 16 <= size; at += 16, i++) {
        Block x;
        memcpy(x.b, in.data() + at, 16);
        add(offset, l[static_cast<size_t>(__builtin_ctzll(i))]);
        if (seal)
            add(check, x);
        add(x, offset);
        (seal ? AES_encrypt : AES_decrypt)(x.b, x.b, seal ? open : shut);
        add(x, offset);
        if (!seal)
            add(check, x);
        memcpy(made.data() + at, x.b, 16);
    }
    if (size_t left = size - at) {
        add(offset, star);
        Block pad = encrypt(offset), plain;
        for (size_t i = 0; i < left; i++) {
            made[at + i] = static_cast<char>(static_cast<uint8_t>(in[at + i]) ^ pad.b[i]);
            plain.b[i] = static_cast<uint8_t>(seal ? in[at + i] : made[at + i]);
        }
        plain.b[left] = 0x80;
        add(check, plain);
    }
    add(check, offset);
    add(check, dollar);
    Block tag = encrypt(check);
    add(tag, sum);
    if (seal) {
        out = std::move(made);
        out.append(reinterpret_cast<char*>(tag.b), tagLength);
        return true;
    }
    uint8_t wrong = 0;
    for (size_t i = 0; i < tagLength; i++)
        wrong |= static_cast<uint8_t>(tag.b[i] ^ static_cast<uint8_t>(in[size + i]));
    if (wrong)
        return false;
    out = std::move(made);
    return true;
}

// ML-DSA and ML-KEM. A private key is its seed.
static bool latticeCall(const std::string& op, const std::string& name, const std::vector<std::string>& a, std::string& out)
{
    struct Signs {
        const char* name;
        size_t open, secret, signature;
        decltype(&ml_dsa_44_keypair_internal) make;
        decltype(&ml_dsa_44_sign) sign;
        decltype(&ml_dsa_44_verify) verify;
    };
    static constexpr Signs SIGNS[] = {
        { "ML-DSA-44", 1312, 2560, 2420, ml_dsa_44_keypair_internal, ml_dsa_44_sign, ml_dsa_44_verify },
        { "ML-DSA-65", 1952, 4032, 3309, ml_dsa_65_keypair_internal, ml_dsa_65_sign, ml_dsa_65_verify },
        { "ML-DSA-87", 2592, 4896, 4627, ml_dsa_87_keypair_internal, ml_dsa_87_sign, ml_dsa_87_verify },
    };
    for (const Signs& kind : SIGNS) {
        if (name != kind.name)
            continue;
        if (op == "@pq-verify") { // the public key, the data, the signature and the context
            bool ok = a[0].size() == kind.open && a[2].size() == kind.signature && kind.verify(data(a[0]), data(a[2]), a[2].size(), data(a[1]), a[1].size(), data(a[3]), a[3].size()) == 1;
            out.assign(1, static_cast<char>(ok));
            return true;
        }
        std::string open(kind.open, '\0'), secret(kind.secret, '\0');
        if (a[0].size() != 32 || kind.make(data(open), data(secret), data(a[0])) != 1)
            return false;
        if (op == "@pq-public") {
            out = std::move(open);
            return true;
        }
        size_t n = kind.signature;
        out.resize(n);
        return op == "@pq-sign" && kind.sign(data(secret), data(out), &n, data(a[1]), a[1].size(), data(a[2]), a[2].size()) == 1 && n == kind.signature;
    }
    struct Hides { const char *name, *known; size_t open, text; };
    static constexpr Hides HIDES[] = { { "ML-KEM-512", "MLKEM512", 800, 768 }, { "ML-KEM-768", "MLKEM768", 1184, 1088 }, { "ML-KEM-1024", "MLKEM1024", 1568, 1568 } };
    for (const Hides& kind : HIDES) {
        if (name != kind.name)
            continue;
        int id = OBJ_sn2nid(kind.known);
        size_t shared = 32;
        if (op == "@pq-seal") { // to a public key: the text and the secret in it
            Owned<evp_pkey_st, EVP_PKEY_free> key(a[0].size() == kind.open ? EVP_PKEY_kem_new_raw_public_key(id, data(a[0]), a[0].size()) : nullptr);
            Owned<evp_pkey_ctx_st, EVP_PKEY_CTX_free> context(key ? EVP_PKEY_CTX_new(key.get(), nullptr) : nullptr);
            size_t n = kind.text;
            out.resize(n + shared);
            return context && EVP_PKEY_encapsulate(context.get(), data(out), &n, data(out) + n, &shared) == 1;
        }
        Owned<evp_pkey_ctx_st, EVP_PKEY_CTX_free> maker(EVP_PKEY_CTX_new_id(OBJ_sn2nid("KEM"), nullptr));
        evp_pkey_st* made = nullptr;
        size_t seed = a[0].size();
        if (seed != 64 || !maker || EVP_PKEY_CTX_kem_set_params(maker.get(), id) != 1 || EVP_PKEY_keygen_init(maker.get()) != 1 || EVP_PKEY_keygen_deterministic(maker.get(), &made, data(a[0]), &seed) != 1)
            return false;
        Owned<evp_pkey_st, EVP_PKEY_free> key(made);
        if (op == "@pq-public") {
            size_t n = kind.open;
            out.resize(n);
            return EVP_PKEY_get_raw_public_key(key.get(), data(out), &n) == 1;
        }
        Owned<evp_pkey_ctx_st, EVP_PKEY_CTX_free> context(EVP_PKEY_CTX_new(key.get(), nullptr));
        out.resize(shared);
        return op == "@pq-open" && context && a[1].size() == kind.text && EVP_PKEY_decapsulate(context.get(), data(out), &shared, data(a[1]), a[1].size()) == 1;
    }
    return false;
}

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
    a.resize(std::max<size_t>(a.size(), 7));
    const std::string &op = words[0], &name = words[1];
    auto number = [&](size_t i) { return atoi(words[i].c_str()); };
    const env_md_st* md = EVP_get_digestbyname(name.c_str());
    ERR_clear_error();
    auto verdict = [&](bool ok) { return ok ? 0 : -1; };

    if (op.starts_with("@s-"))
        return verdict(streamCall(op, name, number(2), number(3), a, out));
    if (op.starts_with("@dsa-"))
        return verdict(dsaCall(op, md, number(2), number(3), a, out));
    if (op.starts_with("@pq-"))
        return verdict(latticeCall(op, name, a, out));
    if (op == "@sponge") { // the rounds, the rate, the suffix and the length
        out = sponge(atoi(name.c_str()), static_cast<size_t>(number(2)), static_cast<uint8_t>(number(3)), a[0], strtoul(words[4].c_str(), nullptr, 10));
        return 0;
    }
    if (op == "@kangaroo") { // the rate and the length
        out = kangaroo(static_cast<size_t>(number(2)), a[0], a[1], strtoul(words[3].c_str(), nullptr, 10));
        return 0;
    }
    if ((op == "@seal" || op == "@open") && name == "ocb")
        return verdict(ocb(op == "@seal", static_cast<size_t>(number(2)), a[0], a[1], a[2], a[3], out));
    if ((op == "@seal" || op == "@open") && name == "chacha")
        return verdict(chacha(op == "@seal", a[0], a[1], a[2], a[3], out));
    if (op == "@pkcs12") { // 1 as the second word: with a password
        openBundle(a[0], number(2) ? a[1].c_str() : nullptr, out);
        return 0;
    }
    if (op == "@cipher-info") { // the lengths of the key, the IV and a block, the mode and the number
        const evp_cipher_st* kind = EVP_get_cipherbyname(name.c_str());
        if (!kind)
            return -1;
        out = std::to_string(EVP_CIPHER_key_length(kind)) + " " + std::to_string(EVP_CIPHER_iv_length(kind)) + " " + std::to_string(EVP_CIPHER_block_size(kind)) + " " + std::to_string(EVP_CIPHER_mode(kind)) + " " + std::to_string(EVP_CIPHER_nid(kind));
        return 0;
    }
    if (op == "@power") { // of a[0], with the exponent a[1], modulo a[2]
        Owned<bignum_ctx, BN_CTX_free> context(BN_CTX_new());
        Number base = numberOf(a[0]), exponent = numberOf(a[1]), modulus = numberOf(a[2]), result(BN_new());
        return verdict(!BN_is_zero(modulus.get()) && BN_mod_exp(result.get(), base.get(), exponent.get(), modulus.get(), context.get()) && answerNumber(result.get(), out));
    }
    if (op == "@prime" && !a[0].empty() && !(number(3) && number(2) >= 128 && a[0].size() <= 2 && a[1].size() <= 2 && (a[0].back() & 3) == 0)) {
        Number result(BN_new()), add = numberOf(a[0]), rest = numberOf(a[1]);
        if (a[1].empty())
            BN_set_word(rest.get(), number(3) ? 3 : 1);
        return verdict(primeWith(result.get(), number(2), number(3), add.get(), rest.get()) && answerNumber(result.get(), out));
    }
    if (op == "@prime") { // bits, 1 for a safe one; what it is modulo a[0]: a[1]
        Number result(BN_new()), add = numberOf(a[0]), rest = numberOf(a[1]);
        if (number(3) && number(2) >= 128 && a[0].size() <= 2 && a[1].size() <= 2) {
            uint64_t step = a[0].empty() ? 4 : BN_mod_word(add.get(), 65536), modulo = a[0].empty() ? 3 : a[1].empty() ? 1 : BN_mod_word(rest.get(), 65536);
            if (step % 4 == 0 && modulo % 4 == 3 && modulo < step)
                return verdict(safePrime(result.get(), number(2), step, modulo) && answerNumber(result.get(), out));
        }
        return verdict(BN_generate_prime_ex(result.get(), number(2), number(3), a[0].empty() ? nullptr : add.get(), a[1].empty() ? nullptr : rest.get(), nullptr) && answerNumber(result.get(), out));
    }
    if (op == "@is-prime") {
        Owned<bignum_ctx, BN_CTX_free> context(BN_CTX_new());
        int answer = BN_is_prime_ex(numberOf(a[0]).get(), number(2), context.get(), nullptr);
        out.assign(1, static_cast<char>(answer == 1));
        return verdict(answer >= 0);
    }
    if (op == "@rsa-private" || op == "@rsa-public") { // RSA the other way around, as old signatures are made
        bool secret = op == "@rsa-private";
        Owned<rsa_st, RSA_free> rsa(secret ? RSA_private_key_from_bytes(data(a[0]), a[0].size()) : RSA_public_key_from_bytes(data(a[0]), a[0].size()));
        if (!rsa)
            return -1;
        out.resize(RSA_size(rsa.get()));
        int n = (secret ? RSA_private_encrypt : RSA_public_decrypt)(a[1].size(), data(a[1]), data(out), rsa.get(), number(2));
        if (n < 0)
            return -1;
        out.resize(static_cast<size_t>(n));
        return 0;
    }
    if (op == "@cipher")
        return verdict(cipher(name, number(2), number(3), a[0], a[1], a[2], out));
    if (op == "@counter")
        return verdict(counter(a[0], a[1], static_cast<unsigned>(number(2)), a[2], out));
    if (op == "@seal" || op == "@open")
        return verdict(gcm(op == "@seal", static_cast<size_t>(number(2)), a[0], a[1], a[2], a[3], out));
    if (op == "@wrap" || op == "@unwrap")
        return verdict(wrap(op == "@wrap", a[0], a[1], out));

    if (op.starts_with("@ec-")) {
        int curve = name == "P-224" ? 713 : name == "P-521" ? 716 : name == "secp256k1" ? 714 : name == "P-384" ? 715 : name == "P-256" ? 415 : 0;
        size_t size = name == "P-224" ? 28 : name == "P-521" ? 66 : name == "P-384" ? 48 : 32;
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
        if (!BN_is_odd(e.get()) || BN_is_one(e.get())) // with 1 the library would not come back
            return -1;
        if (!RSA_generate_key_ex(rsa.get(), number(2), e.get(), nullptr) || !RSA_private_key_to_bytes(&der, &n, rsa.get()))
            return -1;
        out.assign(reinterpret_cast<char*>(der), n);
        OPENSSL_free(der);
        return 0;
    }
    if (op == "@rsa-encrypt" || op == "@rsa-decrypt")
        return verdict((md || number(2) != 4) && rsaCrypt(op == "@rsa-encrypt", md, EVP_get_digestbyname(words[3].c_str()), number(2), a[0], a[1], a[2], out));

    if (!md)
        return -1;
    if (op == "@rsa-sign")
        return verdict(rsaSignature(true, md, EVP_get_digestbyname(words[3].c_str()), number(2), a[0], a[1], a[2], out) == 1);
    if (op == "@rsa-verify") {
        int ok = rsaSignature(false, md, EVP_get_digestbyname(words[3].c_str()), number(2), a[0], a[1], a[2], out);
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
