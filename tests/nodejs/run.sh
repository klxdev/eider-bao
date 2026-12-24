#!/usr/bin/env bash
# Runs those of Node's own tests that bao passes (tests/nodejs/passing), at a fixed version, and
# fails if one no longer does. The tests are kept in $BAO_NODE_TESTS, or in ~/.cache/bao-node-tests.
#   tests/nodejs/run.sh [regex of names]     only some of them
#   tests/nodejs/run.sh --all [regex]        every test, those that fail too; writes `passing` again
#                                            when there is no regex
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
version=v26.14.0
tests=${BAO_NODE_TESTS:-$HOME/.cache/bao-node-tests}
if [ "$(cat "$tests/version" 2>/dev/null)" != "$version" ]; then
  mkdir -p "$tests"
  git -C "$tests" init -q
  git -C "$tests" sparse-checkout set --no-cone /test/parallel /test/common /test/fixtures
  git -C "$tests" fetch -q --depth 1 --filter=blob:none https://github.com/nodejs/node.git "refs/tags/$version" && git -C "$tests" checkout -q FETCH_HEAD || exit 1
  echo "$version" > "$tests/version"
fi
all=; [ "${1:-}" = --all ] && { all=1; shift; }
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
export out bao=${BAO:-$here/../../build/bao} limit=${LIMIT:-20}
bao=$(realpath "$bao")
cd "$tests/test/parallel"
# Two that pass only most of the time are not in the list: test-net-write-after-close.js (a socket hears a
# little later than in Node that its own end has gone out) and test-tls-fast-writing.js (it expects one
# piece of data before the other end sees `drain`).
# Those about Node's insides, its options and V8 say nothing of bao.
if [ -n "$all" ]; then
  ls | grep -E '^test-.*\.m?js$' | while read -r f; do grep -qE 'internal/|internalBinding|expose.internals|allow-natives|Flags:.*--(experimental|permission|test|inspect|v8|harmony|stack|max|no-)|%[A-Z][a-zA-Z]+\(|expose_gc|expose-gc|getHeapSnapshot' "$f" || echo "$f"; done
else cat "$here/passing"; fi | grep -E "${1:-.}" > "$out/list"
# Each in a process namespace of its own where that is allowed, so that nothing stays behind.
export apart=; unshare -Ur --pid --fork --kill-child --mount-proc true 2>/dev/null && apart="unshare -Ur --pid --fork --kill-child --mount-proc"
one() {
  for try in 1 2; do # a second time alone does not hide a failure, but a busy machine
    mkdir -p "$out/tmp$2"
    NODE_TEST_DIR=$out/tmp$2 TEST_THREAD_ID=$2 TEST_SERIAL_ID=$2 timeout -s KILL "$limit" $apart sh -c '"$0" "$1"; exit $?' "$bao" "$1" > "$out/$1.log" 2>&1 < /dev/null
    code=$?
    chmod -R u+rwx "$out/tmp$2" 2>/dev/null; rm -rf "$out/tmp$2"
    grep -aq '^1..0 # Skipped' "$out/$1.log" && code=skip
    [ "$code" = 0 ] && break
    [ -n "$all" ] && break
  done
  echo "$code $1" >> "$out/results"
}
export -f one; export all
awk '{ print $0, NR }' "$out/list" | xargs -P "${JOBS:-$(nproc)}" -L 1 bash -c 'one "$0" "$1"' 2>/dev/null
passed=$(grep -c '^0 ' "$out/results") failed=$(grep -vc '^\(0\|skip\) ' "$out/results")
if [ -n "$all" ]; then
  [ -z "${1:-}" ] && grep '^0 ' "$out/results" | cut -d' ' -f2 | LC_ALL=C sort > "$here/passing"
  echo "$passed pass, $failed fail, $(grep -c '^skip ' "$out/results") skip themselves"
  exit 0
fi
grep -v '^0 ' "$out/results" | while read -r code name; do echo "FAIL $name ($code)"; head -c 1500 "$out/$name.log"; echo; done
echo "$passed of $(wc -l < "$out/list") pass"
[ "$passed" = "$(wc -l < "$out/list")" ]
