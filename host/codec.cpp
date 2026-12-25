// The compressors and decompressors under node:zlib: zlib, Brotli and zstd (codecs/pin.sh).
// JavaScript has the number of each (js/node/zlib.js). A step takes input and gives output until
// one of the two is used up. JavaScript waits for it, or leaves it to a thread of the event loop
// (core/files.ei), which is why the input is copied then: the program may change its own.
#include "host.h"
#include <JavaScriptCore/CallFrame.h>
#include <JavaScriptCore/JSArrayBufferView.h>
#include <JavaScriptCore/JSCInlines.h>
#include <algorithm>
#include <array>
#include <cstring>
#include <map>
#include <memory>
#include <mutex>
#include <brotli/decode.h>
#include <brotli/encode.h>
#include <zlib.h>
#include <zstd.h>
#include <zstd_errors.h>

namespace bao {
using namespace JSC;

struct Problem {
    std::string message, code;
    int number = 0;
    explicit operator bool() const { return !message.empty(); }
};

static Problem trailing() { return { "Trailing junk found after the end of the compressed stream", "ERR_TRAILING_JUNK_AFTER_STREAM_END", -1 }; }
static Problem early() { return { "unexpected end of file", "Z_BUF_ERROR", Z_BUF_ERROR }; }
static Problem notMade(const char* what) { return { std::string("Could not initialize ") + what + " instance", "ERR_ZLIB_INITIALIZATION_FAILED", -1 }; }
static Problem badDictionary(const char* what) { return { std::string("Failed to ") + what + " dictionary", "ERR_ZLIB_DICTIONARY_LOAD_FAILED", -1 }; }

struct Codec {
    const uint8_t* in = nullptr;
    size_t inLeft = 0;
    uint8_t* out = nullptr;
    size_t outLeft = 0;
    int flush = 0;

    virtual ~Codec() = default;
    virtual Problem step() = 0;
    virtual Problem reset() = 0;
    virtual Problem tune(int, int) { return { }; }

    // Of a step on another thread.
    std::string given, made;
    Problem problem;
    void run()
    {
        out = reinterpret_cast<uint8_t*>(made.data());
        outLeft = made.size();
        problem = step();
    }
};

// The modes, as in Node's constants.
enum Mode { Deflate = 1, Inflate, Gzip, Gunzip, DeflateRaw, InflateRaw, Unzip, BrotliDecode, BrotliEncode, ZstdCompress, ZstdDecompress };

struct Zlib final : Codec {
    int mode, window, level, memory, strategy;
    bool strict, detects, ready = false;
    int magic = 0;                           // how much of gzip's mark Unzip has seen
    bool whole = true, emitted = false;      // a gzip member that is not complete may have left already
    std::string dictionary;
    z_stream z { };
    int status = Z_OK;

