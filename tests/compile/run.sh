#!/usr/bin/env bash
# `bao build --compile`: the executable is run in another directory than it was made in.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
bao=$(realpath "${BAO:-$here/../../build/bao}")
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin" "$tmp/else"; failed=0
fail() { failed=1; echo "FAIL compile: $1"; }
echo 'beside' > "$tmp/bin/beside.txt"; echo 'FROM_ENV_FILE=read' > "$tmp/else/.env"
echo "process.send({ other: process.argv.slice(2), file: import.meta.file }); process.disconnect();" > "$tmp/bin/other.mjs"
echo 'onmessage = ({ data }) => postMessage(data * 2);' > "$tmp/bin/worker.js"
for options in "" "--minify --sourcemap"; do
  # shellcheck disable=SC2086
  "$bao" build "$here/app/main.ts" --compile --outfile "$tmp/bin/app" $options > "$tmp/log" 2>&1 || { fail "build $options"; cat "$tmp/log"; }
  { (cd "$tmp/else" && ../bin/app --version 'two words' -e) 2>&1; (cd "$tmp/else" && "$tmp/bin/app" worker) 2>&1; } | diff "$here/expected.out" - || fail "what it prints ($options)"
done
# An error names the program and ends with 1.
"$tmp/bin/app" throw > "$tmp/error" 2>&1; [ $? = 1 ] || fail 'the code of an error'
grep -q "$tmp/bin/app.js:" "$tmp/error" || { fail 'the place of an error'; cat "$tmp/error"; }
# While it runs it can be made again, and a compiled program can compile another.
"$tmp/bin/app" worker > /dev/null & BAO_AS_BAO=1 "$tmp/bin/app" build "$here/app/greet.ts" --compile --outfile "$tmp/bin/app" > /dev/null || fail 'made again'; wait
size=$(($(stat -c %s "$tmp/bin/app") - $(stat -c %s "$bao")))
[ "$size" -gt 0 ] && [ "$size" -lt 1000 ] || fail "the program before is still in it ($size bytes)"
echo 'console.log(1)' > "$tmp/a.js"
(cd "$tmp" && "$bao" build a.js --compile > /dev/null && [ "$(./a)" = 1 ]) || fail 'the default name'
for wrong in "--splitting" "--target browser" "--format cjs"; do
  # shellcheck disable=SC2086
  "$bao" build "$tmp/a.js" --compile --outfile "$tmp/wrong" $wrong > /dev/null 2>&1 && fail "$wrong is accepted"
done
[ $failed = 0 ] && echo "ok   bao build --compile"
exit $failed
