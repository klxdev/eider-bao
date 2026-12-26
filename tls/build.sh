#!/usr/bin/env bash
# Builds AWS-LC's libssl from its pinned release into tls/out/{include,lib}.
# Does nothing when tls/out already matches this script and the pin.
#
# Needs: clang++ ar curl tar sha256sum.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
. "$here/pin.sh"
stamp=$(cat "$here/pin.sh" "$here/build.sh" | sha256sum | cut -c1-16)
[ "$(cat "$here/out/STAMP" 2>/dev/null)" = "$stamp" ] && exit 0
new=$(mktemp -d "$here/work.XXXXXX")
trap 'rm -rf "$new"' EXIT
mkdir -p "$new/out/lib" "$new/objects" "$new/source"
curl -fsSL --retry 3 -o "$new/source.tar.gz" "$AWSLC_URL"
echo "$AWSLC_SHA256  $new/source.tar.gz" | sha256sum --check --quiet >&2
tar -xzf "$new/source.tar.gz" -C "$new/source" --strip-components=2 "aws-lc-sys-$AWSLC_CRATE/aws-lc"
grep -q "define AWSLC_VERSION_NUMBER_STRING \"$AWSLC_VERSION\"" "$new/source/include/openssl/base.h" || { echo "tls: the source is not AWS-LC $AWSLC_VERSION" >&2; exit 1; }

# Its own list of files, without the tests.
sed -n '/^add_library(/,/^)/p' "$new/source/ssl/CMakeLists.txt" | grep -oE '[a-z0-9_]+\.(cc|c)$' | while read -r name; do
  printf '%s\0%s\0' "$new/source/ssl/$name" "$new/objects/${name%.*}.o"
done | xargs -0 -n 2 -P "${BAO_JOBS:-$(nproc)}" sh -c \
  'exec clang++ -x c++ -std=c++17 -O2 -DNDEBUG -DBORINGSSL_IMPLEMENTATION -DOPENSSL_NO_ASM -fPIC -fno-exceptions -fno-rtti -ffunction-sections -fdata-sections -w -I "$1/source/include" -I "$1/source/third_party/fiat" -c "$2" -o "$3"' sh "$new"
ar rcs "$new/out/lib/libssl.a" "$new"/objects/*.o
cp -r "$new/source/include" "$new/out/include"
echo "$stamp" > "$new/out/STAMP"
rm -rf "$here/out"
mv "$new/out" "$here/out"
echo "tls: built $stamp"
