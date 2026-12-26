#!/usr/bin/env bash
# Runs build/bao against the module and server tests. Needs curl, and port 8931 free.
set -uo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
bao=$root/build/bao
tmp=$(mktemp -d)
server=
running=()
trap '[ -n "$server" ] && kill "$server" 2>/dev/null; rm -rf "$tmp"' EXIT
failed=0
check() { # name expected actual
  if [ "$2" != "$3" ]; then
    printf 'FAIL %s\n  expected: %s\n  actual:   %s\n' "$1" "$2" "$3"
    failed=1
  fi
}

check "es modules" "$(cat "$root/tests/run/esm/expected.out")" "$("$bao" run "$root/tests/run/esm/main.mjs" 2>&1)"
check "a path relative to the working directory" "$(cat "$root/tests/run/esm/expected.out")" \
  "$(cd "$root/tests/run/esm" && "$bao" main.mjs 2>&1)"

for t in timers immediates read engine; do
  check "event loop: $t" "$(cat "$root/tests/run/loop/$t.out")" "$(timeout 30 "$bao" "$root/tests/run/loop/$t.mjs" 2>&1)"
done

error() { # name source expected-first-line-fragment
  printf '%s\n' "$2" > "$tmp/case.mjs"
  local out code
  out=$(timeout 10 "$bao" "$tmp/case.mjs" 2>&1); code=$?
  check "$1: exit code" 1 "$code"
  case $out in
    *"$3"*) ;;
    *) check "$1: message" "... $3 ..." "$out" ;;
  esac
}
error "missing file" "import './nope.mjs';" "Cannot import \"./nope.mjs\""
error "package import" "import 'react';" "the package react is not installed"
error "uncaught error" "throw new Error('boom');" "error: Error: boom"
error "syntax error" "let a;
  a = = 1;" "case.mjs:2:7
      a = = 1;
          ^"
printf 'let x = 1;\nlet é = 2, = 3;\n' > "$tmp/bad.mjs"
error "syntax error in an import" "import './bad.mjs';" "/bad.mjs:2:12"
printf '{"a" 1}' > "$tmp/bad.json"
error "bad JSON module" "import x from './bad.json' with { type: 'json' };" "/bad.json"
error "unhandled rejection" "Promise.reject(new Error('nobody')); setInterval(() => {}, 1);" "error: Error: nobody"
error "unhandled rejection, later" "setTimeout(async () => { throw new Error('nobody'); }, 5); setInterval(() => {}, 1);" "error: Error: nobody"
error "unhandled rejection of a file operation" "(await import('node:fs/promises')).readFile('/no/such/file'); setInterval(() => {}, 1);" "/no/such/file"
error "uncaught error in a microtask" "queueMicrotask(() => { throw new Error('micro'); }); setInterval(() => {}, 1);" "error: Error: micro"
error "uncaught error in an immediate" "setImmediate(() => { throw new Error('soon'); }); setInterval(() => {}, 1);" "error: Error: soon"
error "cause" "throw new Error('outer', { cause: new TypeError('inner', { cause: 'text' }) });" "caused by: TypeError: inner"
error "cause of a cause" "throw new Error('outer', { cause: new TypeError('inner', { cause: 'text' }) });" "caused by: text"
error "aggregate" "await Promise.any([Promise.reject(new Error('one')), Promise.reject(new Error('two'))]);" "error: Error: two"
error "circular cause" "const e = new Error('loop'); e.cause = e; throw e;" "an error printed above"
error "a thrown value without text" "throw Object.create(null);" "cannot be converted to text"
error "a thrown symbol" "throw Symbol('s');" "Symbol(s)"
printf "%s\n" "const p = Promise.reject(new Error('x')); await null; p.catch(() => console.log('handled'));" > "$tmp/ok.mjs"
check "a rejection handled in the same turn" handled "$(timeout 10 "$bao" "$tmp/ok.mjs" 2>&1)"
error "never settles" "await new Promise(() => {});" "nothing will settle"
error "never settles, after a timer" "setTimeout(() => {}, 5); await new Promise(() => {});" "nothing will settle"
error "rejects after a wait" "setInterval(() => {}, 1); await new Promise((_, no) => setTimeout(() => no(new Error('late')), 5));" "error: Error: late"
error "uncaught error in a timer" "setInterval(() => {}, 1); setTimeout(() => { throw new Error('in a timer'); }, 5);" "error: Error: in a timer"
error "setTimeout without a function" "setTimeout('code');" "The \"callback\" argument must be of type function"

"$bao" "$root/tests/serve/server.mjs" 2>"$tmp/server.log" &
server=$!
url=http://127.0.0.1:8931
for _ in $(seq 100); do curl -sf -o /dev/null "$url/" && break; sleep 0.1; done
get() { curl -s -m 5 -w ' [%{http_code}]' "$url$1"; }
check "GET" "GET /a?b=1 [200]" "$(get '/a?b=1')"
check "POST" "POST /x" "$(curl -s -m 5 -X POST "$url/x")"
check "async handler" "async ok [201]" "$(get /async)"
for path in /throw /reject /late-reject /wrong; do
  check "$path" "Internal Server Error [500]" "$(get $path)"
