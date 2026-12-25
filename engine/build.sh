#!/usr/bin/env bash
# Builds JavaScriptCore from the pinned WebKit release, and the ICU it uses, into engine/out/{include,lib}.
#
#   engine/build.sh            does nothing when engine/out already matches this script and the pin
#
# The patches in engine/patches are applied to the sources in the order of their names.
#
# BAO_ENGINE_WORK  where the sources and the build tree go (default engine/work; about 1 GB)
# BAO_JOBS         compile jobs (default: the CPU count)
#
# Needs: git clang cmake ninja make curl ruby python3 perl (with English, FindBin and JSON::PP).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
. "$here/pin.sh"
work=${BAO_ENGINE_WORK:-$here/work}
jobs=${BAO_JOBS:-$(nproc)}
out=$here/out
stamp=$(cat "$here/pin.sh" "$here/build.sh" "$here"/patches/*.patch | sha256sum | cut -c1-16)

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
# The patches that are in the sources now are kept in $work/applied.patch. Any other change there is
# somebody's own work: leave it alone.
cat "$here"/patches/*.patch > "$work/wanted.patch"
source_commit() { git -C "$work/src" rev-parse HEAD; }
if [ "$(source_commit)" != "$WEBKIT_COMMIT" ] || ! cmp -s "$work/wanted.patch" "$work/applied.patch"; then
  if [ -s "$work/applied.patch" ]; then git -C "$work/src" apply --reverse "$work/applied.patch"; fi
  rm -f "$work/applied.patch"
  if [ -n "$(git -C "$work/src" status --porcelain --untracked-files=no)" ]; then
    echo "engine: $work/src has changes that are not from engine/patches" >&2
    exit 1
  fi
  if [ "$(source_commit)" != "$WEBKIT_COMMIT" ]; then
    git -C "$work/src" fetch --depth 1 --filter=blob:none origin tag "$WEBKIT_TAG"
    git -C "$work/src" checkout -q "$WEBKIT_TAG"
  fi
  if [ "$(source_commit)" != "$WEBKIT_COMMIT" ]; then
    echo "engine: $WEBKIT_TAG is $(source_commit), the pin is $WEBKIT_COMMIT" >&2
    exit 1
  fi
  git -C "$work/src" apply "$work/wanted.patch"
  cp "$work/wanted.patch" "$work/applied.patch"
fi

# ICU as static libraries, so that bao does not depend on the version a system has.
icu=$work/icu-$ICU_VERSION
if [ ! -e "$icu/done" ]; then
  rm -rf "$icu"
  mkdir -p "$icu/build"
  curl -fsSL --retry 3 -o "$icu/sources.tgz" "$ICU_URL"
  echo "$ICU_SHA512  $icu/sources.tgz" | sha512sum --check --quiet
  tar -xzf "$icu/sources.tgz" -C "$icu"
  (cd "$icu/build" && CC=clang CXX=clang++ CFLAGS="-O2 -ffunction-sections -fdata-sections" \
    CXXFLAGS="-O2 -ffunction-sections -fdata-sections" ../icu/source/configure --prefix="$icu/install" \
    --enable-static --disable-shared --with-data-packaging=static --disable-tests --disable-samples \
    --disable-extras --disable-icuio && make -j "$jobs" && make install) > "$icu/log" 2>&1 ||
    { tail -20 "$icu/log" >&2; echo "engine: ICU does not build, see $icu/log" >&2; exit 1; }
  touch "$icu/done"
fi

# -U: a build tree from before may remember another ICU. CMake names the data library before the one that
# needs it, which does not do for static libraries, so it comes again at the end.
cmake -S "$work/src" -B "$work/build" -G Ninja -U 'ICU_*' -DPORT=JSCOnly -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++ -DENABLE_STATIC_JSC=ON -DUSE_THIN_ARCHIVES=OFF \
  -DDEBUG_FISSION=OFF -DENABLE_REMOTE_INSPECTOR=OFF -DICU_ROOT="$icu/install" -DCMAKE_CXX_STANDARD_LIBRARIES="$icu/install/lib/libicudata.a" -DCMAKE_CXX_FLAGS=-g0 -DCMAKE_C_FLAGS=-g0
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
cp "$icu"/install/lib/libicu{i18n,uc,data}.a "$out/lib/"
cp -r "$icu/install/include/unicode" "$out/include/unicode"
# The licences of what is in the libraries, for whoever passes them on.
mkdir "$out/licences"
cp "$icu/icu/LICENSE" "$out/licences/ICU"
(cd "$work/src/Source" && for file in JavaScriptCore/COPYING.LIB WTF/LICENSE-*.txt WTF/wtf/{dtoa,fast_float,simdutf}/{LICENSE,COPYING}*; do
  [ ! -f "$file" ] || cp "$file" "$out/licences/${file//\//-}"
done)
# CMake leaves the JIT and more as loose objects outside libJavaScriptCore.a. Archive every object
# the engine's own shell links, apart from the shell itself.
(cd "$work/build" && ninja -t commands bin/jsc | tail -1 | tr ' ' '\n' | grep '\.o$' | grep -v '/shell/CMakeFiles/' \
  | xargs ar qcs "$out/lib/libJavaScriptCoreObjects.a")
echo "$stamp" > "$out/STAMP"
echo "engine: built $WEBKIT_TAG into $out"
