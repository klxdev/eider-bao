#!/usr/bin/env bash
# Downloads the engine that .github/workflows/portable.yml built and published, into engine/out,
# instead of compiling it. Fails, and changes nothing, when there is none for this pin, these
# patches and this machine, or when it is not what engine/prebuilt says.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=$here/out
target=$(uname -s | tr '[:upper:]' '[:lower:]')-$(uname -m)
stamp=$(cat "$here/pin.sh" "$here/build.sh" "$here"/patches/*.patch | sha256sum | cut -c1-16) # as in build.sh
[ "$(cat "$out/STAMP" 2>/dev/null)" = "$stamp" ] && exit 0
sum=$(awk -v s="$stamp" -v t="$target" '$1 == s && $2 == t { print $3 }' "$here/prebuilt")
[ -n "$sum" ] || { echo "engine: none is published for $stamp on $target" >&2; exit 1; }
new=$(mktemp -d "$here/fetch.XXXXXX")
trap 'rm -rf "$new"' EXIT
curl -fsSL --retry 3 -o "$new/engine.tar.gz" \
  "${BAO_ENGINE_URL:-https://github.com/klxdev/eider-bao/releases/download}/engine-$stamp/engine-$stamp-$target.tar.gz"
echo "$sum  $new/engine.tar.gz" | sha256sum --check --quiet >&2
mkdir "$new/out"
tar -xzf "$new/engine.tar.gz" -C "$new/out"
[ "$(cat "$new/out/STAMP")" = "$stamp" ] || { echo "engine: the archive is of another engine" >&2; exit 1; }
rm -rf "$out"
mv "$new/out" "$out"
echo "engine: downloaded $stamp"
