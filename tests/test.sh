#!/usr/bin/env bash
# Runs build/bao against the module and server tests. Needs curl, and port 8931 free.
set -uo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
bao=$root/build/bao
tmp=$(mktemp -d)
server=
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

error() { # name source expected-first-line-fragment
  printf '%s\n' "$2" > "$tmp/case.mjs"
  local out code
  out=$("$bao" "$tmp/case.mjs" 2>&1); code=$?
  check "$1: exit code" 1 "$code"
  case $out in
    *"$3"*) ;;
    *) check "$1: message" "... $3 ..." "$out" ;;
  esac
}
error "missing file" "import './nope.mjs';" "Cannot import \"./nope.mjs\""
error "package import" "import 'react';" "package imports are not supported yet"
error "uncaught error" "throw new Error('boom');" "error: Error: boom"
error "syntax error" "const = 1;" "SyntaxError"
error "never settles" "await new Promise(() => {});" "nothing will settle"

"$bao" "$root/tests/serve/server.mjs" 2>"$tmp/server.log" &
server=$!
url=http://127.0.0.1:8931
for _ in $(seq 100); do curl -sf -o /dev/null "$url/" && break; sleep 0.1; done
get() { curl -s -m 5 -w ' [%{http_code}]' "$url$1"; }
check "GET" "GET /a?b=1 [200]" "$(get '/a?b=1')"
check "POST" "POST /x" "$(curl -s -m 5 -X POST "$url/x")"
check "async handler" "async ok [201]" "$(get /async)"
for path in /throw /reject /never /wrong; do
  check "$path" "Internal Server Error [500]" "$(get $path)"
done
check "large UTF-8 body" 2000000 "$(curl -s -m 10 "$url/big" | wc -c | tr -d ' ')"
check "content type" "text/html" "$(curl -s -m 5 -o /dev/null -w '%{content_type}' "$url/html")"
check "one Content-Type header" 1 "$(curl -s -m 5 -D - -o /dev/null "$url/html" | grep -ci '^content-type:')"
check "still serving after errors" "GET /last [200]" "$(get /last)"

out=$("$bao" "$root/tests/serve/server.mjs" 2>&1); code=$?
check "port in use: exit code" 1 "$code"

[ $failed = 0 ] && echo "all tests passed"
exit $failed
