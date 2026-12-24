#!/usr/bin/env bash
# node:test: the report of a test file, as Node prints it but for times, places and stacks.
#   tests/nodetest/run.sh [--node]     with --node: writes what Node prints
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd) bao=$here/../../build/bao
cd "$here" || exit 1
plain() { sed -E 's/ ?\([0-9.]+ms\)//; s/duration_ms.*//; s/ \[ERR_ASSERTION\]//; s/(mjs:[0-9]+):[0-9]+/\1/; s/[[:space:]]+$//' | grep -vE '^ +(at |diff:|operator:|\}|$)' | sed -E "s/ \{$//; s/,$//"; }
if [ "${1:-}" = --node ]; then node all.test.mjs | plain > all.out; exit; fi
"$bao" all.test.mjs > /tmp/nodetest.$$; code=$?
plain < /tmp/nodetest.$$ | diff all.out - && [ $code = 1 ] && echo "ok   node:test" || { echo "FAIL node:test ($code)"; exit 1; }
rm -f /tmp/nodetest.$$
counted=$("$bao" test all.test.mjs 2>&1 | grep -E '^ [0-9]+ (pass|skip|todo|fail)' | tr -s '\n ' ' ')
[ "$counted" = ' 6 pass 1 skip 1 todo 3 fail ' ] && echo "ok   node:test in bao test" || { echo "FAIL node:test in bao test:$counted"; exit 1; }
