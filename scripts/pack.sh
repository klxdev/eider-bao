#!/usr/bin/env bash
# Packs build/bao for a release: build/release/bao-linux-<arch>.tar.gz, with the licences of what is in it.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
name=bao-linux-$(uname -m)
out=$root/build/release
rm -rf "$out"
mkdir -p "$out/$name/licences"
strip -o "$out/$name/bao" "$root/build/bao"
cp "$root/LICENSE" "$root/NOTICE.md" "$root/README.md" "$out/$name/"
cp -R "$root/engine/out/licences/." "$root/codecs/out/licences/." "$root/licences/." "$out/$name/licences/"
tar -C "$out" --owner=0 --group=0 -cf - "$name" | gzip -9 > "$out/$name.tar.gz"
rm -r "${out:?}/$name"
echo "packed $out/$name.tar.gz"
