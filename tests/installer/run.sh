#!/usr/bin/env bash
# install.sh, with releases made here of a program that only says its version.
set -uo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf "$tmp"' EXIT
failed=0
check() { [ "$2" = "$3" ] || { printf 'FAIL installer: %s\n  expected: %s\n  actual:   %s\n' "$1" "$2" "$3"; failed=1; }; }
has() { [[ $3 == *"$2"* ]] || { printf 'FAIL installer: %s\n  expected: ... %s ...\n  actual:   %s\n' "$1" "$2" "$3"; failed=1; }; }
name=bao-linux-$(uname -m)

release() { # version directory what the program does
  local dir=$tmp/releases/$2
  mkdir -p "$dir" "$tmp/pack/$name/licences"
  printf '#!/bin/sh\n%s\n' "$3" > "$tmp/pack/$name/bao"; chmod +x "$tmp/pack/$name/bao"
  echo "$1" > "$tmp/pack/$name/licences/some"
  tar -C "$tmp/pack" -czf "$dir/$name.tar.gz" "$name"
  (cd "$dir" && sha256sum "$name.tar.gz" > SHA256SUMS)
}
release 0.0.1 download/v0.0.1 'echo 0.0.1'
release 0.0.2 latest/download 'echo 0.0.2'
release 0.0.3 download/v0.0.3 'echo no such library >&2; exit 127'
release 0.0.4 download/v0.0.4 'echo 0.0.4'
echo more >> "$tmp/releases/download/v0.0.4/$name.tar.gz"

export BAO_RELEASES=file://$tmp/releases HOME="$tmp/a home"
unset BAO_INSTALL
mkdir "$HOME"
install() { sh "$root/install.sh" "$@" 2>&1; }

text=$(install --version v0.0.1); check 'a version' 0 $?
has 'says where' "Installed bao 0.0.1 as $HOME/.bao/bin/bao" "$text"
has 'says how to reach it' "export PATH=\"$HOME/.bao/bin:\$PATH\"" "$text"
check 'is there' 0.0.1 "$("$HOME/.bao/bin/bao" -v)"
mkdir "$HOME/.bao/cache"
text=$(PATH="$HOME/.bao/bin:$PATH" install); check 'the newest, over it' 0 $?
check 'needs no more to be said' "Installed bao 0.0.2 as $HOME/.bao/bin/bao" "$(tail -1 <<< "$text")"
check 'is the newest' 0.0.2 "$("$HOME/.bao/bin/bao" -v)"
check 'has its licences' 0.0.2 "$(cat "$HOME/.bao/doc/licences/some")"
text=$(install --version 0.0.3); check 'one that does not start' 1 $?
has 'says why' 'no such library' "$text"
text=$(install --version 0.0.4); check 'a damaged one' 1 $?
has 'says so' 'the download is damaged' "$text"
text=$(install --version 9.9.9); check 'one there is not' 1 $?
has 'asks about it' 'is there a version 9.9.9?' "$text"
check 'leaves what was there' 0.0.2 "$("$HOME/.bao/bin/bao" -v)"
check 'and nothing else' 'bin cache doc' "$(ls "$HOME/.bao" | xargs)"
text=$(install --dir "$tmp/other"); check 'another directory' 0 $?
check 'is in it' 0.0.2 "$("$tmp/other/bin/bao" -v)"
text=$(install --prefix /x); check 'an unknown option' 1 $?
exit $failed
