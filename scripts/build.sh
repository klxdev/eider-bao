#!/usr/bin/env bash
# Builds build/bao: the engine (once per pin), the Eider core as a static library, then the
# C++ host linked to both.
#
# Needs what engine/build.sh needs, and an Eider toolchain (`eider` on PATH, or EIDER=...).
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
eider=${EIDER:-eider}
out=$root/build
engine=$root/engine/out
mkdir -p "$out/obj"

"$root/engine/build.sh"

(cd "$root/core" && "$eider" fetch && "$eider" build --lib lib.ei -o "$out/baocore")

# The JavaScript half of the runtime. The parts of the prelude share one scope; the modules are
# what programs import as node:...
{
  echo 'static const char kPrelude[] = R"BAOJS((() => { "use strict";'
  for part in base url events encodings encoding crypto pattern streams http sockets console process serve modules; do cat "$root/js/$part.js"; done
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
  -isystem "$engine/include" -isystem "$engine/include/JavaScriptCore" -I "$root/host" -I "$out")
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

clang++ "${objects[@]}" "$out/libbaocore.a" "${crypto[0]}" \
  -Wl,--start-group "$engine"/lib/libJavaScriptCoreObjects.a "$engine"/lib/libJavaScriptCore.a \
  "$engine"/lib/libWTF.a "$engine"/lib/libbmalloc.a -Wl,--end-group \
  -Wl,--gc-sections -licui18n -licuuc -licudata -lpthread -ldl -latomic -lm -o "$out/bao"
echo "built $out/bao"
