#!/usr/bin/env bash
# Runs those of Node's own tests that bao passes (tests/nodejs/passing), at a fixed version, and
# fails if one no longer does. The tests are kept in $BAO_NODE_TESTS, or in ~/.cache/bao-node-tests.
#   tests/nodejs/run.sh [regex of names]     only some of them
#   tests/nodejs/run.sh --fetch            only gets the tests
#   LIST=file tests/nodejs/run.sh          only those that are in the file
#   tests/nodejs/run.sh --all [regex]        every test, those that fail too, and how many pass for
#                                            each module; writes `passing` and RESULTS.md again when
#                                            there is no regex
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
[ "${1:-}" = --fetch ] && exit 0
all=; [ "${1:-}" = --all ] && { all=1; shift; }
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
export out bao=${BAO:-$here/../../build/bao} limit=${LIMIT:-20}
bao=$(realpath "$bao")
cd "$tests/test/parallel"
# Some that pass only most of the time are not in the list: test-http-writable-true-after-close.js (which of
# two connections is heard first is up to threads here), test-net-write-after-close.js (a socket hears a
# little later than in Node that its own end has gone out) and test-tls-fast-writing.js (it expects one
# piece of data before the other end sees `drain`),
# and test-tls-use-after-free-regression.js (a client that breaks off takes requests with it that the server
# has not read yet).
# Those about Node's insides, its options and V8 say nothing of bao.
if [ -n "$all" ]; then
  ls | grep -E '^test-.*\.m?js$' | while read -r f; do grep -qE 'internal/|internalBinding|expose.internals|allow-natives|Flags:.*--(experimental|permission|test|inspect|v8|harmony|stack|max|no-)|%[A-Z][a-zA-Z]+\(|expose_gc|expose-gc|getHeapSnapshot' "$f" || echo "$f"; done
elif [ -n "${LIST:-}" ]; then grep -xFf "$LIST" "$here/passing"
else cat "$here/passing"; fi | grep -E "${1:-.}" > "$out/list"
# Each in a process namespace of its own where that is allowed, so that nothing stays behind.
export apart=; unshare -Ur --pid --fork --kill-child --mount-proc true 2>/dev/null && apart="unshare -Ur --pid --fork --kill-child --mount-proc"
one() {
  # A second time alone does not hide a failure, but a busy machine. One that is new to the list
  # has to pass three times.
  known=1; grep -qxF "$1" "$here/passing" || known=
  for try in 1 2 3; do
    mkdir -p "$out/tmp$2"
    NODE_TEST_DIR=$out/tmp$2 TEST_THREAD_ID=$2 TEST_SERIAL_ID=$2 timeout -s KILL "$limit" $apart sh -c '"$0" "$1"; exit $?' "$bao" "$1" > "$out/$1.log" 2>&1 < /dev/null
    code=$?
    chmod -R u+rwx "$out/tmp$2" 2>/dev/null; rm -rf "$out/tmp$2"
    grep -aq '^1..0 # Skipped' "$out/$1.log" && code=skip
    [ "$code" = skip ] && break
    if [ -n "$known" ]; then { [ "$code" = 0 ] || [ $try = 2 ]; } && break
    else [ "$code" = 0 ] || break; fi
  done
  echo "$code $1" >> "$out/results"
}
export -f one; export here
# Some tests fill the memory until V8's limit stops them, which bao does not have: two of them at once
# have brought a machine down. None that passes needs so much.
while sleep 0.5; do ps -eo pid=,rss=,args= | awk -v bao="$bao" '$2 > 6500000 && $3 == bao { print $1 }' | xargs -r kill -9; done 2>/dev/null &
guard=$!
trap 'kill $guard 2>/dev/null; rm -rf "$out"' EXIT
awk '{ print $0, NR }' "$out/list" | xargs -P "${JOBS:-$(nproc)}" -L 1 bash -c 'one "$0" "$1"' 2>/dev/null
passed=$(grep -c '^0 ' "$out/results") failed=$(grep -vc '^\(0\|skip\) ' "$out/results")
if [ -n "$all" ]; then
  [ -z "${1:-}" ] && grep '^0 ' "$out/results" | cut -d' ' -f2 | grep -vxE 'test-net-write-after-close.js|test-tls-fast-writing.js' | LC_ALL=C sort > "$here/passing"
  # For each module, by the names of the tests.
  table=$(sort -k2 "$out/results" | awk '
    BEGIN {
      split("assert async_hooks buffer child_process cluster console crypto dgram diagnostics_channel dns domain events fs http http2 https module net os path perf_hooks process querystring readline repl stream string_decoder timers tls url util v8 vm worker_threads zlib", names, " ")
      for (i in names) known[names[i]] = names[i]
      split("async=async_hooks asyncresource=async_hooks child=child_process cli=process stdin=process stdout=process stdio=process signal=process next=process diagnostics=diagnostics_channel event=events eventtarget=events eventemitter=events file=fs filehandle=fs fastutf8stream=fs listen=net socket=net pipe=net perf=perf_hooks performance=perf_hooks promise=process require=module string=string_decoder stream2=stream stream3=stream readable=stream webstream=webstreams webstreams=webstreams whatwg=web_APIs blob=buffer webcrypto=webcrypto worker=worker_threads runner=test", more, " ")
      for (i in more) { split(more[i], pair, "="); known[pair[1]] = pair[2] }
    }
    { name = $2; sub(/^test-/, "", name); sub(/[^a-z0-9].*/, "", name); m = (name in known) ? known[name] : "~"
      if ($1 == "skip") next; all[m]++; if ($1 == "0") good[m]++ }
    END { for (m in all) printf "%s %d %d %d\n", m, good[m], all[m], 100 * good[m] / all[m] }' | LC_ALL=C sort | sed 's/^~/others/;s/^web_APIs/web APIs/' |
    sed -E 's/^(.*) ([0-9]+) ([0-9]+) ([0-9]+)$/| \1 | \2 | \3 | \4 % |/')
  echo "$table"
  [ -z "${1:-}" ] && printf '# %s\n\n%s\n\n| Module | Pass | Tests | |\n|---|--:|--:|--:|\n%s\n| **all** | %s | %s | %s %% |\n' "Node's own tests on bao" \
    "Node $version's \`test/parallel\`, without the tests that need Node's internals or its experimental options, and those that skip themselves. \`tests/nodejs/run.sh --all\` writes this; the ones that pass are in \`passing\`, and CI runs them." \
    "$table" "$passed" "$((passed + failed))" "$((100 * passed / (passed + failed)))" > "$here/RESULTS.md"
  echo "$passed pass, $failed fail, $(grep -c '^skip ' "$out/results") skip themselves"
  exit 0
fi
# These skip themselves where the machine lacks something, as CI's do: an interface with a link-local
# address, and h2load.
for name in test-dgram-udp6-link-local-address.js test-http2-tls-disconnect.js; do
  grep -qxF "skip $name" "$out/results" || continue
  echo "$name skips itself on this machine"
  sed -i "/^skip $name\$/d" "$out/results"
  sed -i "/^$name\$/d" "$out/list"
done
grep -v '^0 ' "$out/results" | while read -r code name; do echo "FAIL $name ($code)"; head -c 1500 "$out/$name.log"; echo; done
echo "$passed of $(wc -l < "$out/list") pass"
[ "$passed" = "$(wc -l < "$out/list")" ]
