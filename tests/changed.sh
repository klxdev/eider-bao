#!/usr/bin/env bash
# Runs the tests that what changed since origin/main can break, against build/bao. CI does the same
# with each push, and runs all tests at night.
#   tests/changed.sh [--list] [base]     --list only says what it would run
# Of Node's tests: those named after a changed module, those that load it, and those of the modules that
# load it; of a group that is large, only every so many (MOST=150 of each,
# a fifth of that for the modules one step further).
set -uo pipefail
root=$(cd "$(dirname "$0")/.." && pwd); cd "$root"
only=; [ "${1:-}" = --list ] && { only=1; shift; }
base=$(git merge-base "${1:-origin/main}" HEAD) || exit 1
most=${MOST:-150}
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
{ git diff --name-only "$base"; git ls-files --others --exclude-standard; } | sort -u | grep -v '\.md$' > "$tmp/files"
[ -s "$tmp/files" ] || { echo "nothing changed that has tests"; exit 0; }
node_tests=${BAO_NODE_TESTS:-$HOME/.cache/bao-node-tests}/test/parallel
suites=() names=()
suite() { for one; do [[ " ${suites[*]-} " = *" $one "* ]] || suites+=("$one"); done; }
some() { awk -v most="$most" '{ all[NR] = $0 } END { step = NR > most ? NR / most : 1; for (i = 1; i <= NR; i += step) print all[int(i)] }'; }
named() { grep -E "^test-($1)" tests/nodejs/passing | some >> "$tmp/node"; }
loading() { # the tests that load a module
  [ -d "$node_tests" ] && (cd "$node_tests" && xargs grep -lE "(require\(|from )['\"](node:)?$1['\"]" < "$root/tests/nodejs/passing" 2>/dev/null) | some >> "$tmp/node"
}
: > "$tmp/node"
tests/nodejs/run.sh --fetch || exit 1
while read -r file; do
  case $file in
    js/node/*|js/bao/*)
      module=${file#js/*/}; module=${module%.js}; kind=${file#js/}; kind=${kind%%/*}
      suite test.sh
      case $module in module) suite npm/run.sh ;; build|test) suite bundle/run.sh ;; esac
      name=${module%%/*}; name=${name#_}; name=${name%%_*}
      [ "$kind" = node ] && { named "${name//_/-}"; loading "$module"; }
      [ "$module" = string_decoder ] && named string-decoder
      # And one step further: the modules that load this one.
      [ "$kind" = bao ] && wanted="bao:$module" || wanted=$module
      for user in $(cd js/node && grep -lE "require\('$wanted'\)" -- *.js); do user=${user%.js}; user=${user#_}; names+=("${user%%_*}"); done ;;
    js/url.js|js/pattern.js) suite test.sh wpt/run.sh; named 'url|whatwg-url|messag|broadcast' ;;
    js/http.js) suite test.sh wpt/run.sh; named 'fetch|whatwg-headers|blob|file' ;;
    js/streams.js) suite test.sh wpt/run.sh; named 'whatwg|webstream|stream' ;;
    js/events.js) suite test.sh wpt/run.sh; named 'event|abort' ;;
    js/encod*) suite test.sh wpt/run.sh; named 'whatwg-encoding|buffer' ;;
    js/crypto.js) suite test.sh wpt/run.sh; named 'webcrypto|crypto' ;;
    js/buffer.js) suite test.sh; named buffer; loading buffer ;;
    js/check.js|js/inspect.js|js/console.js) suite test.sh; named 'util|console|assert|repl' ;;
    js/workers.js) suite test.sh wpt/run.sh; named 'worker|messag' ;;
    js/process.js) suite test.sh; named 'process|timers|next-tick|signal|stdin|stdout|stdio' ;;
    js/modules.js) suite test.sh npm/run.sh; named 'require|module|esm' ;;
    host/cipher.cpp|host/crypto*) suite test.sh; named 'crypto|webcrypto|tls|https' ;;
    host/tls.cpp|tls/*) suite test.sh; named 'tls|https|http2' ;;
    host/names.cpp) suite test.sh; named dns ;;
    core/emit.ei|core/link.ei|core/print.ei|core/shape.ei|core/names.ei|core/build.ei) suite test.sh bundle/run.sh ;;
    host/*|core/*|js/*|engine/*|codecs/*|scripts/build.sh) # all of it stands on these
      suite test.sh samples/run.sh npm/run.sh; named '.' ;;
    tests/wpt/*) suite wpt/run.sh ;;
    tests/npm/*) suite npm/run.sh ;;
    tests/bundle/*) suite bundle/run.sh ;;
    tests/samples/*) suite samples/run.sh ;;
    tests/nodejs/passing) git diff "$base" -- "$file" | sed -n 's/^+\(test-\)/\1/p' >> "$tmp/node" ;;
    tests/nodejs/*|tests/changed.sh|.github/*) ;;
    tests/*) suite test.sh ;;
  esac
done < "$tmp/files"
for name in $(printf '%s\n' "${names[@]-}" | sort -u); do [ -z "$name" ] || most=$((most / 5)) named "${name//_/-}"; done
sort -u "$tmp/node" > "$tmp/list"
echo "$(wc -l < "$tmp/files") files changed: ${suites[*]-no suites}, and $(wc -l < "$tmp/list") of the $(wc -l < tests/nodejs/passing) Node tests that pass"
[ -n "$only" ] && exit 0
failed=0
for one in "${suites[@]-}"; do
  [ -n "$one" ] || continue
  started=$SECONDS
  if "tests/$one" > "$tmp/log" 2>&1; then echo "ok   $one ($((SECONDS - started)) s)"; else echo "FAIL $one"; grep -v "^ok " "$tmp/log" | tail -100; failed=1; fi
done
if [ -s "$tmp/list" ]; then started=$SECONDS; LIMIT=${LIMIT:-40} LIST=$tmp/list tests/nodejs/run.sh || failed=1; echo "Node's tests: $((SECONDS - started)) s"; fi
exit $failed
