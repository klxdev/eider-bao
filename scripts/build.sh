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

{ echo 'static const char kPrelude[] = R"BAOJS('; cat "$root/js/prelude.js"; echo ')BAOJS";'; } > "$out/prelude.h"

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

clang++ "${objects[@]}" "$out/libbaocore.a" \
  -Wl,--start-group "$engine"/lib/libJavaScriptCoreObjects.a "$engine"/lib/libJavaScriptCore.a \
  "$engine"/lib/libWTF.a "$engine"/lib/libbmalloc.a -Wl,--end-group \
  -Wl,--gc-sections -licui18n -licuuc -licudata -lpthread -ldl -latomic -lm -o "$out/bao"
echo "built $out/bao"
