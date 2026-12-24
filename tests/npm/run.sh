#!/usr/bin/env bash
# Installs popular packages from npm, the versions in bao.lock, and does something small with each.
# Every program must print what it printed on Node: `run.sh --node` writes expected.out again.
#   run.sh [name...]
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
bao=${BAO:-$here/../../build/bao} runtime=
[ "${1:-}" = --node ] && { runtime=node; shift; }
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
cp "$here"/{package.json,bao.lock,programs.mjs} "$tmp" && cd "$tmp" || exit 1
timeout 300 "$bao" ci > log 2>&1 || { tail -5 log; echo "cannot install"; exit 1; }
export TZ=UTC NO_COLOR=1; unset DEBUG
one() { timeout 60 ${runtime:-"$bao"} programs.mjs "$1" > "out.${1//\//_}" 2>&1 || echo "exit code $?" >> "out.${1//\//_}"; }
[ $# -gt 0 ] && names=("$@") || mapfile -t names < <(${runtime:-"$bao"} programs.mjs)
for name in "${names[@]}"; do
  while [ "$(jobs -rp | wc -l)" -ge "$(nproc)" ]; do wait -n; done
  one "$name" &
done
wait
if [ -n "$runtime" ]; then for name in "${names[@]}"; do echo "== $name"; cat "out.${name//\//_}"; done > "$here/expected.out"; exit; fi
passed=0
for name in "${names[@]}"; do
  if diff <(awk -v n="== $name" '/^== /{on = $0 == n; next} on' "$here/expected.out") "out.${name//\//_}" > diff.txt; then passed=$((passed + 1)); else
    echo "FAIL $name"; head -12 diff.txt | cut -c1-300
  fi
done
echo "$passed of ${#names[@]} packages work"
[ $passed = ${#names[@]} ]
