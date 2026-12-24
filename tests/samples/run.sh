#!/usr/bin/env bash
# Runs the sample programs and counts how many work: install the packages, run the file.
#   run.sh [--npm] [sample...]    with build/bao; --npm installs with npm, not `bao install`
#   run.sh --bundle [sample...]   puts each in one file with `bao build --minify` and runs that
#   run.sh --node [sample...]     with Node, to check the samples themselves
# `passing` lists the samples that must work. A sample that fails but is on the list, or works
# but is not, is an error, so the list always says how far bao is.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
bao=${BAO:-$here/../../build/bao}
runtime=bao install=bao bundle=
while [[ ${1:-} == --* ]]; do
  case $1 in
    --npm) install=npm ;;
    --bundle) bundle=1 ;;
    --node) runtime=node install=npm ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
  shift
done
[ $# -gt 0 ] && names=("$@") || { cd "$here" && names=(*/) && names=("${names[@]%/}"); }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
npm_install() { npm install --ignore-scripts --no-audit --no-fund --no-package-lock --loglevel=error "$@"; }
if [ $runtime = node ]; then
  cp "$here/on-node.mjs" "$tmp"
  echo '{"private":true}' > "$tmp/package.json"
  (cd "$tmp" && npm_install tsx@4) > /dev/null || exit 1
fi

one() { # sample: writes its result to $tmp/<sample>.result
  local name=$1 dir=$tmp/$1 main=main.ts args=() more=() want=0 code
  if [ $runtime = node ] && [ -f "$here/$name/bao-only" ]; then echo "ok (not run on Node)" > "$dir.result"; return; fi
  cp -r "$here/$name" "$dir" && cd "$dir" || return
  [ -f main.tsx ] && main=main.tsx
  [ -f args ] && read -ra args < args
  [ -f exit ] && want=$(< exit)
  if grep -q '"dependencies"' package.json; then
    if [ $install = npm ]; then npm_install; else timeout 120 "$bao" install; fi > "$dir.log" 2>&1 ||
      { echo "cannot install: $(grep -m1 . "$dir.log")" > "$dir.result"; return; }
  fi
  if [ -n "$bundle" ]; then
    # `bundle` has more options, or `no` and why: a program that opens its own sources
    [ -f bundle ] && read -ra more < bundle
    if [ "${more[0]:-}" = no ]; then echo "ok (not bundled: ${more[*]:1})" > "$dir.result"; return; fi
    "$bao" build $main --minify "${more[@]}" --outfile bundle.js > "$dir.log" 2>&1 || { echo "cannot build: $(head -3 "$dir.log")" > "$dir.result"; return; }
    main=bundle.js
  fi
  if [ $runtime = node ]; then
    timeout 60 node --import tsx --import ../on-node.mjs $main "${args[@]}"
  else
    timeout 60 "$bao" $main "${args[@]}"
  fi > "$dir.out" 2> "$dir.err"
  code=$?
  if [ $code != "$want" ]; then
    echo "exit code $code, expected $want: $(grep -m1 . "$dir.err")" > "$dir.result"
  elif ! diff "$here/$name/expected.out" "$dir.out" > "$dir.diff"; then
    { echo "wrong output"; head -3 "$dir.err"; head -10 "$dir.diff" | cut -c1-200; } > "$dir.result"
  elif [ $runtime = bao ] && grep -q '"test":' package.json && ! PATH=$(dirname "$bao"):$PATH "$bao" run test --ci > "$dir.log" 2>&1; then
    { echo "its tests fail"; grep -A8 -m3 '✗\|error' "$dir.log"; } > "$dir.result"
  else
    echo ok > "$dir.result"
  fi
}
for name in "${names[@]}"; do one "$name" & done
wait

passed=0 failed=0
for name in "${names[@]}"; do
  result=$(cat "$tmp/$name.result" 2>/dev/null || echo "no such sample")
  printf '%-12s %s\n' "$name" "$result"
  [[ $result == ok* ]] && result=ok
  [ "$result" = ok ] && passed=$((passed + 1))
  if [ $runtime = node ] || grep -qx "$name" "$here/passing"; then
    [ "$result" = ok ] || failed=1
  elif [ "$result" = ok ] && [ $install = bao ]; then
    echo "  now works: add it to tests/samples/passing"
    failed=1
  fi
done
echo "$passed of ${#names[@]} samples work"
exit $failed
