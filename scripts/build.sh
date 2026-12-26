#!/usr/bin/env bash
# Builds build/bao: the engine, the codecs and the TLS library (once per pin), the Eider core as a static library, then the
# C++ host linked to both.
#
# Needs what engine/build.sh needs, and an Eider toolchain (`eider` on PATH, or EIDER=...).
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
eider=${EIDER:-eider}
out=$root/build
engine=$root/engine/out
mkdir -p "$out/obj"

# The published engine if there is one for this pin; BAO_ENGINE=source compiles it in any case.
[ "${BAO_ENGINE:-}" = source ] || "$root/engine/fetch.sh" || true
"$root/engine/build.sh"
"$root/codecs/build.sh"
"$root/tls/build.sh"

(cd "$root/core" && "$eider" fetch && "$eider" build --lib lib.ei -o "$out/baocore")

# The JavaScript half of the runtime. The parts of the prelude share one scope; the modules are
# what programs import as node:...
{
  echo 'static const char kPrelude[] = R"BAOJS((() => { "use strict";'
  for part in base check decorators url events encodings encoding buffer crypto pattern streams http sockets inspect console process files workers serve modules; do cat "$root/js/$part.js"; done
  echo '})())BAOJS";'
  echo '[[maybe_unused]] static const struct { const char* name; const char* source; } kModules[] = {'
  (cd "$root/js/node" && find . -name '*.js' | sort | while read -r file; do
    name=${file#./}
    printf '{ "%s", R"BAOJS(%s\n)BAOJS" },\n' "${name%.js}" "$(cat "$file")"
  done)
  # And bao's own: `bao`, and bao:test for js/bao/test.js.
  (cd "$root/js/bao" && for file in *.js; do
    name=bao:${file%.js}
    printf '{ "%s", R"BAOJS(%s\n)BAOJS" },\n' "${name%:index}" "$(cat "$file")"
  done)
  echo '};'
} > "$out/prelude.h"

flags=(-std=c++23 -O2 -DNDEBUG -fno-exceptions -fno-rtti -fno-strict-aliasing
  -DBUILDING_JSCONLY__ -DSTATICALLY_LINKED_WITH_JavaScriptCore -DSTATICALLY_LINKED_WITH_WTF
  -DSTATICALLY_LINKED_WITH_bmalloc -DPAS_BMALLOC=1
  -isystem "$engine/include" -isystem "$engine/include/JavaScriptCore" -isystem "$root/codecs/out/include" -isystem "$root/tls/out/include" -I "$root/host" -I "$out")
objects=(); jobs=()
for src in "$root"/host/*.cpp; do
  obj=$out/obj/$(basename "${src%.cpp}").o
  clang++ "${flags[@]}" -c "$src" -o "$obj" & jobs+=($!)
  objects+=("$obj")
done
for job in "${jobs[@]}"; do wait "$job"; done

# The primitives under TLS and the packages' checksums come with the toolchain.
toolchain=$(cd "$root/core" && "$eider" toolchain show --json | sed -n 's/.*"path": *"\([^"]*\)".*/\1/p')
crypto=("$toolchain"/lib/crypto/*/libeider_crypto.a)
[ -f "${crypto[0]}" ] || { echo "no crypto library in the toolchain at $toolchain" >&2; exit 1; }
# libssl works only with the libcrypto of its own release.
. "$root/tls/pin.sh"
grep -qaF "AWS-LC $AWSLC_VERSION" "${crypto[0]}" || { echo "the toolchain's crypto library is not AWS-LC $AWSLC_VERSION, for which tls/pin.sh is" >&2; exit 1; }

# Linked twice: the first bao writes the prelude's bytecode, which the second one has inside. The
# engine takes bytecode only from a program with the same build id, so both get one made of what
# decides the bytecode.
id=$(cat "$root/engine/pin.sh" "$root/engine/build.sh" "$root"/engine/patches/*.patch "$out/prelude.h" "$root/host/main.cpp" | sha1sum | cut -c1-40)
# Few systems have libatomic installed, so it goes into the program where the compiler has it to link.
atomic=$(clang++ -print-file-name=libatomic.a)
[ -f "$atomic" ] || atomic=-latomic
link() { # program bytecode
  printf '.section .rodata\n.balign 16\n.globl bao_bytecode, bao_bytecode_end\nbao_bytecode:\n.incbin "%s"\nbao_bytecode_end:\n.byte 0\n.section .note.GNU-stack,"",%%progbits\n' "$2" > "$out/bytecode.s"
  clang++ -c "$out/bytecode.s" -o "$out/bytecode.o"
  clang++ "${objects[@]}" "$out/bytecode.o" "$out/libbaocore.a" "$root/tls/out/lib/libssl.a" "${crypto[0]}" "$root/codecs/out/lib/libcodecs.a" \
    -Wl,--start-group "$engine"/lib/libJavaScriptCoreObjects.a "$engine"/lib/libJavaScriptCore.a \
    "$engine"/lib/libWTF.a "$engine"/lib/libbmalloc.a -Wl,--end-group -Wl,--build-id="0x$id" \
    -Wl,--gc-sections "$engine"/lib/libicu{i18n,uc,data}.a -lpthread -ldl "$atomic" -lm -o "$1"
}
: > "$out/bytecode.none"
link "$out/bao-first" "$out/bytecode.none"
rm -f "$out/bytecode.bin"
"$out/bao-first" --write-bytecode "$out/bytecode.bin"
link "$out/bao" "$out/bytecode.bin"
rm "$out/bao-first"
echo "built $out/bao"