    Zlib(int m, const int32_t* p, std::string&& d, bool s)
        : mode(m), window(p[0]), level(p[1]), memory(p[2]), strategy(p[3]), strict(s), detects(m == Unzip), dictionary(std::move(d))
    {
        if (mode == Gzip || mode == Gunzip)
            window += 16;
        else if (mode == Unzip)
            window += 32;
        else if (mode == DeflateRaw || mode == InflateRaw)
            window = -window;
    }
    bool encodes() const { return mode == Deflate || mode == Gzip || mode == DeflateRaw; }
    ~Zlib()
    {
        if (ready)
            encodes() ? deflateEnd(&z) : inflateEnd(&z);
    }
    Problem say(const char* message) const
    {
        static constexpr const char* names[] = { "Z_VERSION_ERROR", "Z_BUF_ERROR", "Z_MEM_ERROR", "Z_DATA_ERROR", "Z_STREAM_ERROR", "Z_ERRNO", "Z_OK", "Z_STREAM_END", "Z_NEED_DICT" };
        return { z.msg ? z.msg : message, status >= -6 && status <= 2 ? names[status + 6] : "Z_ERROR", status };
    }
    bool start()
    {
        if (ready)
            return true;
        status = encodes() ? deflateInit2(&z, level, Z_DEFLATED, window, memory, strategy) : inflateInit2(&z, window);
        if (status != Z_OK)
            return false;
        ready = true;
        prime();
        return true;
    }
    // The other decoders ask for their dictionary.
    Problem prime()
    {
        if (dictionary.empty() || !(mode == Deflate || mode == DeflateRaw || mode == InflateRaw))
            return { };
        auto* bytes = reinterpret_cast<const Bytef*>(dictionary.data());
        status = mode == InflateRaw ? inflateSetDictionary(&z, bytes, dictionary.size()) : deflateSetDictionary(&z, bytes, dictionary.size());
        return status == Z_OK ? Problem { } : say("Failed to set dictionary");
    }
    Problem again()
    {
        if (!start())
            return say("Failed to init stream before reset");
        status = encodes() ? deflateReset(&z) : inflateReset(&z);
        if (status != Z_OK)
            return say("Failed to reset stream");
        whole = true;
        emitted = false;
        return prime();
    }
    Problem reset() override
    {
        if (mode == Gzip && !whole && emitted)
            return { "Cannot reset a gzip stream with an incomplete member; end the stream or start a new gzip compressor", "ERR_ZLIB_INCOMPLETE_FRAME", Z_STREAM_ERROR };
        if (detects) {
            mode = Unzip;
            magic = 0;
        }
        return again();
    }
    Problem tune(int newLevel, int newStrategy) override
    {
        if (!start())
            return say("Failed to init stream before set parameters");
        status = Z_OK;
        if (mode == Deflate || mode == DeflateRaw) {
            // It may write what it has first.
            z.avail_in = z.avail_out = 0;
            status = deflateParams(&z, newLevel, newStrategy);
        }
        return status == Z_OK || status == Z_BUF_ERROR ? Problem { } : say("Failed to set parameters");
    }
    // Whether this is gzip decides if another member may follow.
    void detect()
    {
        for (uInt i = 0; mode == Unzip && i < z.avail_in; i++) {
            if (z.next_in[i] != (magic ? 0x8b : 0x1f))
                mode = Inflate;
            else if (++magic == 2)
                mode = Gunzip;
        }
    }
    Problem step() override
    {
        if (!start())
            return say("Zlib error");
        z.next_in = const_cast<Bytef*>(in);
        z.avail_in = static_cast<uInt>(inLeft);
        z.next_out = out;
        z.avail_out = static_cast<uInt>(outLeft);
        if (encodes()) {
            status = deflate(&z, flush);
            emitted = emitted || z.avail_out < outLeft;
            if (status == Z_STREAM_END) {
                whole = true;
                emitted = false;
            } else if (status == Z_OK || status == Z_BUF_ERROR)
                whole = false;
        } else {
            detect();
            status = inflate(&z, flush);
            if (mode != InflateRaw && status == Z_NEED_DICT && !dictionary.empty()) {
                status = inflateSetDictionary(&z, reinterpret_cast<const Bytef*>(dictionary.data()), dictionary.size());
                if (status == Z_OK)
                    status = inflate(&z, flush);
                else if (status == Z_DATA_ERROR)
                    status = Z_NEED_DICT; // the dictionary is wrong, not the input
            }
            // Another member may follow; zeros are only padding.
            while (z.avail_in && mode == Gunzip && status == Z_STREAM_END && !strict && *z.next_in) {
                again();
                status = inflate(&z, flush);
            }
        }
        in = z.next_in;
        inLeft = z.avail_in;
        out = z.next_out;
        outLeft = z.avail_out;
        if (status == Z_STREAM_END)
            return { };
        if (status == Z_OK || status == Z_BUF_ERROR)
            return outLeft && flush == Z_FINISH ? say("unexpected end of file") : Problem { };
        return say(status != Z_NEED_DICT ? "Zlib error" : dictionary.empty() ? "Missing dictionary" : "Bad dictionary");
    }
};

using Settings = std::vector<std::pair<int, uint32_t>>;

struct BrotliEncoder final : Codec {
    BrotliEncoderState* state = nullptr;
    BrotliEncoderPreparedDictionary* prepared = nullptr;
    std::string dictionary;
    Settings settings;