done
check "a handler that waits for a timer" "slept [200]" "$(get /sleep)"
check "a handler that waits for a file" "$(wc -c < "$root/tests/serve/server.mjs" | tr -d ' ') [200]" "$(get /read)"
slow=()
for _ in $(seq 20); do get /slow > /dev/null & slow+=($!); done
check "answers while other requests wait" "GET /quick [200]" "$(curl -s -m 0.4 -w ' [%{http_code}]' "$url/quick")"
start=$(date +%s%N); wait "${slow[@]}"
[ $(( ($(date +%s%N) - start) / 1000000 )) -lt 2000 ] || check "waiting requests overlap" "under 2 s" "more"
check "a handler that never answers" " [000]" "$(curl -s -m 0.3 -w ' [%{http_code}]' "$url/never")"
check "large UTF-8 body" 2000000 "$(curl -s -m 10 "$url/big" | wc -c | tr -d ' ')"
check "content type" "text/html" "$(curl -s -m 5 -o /dev/null -w '%{content_type}' "$url/html")"
check "one Content-Type header" 1 "$(curl -s -m 5 -D - -o /dev/null "$url/html" | grep -ci '^content-type:')"
check "still serving after errors" "GET /last [200]" "$(get /last)"

check "a server from start to stop" "$(cat "$root/tests/serve/life.out")" "$(timeout 30 "$bao" "$root/tests/serve/life.mjs" 2>&1)"
check "requests, answers and the transpiler" "$(cat "$root/tests/serve/request.out")" "$(timeout 30 "$bao" "$root/tests/serve/request.mjs" 2>&1)"

check "WebSockets, streams, TLS and Unix sockets" "$(cat "$root/tests/serve/sockets.out")" "$(timeout 30 "$bao" "$root/tests/serve/sockets.mjs" 2>/dev/null)"
check "Bao.file, Bao.write, Bao.spawn, routes and SIGTERM" "$(cat "$root/tests/serve/bao.out")" "$(timeout 30 "$bao" "$root/tests/serve/bao.mjs" 2>&1)"
check "clients that leave before the answer" "$(cat "$root/tests/serve/departed.out")" "$(timeout 30 "$bao" "$root/tests/serve/departed.ts" 2>&1)"
# With one CPU the event loop serves plain requests itself (host/direct.cpp), which has to look the same.
cpu=$(taskset -cp $$ 2>/dev/null | sed 's/.*: //; s/[-,].*//')
if [ -n "$cpu" ]; then
  answers() { # name command...: what onecpu.mjs gets from a server that is started with the command
    local name=$1; shift
    "$@" "$bao" "$root/tests/serve/plain.mjs" "$tmp/$name.file" > "$tmp/$name.port" 2>&1 & local server=$!
    for _ in $(seq 200); do [ -s "$tmp/$name.port" ] && break; sleep 0.05; done
    timeout 60 "$bao" "$root/tests/serve/onecpu.mjs" "$(cat "$tmp/$name.port")" > "$tmp/$name.out" 2>&1
    kill "$server" 2>/dev/null; wait "$server" 2>/dev/null
  }
  answers all env & all=$!
  answers one taskset -c "$cpu" & wait $! "$all"
  check "requests on one CPU are all answered" "many at once, wrong: 0" "$(grep "many at once" "$tmp/one.out")"
  check "one CPU answers as several do" "" "$(diff "$tmp/all.out" "$tmp/one.out" 2>&1 | head -40)"
  for t in life.mjs request.mjs bao.mjs departed.ts; do
    check "on one CPU: $t" "$(cat "$root/tests/serve/${t%.*}.out")" "$(timeout 30 taskset -c "$cpu" "$bao" "$root/tests/serve/$t" 2>&1)"
  done
  check "on one CPU: sockets.mjs" "$(cat "$root/tests/serve/sockets.out")" "$(timeout 30 taskset -c "$cpu" "$bao" "$root/tests/serve/sockets.mjs" 2>/dev/null)"
fi
check "Worker, and servers in threads" "$(cat "$root/tests/serve/worker.out")" "$(timeout 60 "$bao" "$root/tests/serve/worker.mjs" 2>&1)"

out=$(timeout 10 "$bao" "$root/tests/serve/server.mjs" 2>&1); code=$?
check "port in use: exit code" 1 "$code"
case $out in *"cannot listen on port 8931"*) ;; *) check "port in use: message" "... cannot listen ..." "$out" ;; esac

# These do not depend on each other.
suites=(packages.sh installer/run.sh typescript/run.sh api/run.sh install/run.sh node/run.sh node/process.sh commonjs/run.sh fetch/run.sh cli/run.sh nodetest/run.sh bundle/quick.sh compile/run.sh)
for suite in "${suites[@]}"; do
  { "$root/tests/$suite" > "$tmp/${suite//\//-}.log" 2>&1 || touch "$tmp/failed"; } &
  running+=($!)
done
wait "${running[@]}"
for suite in "${suites[@]}"; do cat "$tmp/${suite//\//-}.log"; done
[ -e "$tmp/failed" ] && failed=1

[ $failed = 0 ] && echo "all tests passed"
exit $failed
