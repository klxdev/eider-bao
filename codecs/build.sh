#!/usr/bin/env bash
# Builds zlib, Brotli and zstd from their pinned releases into codecs/out/{include,lib,licences}.
# Does nothing when codecs/out already matches this script and the pin.
#
# Needs: clang ar curl tar sha256sum.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
. "$here/pin.sh"
stamp=$(cat "$here/pin.sh" "$here/build.sh" | sha256sum | cut -c1-16)
[ "$(cat "$here/out/STAMP" 2>/dev/null)" = "$stamp" ] && exit 0
new=$(mktemp -d "$here/work.XXXXXX")
trap 'rm -rf "$new"' EXIT
mkdir -p "$new/out/include" "$new/out/lib" "$new/out/licences" "$new/objects"
fetch() { # name url checksum
  curl -fsSL --retry 3 -o "$new/$1.tar.gz" "$2"
  echo "$3  $new/$1.tar.gz" | sha256sum --check --quiet >&2
  mkdir "$new/$1"
  tar -xzf "$new/$1.tar.gz" -C "$new/$1" --strip-components=1
}
fetch zlib "$ZLIB_URL" "$ZLIB_SHA256" & a=$!
fetch brotli "$BROTLI_URL" "$BROTLI_SHA256" & b=$!
fetch zstd "$ZSTD_URL" "$ZSTD_SHA256" & c=$!
wait $a; wait $b; wait $c

zlib=$new/zlib brotli=$new/brotli/c zstd=$new/zstd/lib
sources=()
for name in adler32 crc32 deflate inffast inflate inftrees trees zutil; do sources+=("$zlib/$name.c"); done
sources+=("$brotli"/common/*.c "$brotli"/dec/*.c "$brotli"/enc/*.c "$zstd"/common/*.c "$zstd"/compress/*.c "$zstd"/decompress/*.c "$zstd"/decompress/*.S)
for source in "${sources[@]}"; do
  object=${source#"$new"/}
  printf '%s\0%s\0' "$source" "$new/objects/${object//\//-}.o"
done | xargs -0 -n 2 -P "${BAO_JOBS:-$(nproc)}" sh -c \
  'exec clang -O2 -DNDEBUG -fPIC -ffunction-sections -fdata-sections -DZSTD_MULTITHREAD -I "$1/zlib" -I "$1/brotli/c/include" -I "$1/zstd/lib" -c "$2" -o "$3"' sh "$new"
ar rcs "$new/out/lib/libcodecs.a" "$new"/objects/*.o

cp "$zlib"/zlib.h "$zlib"/zconf.h "$zstd"/zstd.h "$zstd"/zstd_errors.h "$new/out/include/"
cp -r "$brotli/include/brotli" "$new/out/include/"
cp "$zlib/LICENSE" "$new/out/licences/zlib"
cp "$new/brotli/LICENSE" "$new/out/licences/brotli"
cp "$new/zstd/LICENSE" "$new/out/licences/zstd"
echo "$stamp" > "$new/out/STAMP"
rm -rf "$here/out"
mv "$new/out" "$here/out"
echo "codecs: built $stamp"