    void drop()
    {
        if (state)
            BrotliEncoderDestroyInstance(std::exchange(state, nullptr));
        if (prepared)
            BrotliEncoderDestroyPreparedDictionary(std::exchange(prepared, nullptr));
    }
    ~BrotliEncoder() { drop(); }
    Problem reset() override
    {
        drop();
        state = BrotliEncoderCreateInstance(nullptr, nullptr, nullptr);
        if (!state)
            return notMade("Brotli");
        if (!dictionary.empty()) {
            prepared = BrotliEncoderPrepareDictionary(BROTLI_SHARED_DICTIONARY_RAW, dictionary.size(), reinterpret_cast<const uint8_t*>(dictionary.data()), BROTLI_MAX_QUALITY, nullptr, nullptr, nullptr);
            if (!prepared)
                return badDictionary("prepare brotli");
            if (!BrotliEncoderAttachPreparedDictionary(state, prepared))
                return badDictionary("attach brotli");
        }
        for (auto [key, value] : settings)
            if (!BrotliEncoderSetParameter(state, static_cast<BrotliEncoderParameter>(key), value))
                return { "Setting parameter failed", "ERR_BROTLI_PARAM_SET_FAILED", -1 };
        return { };
    }
    Problem step() override
    {
        if (!BrotliEncoderCompressStream(state, static_cast<BrotliEncoderOperation>(flush), &inLeft, &in, &outLeft, &out, nullptr))
            return { "Compression failed", "ERR_BROTLI_COMPRESSION_FAILED", -1 };
        return { };
    }
};

struct BrotliDecoder final : Codec {
    BrotliDecoderState* state = nullptr;
    std::string dictionary;
    Settings settings;

    ~BrotliDecoder()
    {
        if (state)
            BrotliDecoderDestroyInstance(state);
    }
    Problem reset() override
    {
        if (state)
            BrotliDecoderDestroyInstance(state);
        state = BrotliDecoderCreateInstance(nullptr, nullptr, nullptr);
        if (!state)
            return notMade("Brotli");
        if (!dictionary.empty() && !BrotliDecoderAttachDictionary(state, BROTLI_SHARED_DICTIONARY_RAW, dictionary.size(), reinterpret_cast<const uint8_t*>(dictionary.data())))
            return badDictionary("attach brotli");
        for (auto [key, value] : settings)
            if (!BrotliDecoderSetParameter(state, static_cast<BrotliDecoderParameter>(key), value))
                return { "Setting parameter failed", "ERR_BROTLI_PARAM_SET_FAILED", -1 };
        return { };
    }
    Problem step() override
    {
        auto result = BrotliDecoderDecompressStream(state, &inLeft, &in, &outLeft, &out, nullptr);
        if (result == BROTLI_DECODER_RESULT_ERROR) {
            auto error = BrotliDecoderGetErrorCode(state);
            return { "Decompression failed", std::string("ERR_") + BrotliDecoderErrorString(error), static_cast<int>(error) };
        }
        return flush == BROTLI_OPERATION_FINISH && result == BROTLI_DECODER_RESULT_NEEDS_MORE_INPUT ? early() : Problem { };
    }
};

static Problem zstdProblem(ZSTD_ErrorCode error)
{
    const char* name = "ZSTD_error_GENERIC";
    switch (error) {
#define NAME(code) case ZSTD_error_##code: name = "ZSTD_error_" #code; break;
        NAME(prefix_unknown) NAME(version_unsupported) NAME(frameParameter_unsupported) NAME(frameParameter_windowTooLarge)
        NAME(corruption_detected) NAME(checksum_wrong) NAME(literals_headerWrong) NAME(dictionary_corrupted) NAME(dictionary_wrong)
        NAME(dictionaryCreation_failed) NAME(parameter_unsupported) NAME(parameter_combination_unsupported) NAME(parameter_outOfBound)
        NAME(tableLog_tooLarge) NAME(maxSymbolValue_tooLarge) NAME(maxSymbolValue_tooSmall) NAME(stabilityCondition_notRespected)
        NAME(stage_wrong) NAME(init_missing) NAME(memory_allocation) NAME(workSpace_tooSmall) NAME(dstSize_tooSmall) NAME(srcSize_wrong)
        NAME(dstBuffer_null) NAME(noForwardProgress_destFull) NAME(noForwardProgress_inputEmpty)
#undef NAME
    default: break;
    }
    return { ZSTD_getErrorString(error), name, static_cast<int>(error) };
}

struct ZstdEncoder final : Codec {
    ZSTD_CCtx* context = ZSTD_createCCtx();
    unsigned long long pledged = ZSTD_CONTENTSIZE_UNKNOWN, consumed = 0;
    bool counts = false;                     // until the first frame ends
    bool ended = false, whole = true, emitted = false;

