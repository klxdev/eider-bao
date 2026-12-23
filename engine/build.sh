#!/usr/bin/env bash
# Builds JavaScriptCore from the pinned WebKit release into engine/out/{include,lib}.
#
#   engine/build.sh            does nothing when engine/out already matches this script and the pin
#
# BAO_ENGINE_WORK  where the sources and the build tree go (default engine/work; about 1 GB)
# BAO_JOBS         compile jobs (default: the CPU count)
#
# Needs: git clang cmake ninja ruby python3 perl (with English, FindBin and JSON::PP), ICU headers.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
. "$here/pin.sh"
work=${BAO_ENGINE_WORK:-$here/work}
jobs=${BAO_JOBS:-$(nproc)}
out=$here/out
stamp=$(cat "$here/pin.sh" "$here/build.sh" | sha256sum | cut -c1-16)

if [ "$(cat "$out/STAMP" 2>/dev/null)" = "$stamp" ]; then
  echo "engine: up to date ($WEBKIT_TAG)"
  exit 0
fi

mkdir -p "$work"
if [ ! -d "$work/src/.git" ]; then
  git clone --depth 1 --filter=blob:none --sparse --branch "$WEBKIT_TAG" "$WEBKIT_REPO" "$work/src"
  git -C "$work/src" sparse-checkout set Source/JavaScriptCore Source/WTF Source/bmalloc Source/cmake \
    Source/ThirdParty/unifdef Source/ThirdParty/capstone Source/ThirdParty/simdutf Source/ThirdParty/gtest \
    Tools/Scripts Tools/cmake Tools/TestWebKitAPI
fi
got=$(git -C "$work/src" rev-parse HEAD)
if [ "$got" != "$WEBKIT_COMMIT" ]; then
  echo "engine: $work/src is at $got, the pin is $WEBKIT_COMMIT ($WEBKIT_TAG)" >&2
  exit 1
fi

cmake -S "$work/src" -B "$work/build" -G Ninja -DPORT=JSCOnly -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++ -DENABLE_STATIC_JSC=ON -DUSE_THIN_ARCHIVES=OFF \
  -DDEBUG_FISSION=OFF -DENABLE_REMOTE_INSPECTOR=OFF -DCMAKE_CXX_FLAGS=-g0 -DCMAKE_C_FLAGS=-g0
ninja -C "$work/build" -j "$jobs" jsc

rm -rf "$out"
mkdir -p "$out/include" "$out/lib"
# The headers in the build tree are links into the sources: copy what they point to.
cp -rL "$work/build/JavaScriptCore/PrivateHeaders/JavaScriptCore" "$out/include/JavaScriptCore"
cp -rLn "$work/build/JavaScriptCore/Headers/JavaScriptCore/." "$out/include/JavaScriptCore/"
cp -rL "$work/build/WTF/Headers/wtf" "$out/include/wtf"
cp -rL "$work/build/bmalloc/Headers/bmalloc" "$out/include/bmalloc"
cp "$work/build/cmakeconfig.h" "$out/include/"
cp "$work/build/lib/libJavaScriptCore.a" "$work/build/lib/libWTF.a" "$work/build/lib/libbmalloc.a" "$out/lib/"
# CMake leaves the JIT and more as loose objects outside libJavaScriptCore.a. Archive every object
# the engine's own shell links, apart from the shell itself.
(cd "$work/build" && ninja -t commands bin/jsc | tail -1 | tr ' ' '\n' | grep '\.o$' | grep -v '/shell/CMakeFiles/' \
  | xargs ar qcs "$out/lib/libJavaScriptCoreObjects.a")
echo "$stamp" > "$out/STAMP"
echo "engine: built $WEBKIT_TAG into $out"