    ~ZstdEncoder() { ZSTD_freeCCtx(context); }
    Problem start(const std::string& dictionary, const Settings& settings)
    {
        if (!context)
            return notMade("zstd");
        if (!dictionary.empty() && ZSTD_isError(ZSTD_CCtx_loadDictionary(context, dictionary.data(), dictionary.size())))
            return badDictionary("load zstd");
        if (ZSTD_isError(ZSTD_CCtx_setPledgedSrcSize(context, pledged)))
            return { "Could not set pledged src size", "ERR_ZLIB_INITIALIZATION_FAILED", -1 };
        counts = pledged != ZSTD_CONTENTSIZE_UNKNOWN;
        for (auto [key, value] : settings)
            if (ZSTD_isError(ZSTD_CCtx_setParameter(context, static_cast<ZSTD_cParameter>(key), static_cast<int>(value))))
                return { "Setting parameter failed", "ERR_ZSTD_PARAM_SET_FAILED", -1 };
        return { };
    }
    Problem reset() override
    {
        if (!whole && emitted)
            return { "Cannot reset a zstd stream with an incomplete frame; end the frame or discard the output produced so far", "ERR_ZLIB_INCOMPLETE_FRAME", ZSTD_error_stage_wrong };
        size_t result = ZSTD_CCtx_reset(context, ZSTD_reset_session_only);
        if (!ZSTD_isError(result))
            result = ZSTD_CCtx_setPledgedSrcSize(context, pledged);
        if (ZSTD_isError(result))
            return zstdProblem(ZSTD_getErrorCode(result));
        consumed = 0;
        counts = pledged != ZSTD_CONTENTSIZE_UNKNOWN;
        ended = emitted = false;
        whole = true;
        return { };
    }
    Problem step() override
    {
        // Ending a frame that has ended would add an empty one.
        if (ended && !inLeft)
            return { };
        ZSTD_inBuffer from { in, inLeft, 0 };
        ZSTD_outBuffer to { out, outLeft, 0 };
        size_t left = ZSTD_compressStream2(context, &to, &from, static_cast<ZSTD_EndDirective>(flush));
        in += from.pos;
        inLeft -= from.pos;
        out += to.pos;
        outLeft -= to.pos;
        consumed += from.pos;
        emitted = emitted || to.pos;
        ended = whole = !left && flush == ZSTD_e_end;
        if (ZSTD_isError(left))
            return zstdProblem(ZSTD_getErrorCode(left));
        if (ended) {
            emitted = false;
            if (std::exchange(counts, false) && consumed != pledged)
                return zstdProblem(ZSTD_error_srcSize_wrong);
        }
        return { };
    }
};

struct ZstdDecoder final : Codec {
    ZSTD_DCtx* context = ZSTD_createDCtx();
    bool strict = false;
    bool whole = false;                      // the last frame is complete
    bool ignores = false;                    // what is no frame came after it
    bool another = false;                    // in what may be a further frame, of which
    std::string start;                       // these are the first bytes, up to four

    ~ZstdDecoder() { ZSTD_freeDCtx(context); }
    Problem begin(const std::string& dictionary, const Settings& settings)
    {
        if (!context)
            return notMade("zstd");
        if (!dictionary.empty() && ZSTD_isError(ZSTD_DCtx_loadDictionary(context, dictionary.data(), dictionary.size())))
            return badDictionary("load zstd");
        for (auto [key, value] : settings)
            if (ZSTD_isError(ZSTD_DCtx_setParameter(context, static_cast<ZSTD_dParameter>(key), static_cast<int>(value))))
                return { "Setting parameter failed", "ERR_ZSTD_PARAM_SET_FAILED", -1 };
        return { };
    }
    Problem reset() override
    {
        size_t result = ZSTD_DCtx_reset(context, ZSTD_reset_session_only);
        if (ZSTD_isError(result))
            return zstdProblem(ZSTD_getErrorCode(result));
        whole = ignores = another = false;
        start.clear();
        return { };
    }
    // Whether a frame, or one to skip, can begin like this.
    bool possible() const
    {
        bool frame = true, skipped = true;
        for (size_t i = 0; i < start.size(); i++) {
            uint8_t byte = static_cast<uint8_t>(start[i]);
            frame = frame && byte == std::array<uint8_t, 4> { 0x28, 0xb5, 0x2f, 0xfd }[i];
            skipped = skipped && (i ? byte : byte & 0xf0) == std::array<uint8_t, 4> { 0x50, 0x2a, 0x4d, 0x18 }[i];
        }
        return frame || skipped;
    }
    Problem step() override
    {
        // With no input this is only the question whether there is more output.
        if (ignores || (whole && !inLeft))
            return { };
        do {
            if (whole) {
                another = true;
                start.clear();
            }
            if (another && start.size() < 4) {
                start.append(reinterpret_cast<const char*>(in), std::min<size_t>(4 - start.size(), inLeft));
                if (!possible()) {
                    whole = true;
                    another = false;
                    if (strict)
                        return trailing();
                    ignores = true;
                    return { };
                }
            }
            ZSTD_inBuffer from { in, inLeft, 0 };
            ZSTD_outBuffer to { out, outLeft, 0 };
            size_t left = ZSTD_decompressStream(context, &to, &from);
            in += from.pos;
            inLeft -= from.pos;
            out += to.pos;
            outLeft -= to.pos;
            whole = !left;
            if (ZSTD_isError(left))
                return zstdProblem(ZSTD_getErrorCode(left));
            if (whole)
                another = false;
        } while (whole && inLeft && outLeft);
        if (flush != ZSTD_e_end || whole || inLeft || !outLeft)
            return { };
        if (another && start.size() < 4)
            return strict ? trailing() : Problem { };
        return early();
    }
};

// For every thread: a step may still run when JavaScript has dropped the codec.
static std::mutex codecLock;
static std::unordered_map<int64_t, std::shared_ptr<Codec>> codecs;
static int64_t lastCodec = 0;

static std::shared_ptr<Codec> codecOf(int64_t id)
{
    std::lock_guard guard(codecLock);
    auto at = codecs.find(id);
    return at == codecs.end() ? nullptr : at->second;
}

// Called by Eider (host/files.cpp), on any thread.
int64_t codecStep(int64_t id)
{
    if (auto codec = codecOf(id))
        codec->run();
    return 0;
}

static std::span<uint8_t> bytesIn(JSValue value)
{
    auto* view = dynamicDowncast<JSArrayBufferView>(value);
    return view ? std::span { static_cast<uint8_t*>(view->vector()), view->byteLength() } : std::span<uint8_t> { };
}
static size_t count(CallFrame* callFrame, unsigned which) { return static_cast<size_t>(callFrame->argument(which).asNumber()); }
static std::shared_ptr<Codec> codecOf(CallFrame* callFrame) { return codecOf(static_cast<int64_t>(callFrame->argument(0).asNumber())); }

// undefined, or the message, the number and the code of an error with a NUL between them
static EncodedJSValue answer(JSGlobalObject* globalObject, const Problem& problem)
{
    if (!problem)
        return JSValue::encode(jsUndefined());
    std::string text = problem.message + '\0' + std::to_string(problem.number) + '\0' + problem.code;
    return JSValue::encode(jsString(globalObject->vm(), String(std::span { reinterpret_cast<const Latin1Character*>(text.data()), text.size() })));
}
static void tell(JSValue state, size_t outLeft, size_t inLeft)
{
    auto view = bytesIn(state);
    uint32_t left[] = { static_cast<uint32_t>(outLeft), static_cast<uint32_t>(inLeft) };
    if (view.size() >= sizeof left)
        memcpy(view.data(), left, sizeof left);
}

// __bao_codec_open(mode, settings, dictionary, strict, pledged): its number, or an error's text.
// `settings` is an Int32Array: what zlib takes, or a value for each parameter, -1 for none.
JSC_DEFINE_HOST_FUNCTION(openCodec, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    int mode = static_cast<int>(count(callFrame, 0));
    auto view = bytesIn(callFrame->argument(1));
    std::vector<int32_t> values(view.size() / 4);
    memcpy(values.data(), view.data(), values.size() * 4);
    auto given = bytesIn(callFrame->argument(2));
    std::string dictionary(reinterpret_cast<const char*>(given.data()), given.size());
    bool strict = callFrame->argument(3).isTrue();
    std::shared_ptr<Codec> codec;
    Problem problem;
    Settings settings;
    if (mode >= BrotliDecode)
        for (size_t i = 0; i < values.size(); i++)
            if (values[i] != -1)
                settings.emplace_back(static_cast<int>(i), static_cast<uint32_t>(values[i]));
    auto brotli = [&](auto made) {
        made->dictionary = std::move(dictionary);
        made->settings = std::move(settings);
        problem = made->reset();
        codec = std::move(made);
    };
    if (mode == BrotliEncode)
        brotli(std::make_shared<BrotliEncoder>());
    else if (mode == BrotliDecode)
        brotli(std::make_shared<BrotliDecoder>());
    else if (mode == ZstdCompress) {
        auto made = std::make_shared<ZstdEncoder>();
        if (callFrame->argument(4).isNumber())
            made->pledged = static_cast<unsigned long long>(callFrame->argument(4).asNumber());
        problem = made->start(dictionary, settings);
        codec = std::move(made);
    } else if (mode == ZstdDecompress) {
        auto made = std::make_shared<ZstdDecoder>();
        made->strict = strict;
        problem = made->begin(dictionary, settings);
        codec = std::move(made);
    } else {
        values.resize(4);
        codec = std::make_shared<Zlib>(mode, values.data(), std::move(dictionary), strict);
    }
    if (problem)
        return answer(globalObject, problem);
    std::lock_guard guard(codecLock);
    codecs.emplace(++lastCodec, std::move(codec));
    return JSValue::encode(jsNumber(lastCodec));
}

// __bao_codec_write(codec, flush, input, from, length, output, at, room, state): a step now. `state`,
// a Uint32Array, gets what is left of the room and of the input.
JSC_DEFINE_HOST_FUNCTION(writeCodec, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto codec = codecOf(callFrame);
    auto in = bytesIn(callFrame->argument(2)), out = bytesIn(callFrame->argument(5));
    if (!codec)
        return JSValue::encode(jsUndefined());
    // A program can change what the view says of itself, and the stream's own fields.
    double from = callFrame->argument(3).asNumber(), length = callFrame->argument(4).asNumber(), at = callFrame->argument(6).asNumber(), room = callFrame->argument(7).asNumber();
    auto fits = [](double start, double size, size_t whole) { return start >= 0 && size >= 0 && start + size <= static_cast<double>(whole); };
    if (!fits(from, length, in.size()) || !fits(at, room, out.size()))
        return answer(globalObject, { fits(from, length, in.size()) ? "output buffer is out of bounds" : "input buffer is out of bounds", "ERR_OUT_OF_RANGE", 0 });
    codec->flush = static_cast<int>(count(callFrame, 1));
    codec->in = in.data() + static_cast<size_t>(from);
    codec->inLeft = static_cast<size_t>(length);
    codec->out = out.data() + static_cast<size_t>(at);
    codec->outLeft = static_cast<size_t>(room);
    Problem problem = codec->step();
    tell(callFrame->argument(8), codec->outLeft, codec->inLeft);
    return answer(globalObject, problem);
}

// __bao_codec_stage(codec, flush, input, room): what the next step on a thread is to do; without
// input it goes on with what is left
JSC_DEFINE_HOST_FUNCTION(stageCodec, (JSGlobalObject*, CallFrame* callFrame))
{
    auto codec = codecOf(callFrame);
    if (!codec)
        return JSValue::encode(jsUndefined());
    codec->flush = static_cast<int>(count(callFrame, 1));
    if (!callFrame->argument(2).isUndefined()) {
        auto in = bytesIn(callFrame->argument(2));
        codec->given.assign(reinterpret_cast<const char*>(in.data()), in.size());
        codec->in = reinterpret_cast<const uint8_t*>(codec->given.data());
        codec->inLeft = in.size();
    }
    codec->made.resize_and_overwrite(count(callFrame, 3), [](char*, size_t n) { return n; });
    return JSValue::encode(jsUndefined());
}

// __bao_codec_take(codec, output, at, state): what that step made
JSC_DEFINE_HOST_FUNCTION(takeCodec, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto codec = codecOf(callFrame);
    if (!codec)
        return JSValue::encode(jsUndefined());
    auto out = bytesIn(callFrame->argument(1));
    size_t at = std::min(count(callFrame, 2), out.size());
    memcpy(out.data() + at, codec->made.data(), std::min(codec->made.size() - codec->outLeft, out.size() - at));
    tell(callFrame->argument(3), codec->outLeft, codec->inLeft);
    if (!codec->inLeft)
        std::string().swap(codec->given);
    return answer(globalObject, std::exchange(codec->problem, { }));
}

// __bao_codec_reset(codec), __bao_codec_tune(codec, level, strategy) and __bao_codec_close(codec)
JSC_DEFINE_HOST_FUNCTION(resetCodec, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto codec = codecOf(callFrame);
    return answer(globalObject, codec ? codec->reset() : Problem { });
}
JSC_DEFINE_HOST_FUNCTION(tuneCodec, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto codec = codecOf(callFrame);
    return answer(globalObject, codec ? codec->tune(static_cast<int>(callFrame->argument(1).asNumber()), static_cast<int>(callFrame->argument(2).asNumber())) : Problem { });
}
JSC_DEFINE_HOST_FUNCTION(closeCodec, (JSGlobalObject*, CallFrame* callFrame))
{
    std::shared_ptr<Codec> last; // goes away without the lock
    std::lock_guard guard(codecLock);
    if (auto at = codecs.find(static_cast<int64_t>(callFrame->argument(0).asNumber())); at != codecs.end()) {
        last = std::move(at->second);
        codecs.erase(at);
    }
    return JSValue::encode(jsUndefined());
}

// __bao_crc(bytes, value, castagnoli): the CRC-32 or CRC-32C that goes on from `value`
JSC_DEFINE_HOST_FUNCTION(crc, (JSGlobalObject*, CallFrame* callFrame))
{
    auto bytes = bytesIn(callFrame->argument(0));
    uint32_t value = static_cast<uint32_t>(callFrame->argument(1).asNumber());
    if (!callFrame->argument(2).isTrue())
        return JSValue::encode(jsNumber(static_cast<uint32_t>(crc32_z(value, bytes.data() ? bytes.data() : reinterpret_cast<const Bytef*>(""), bytes.size()))));
    static const auto tables = [] {
        std::array<std::array<uint32_t, 256>, 8> t { };
        for (uint32_t n = 0; n < 256; n++) {
            uint32_t c = n;
            for (int k = 0; k < 8; k++)
                c = c & 1 ? 0x82f63b78 ^ (c >> 1) : c >> 1;
            t[0][n] = c;
        }
        for (uint32_t n = 0; n < 256; n++)
            for (int k = 1; k < 8; k++)
                t[k][n] = t[0][t[k - 1][n] & 255] ^ (t[k - 1][n] >> 8);
        return t;
    }();
    uint32_t c = ~value;
    size_t i = 0;
    for (; i + 8 <= bytes.size(); i += 8) {
        uint32_t low, high;
        memcpy(&low, &bytes[i], 4);
        memcpy(&high, &bytes[i + 4], 4);
        low ^= c;
        c = tables[7][low & 255] ^ tables[6][low >> 8 & 255] ^ tables[5][low >> 16 & 255] ^ tables[4][low >> 24]
            ^ tables[3][high & 255] ^ tables[2][high >> 8 & 255] ^ tables[1][high >> 16 & 255] ^ tables[0][high >> 24];
    }
    for (; i < bytes.size(); i++)
        c = tables[0][(c ^ bytes[i]) & 255] ^ (c >> 8);
    return JSValue::encode(jsNumber(~c));
}

void addCodecFunctions(VM& vm, JSGlobalObject* globalObject)
{
    auto add = [&](ASCIILiteral name, NativeFunction function, unsigned arity) {
        globalObject->putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, name), arity, function,
            ImplementationVisibility::Public, NoIntrinsic, static_cast<unsigned>(PropertyAttribute::DontEnum));
    };
    add("__bao_codec_open"_s, openCodec, 5);
    add("__bao_codec_write"_s, writeCodec, 9);
    add("__bao_codec_stage"_s, stageCodec, 4);
    add("__bao_codec_take"_s, takeCodec, 4);
    add("__bao_codec_reset"_s, resetCodec, 1);
    add("__bao_codec_tune"_s, tuneCodec, 3);
    add("__bao_codec_close"_s, closeCodec, 1);
    add("__bao_crc"_s, crc, 3);
}

} // namespace bao
