#!/usr/bin/env bash
# The command line: options, package.json's scripts, --watch and `bao test`. What `bao test`
# prints is compared with the .out files; `run.sh --update` writes them again.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
bao=$(realpath "${BAO:-$here/../../build/bao}")
tmp=$(mktemp -d); watcher=
trap '[ -n "$watcher" ] && kill "$watcher" 2>/dev/null; rm -rf "$tmp"' EXIT
cp -r "$here/project" "$tmp/project" && cd "$tmp/project" || exit 1
mkdir -p node_modules/.bin && ln -s ../../bin/tool.js node_modules/.bin/tool
unset CI; export NO_COLOR=1
failed=0
check() { if [ "$2" != "$3" ]; then printf 'FAIL cli: %s\n  expected: %s\n  actual:   %s\n' "$1" "$2" "$3"; failed=1; fi; }

check "--version" 0 "$("$bao" --version > /dev/null; echo $?)"
check "an unknown option" "error: unknown option --nope 2" "$("$bao" --nope 2>&1 > /dev/null | head -1) $("$bao" --nope 2> /dev/null; echo $?)"
check "--print with statements" 5 "$("$bao" -p 'let a: number = 2; const { EOL } = require("os"); a + 3;')"
check "--print" 3 "$("$bao" -p '(1 as number) + 2')"
check "--eval with arguments" "7 a b" "$("$bao" -e 'enum E { x = 7 } console.log(E.x, ...process.argv.slice(2))' a b)"
check "--eval imports" "3" "$("$bao" -e 'import { add } from "./math"; console.log(add(1, 2))')"
check "standard input" "from stdin" "$(echo 'console.log("from stdin" as string)' | "$bao" -)"
# Options of Node's
echo 'globalThis.early = module.isPreloading;' > "$tmp/early.cjs"; printf '#!/usr/bin/env bao\nlet n: number = 1;\nreturn;\n' > "$tmp/good.cts"; echo 'let = = 1;' > "$tmp/bad.js"
check "a program from standard input" "piped a" "$(echo 'console.log("piped" as string, process.argv.at(-1))' | "$bao" --no-warnings - a)"
echo 'console.log(early, module.isPreloading)' > "$tmp/late.cjs"
check "--require" "true false" "$("$bao" -r "$tmp/early.cjs" "$tmp/late.cjs")"
check "--import after --eval" "true" "$("$bao" --print --eval 'early' --import "$tmp/early.cjs")"
check "--check" "0  1" "$("$bao" --check "$tmp/good.cts" > /dev/null 2>&1; echo $?)  $("$bao" -c "$tmp/bad.js" > /dev/null 2>&1; echo $?)"
for mode in throw:1 strict:1 warn:0 none:0 warn-with-error-codes:1; do
  check "--unhandled-rejections=${mode%:*}" "${mode#*:}" "$("$bao" --unhandled-rejections="${mode%:*}" -e 'Promise.reject(new Error("x"))' > /dev/null 2>&1; echo $?)"
done
check "--unhandled-rejections of another kind" 2 "$("$bao" --unhandled-rejections=no -e 1 2> /dev/null; echo $?)"
check "--no-warnings" "" "$("$bao" --no-warnings -e 'process.emitWarning("x")' 2>&1)"
check "--disable-warning" "(bao) [B] Warning: y" "$("$bao" --disable-warning=A -e 'process.emitWarning("x", { code: "A" }); process.emitWarning("y", { code: "B" })' 2>&1)"
check "--expose-gc" function "$("$bao" --expose-gc -p 'typeof gc')"
check "--interactive" $'Welcome to bao\nType ".help" for more information.\n> undefined\n> \'/\'\n> 5\n> undefined\n> 5\n> \'object\'\n> ' "$(printf 'import { sep } from "path"\nsep\nlet n: number = await 5; n\nvar process = 1, Buffer = 2, URL = 3\nearly\ntypeof require("http")\n' | "$bao" -i -e 'globalThis.early = 5' | sed 's/ v[0-9.]*$//')"
check "a script with pre and post" $'$ echo pre $npm_lifecycle_event\npre prehello\n$ echo hello \'a b\' \'it\'\\\'\'s\'\nhello a b it\'s\n$ echo post $npm_package_name $npm_package_version\npost cli-test 1.2.3' "$("$bao" run hello 'a b' "it's" 2>&1)"
check "a script's exit code" 4 "$("$bao" run fail 2> /dev/null; echo $?)"
check "a pre script that fails" 3 "$("$bao" run stop 2> /dev/null; echo $?)"
check "from a directory below" project "$(cd tests && "$bao" where 2> /dev/null)"
check "a package's command" "tool 1 2" "$("$bao" tool 1 2 2> /dev/null)"
check "a package's command in a script" "tool from-script" "$("$bao" run use-tool 2> /dev/null)"
check "without Node" "tool x" "$(HOME=$tmp PATH=$(dirname "$(command -v env)") "$bao" ./bin/tool.js x)"
check "no such script" "error: there is no script, command or file nope 1" "$("$bao" run nope 2>&1) $("$bao" run nope 2> /dev/null; echo $?)"

# .env files: what is set stays, .env.local goes before .env, and tests do not read it
mkdir -p "$tmp/env" && pushd "$tmp/env" > /dev/null || exit 1
printf '# comment\nA=1\nB="$A-${NONE:-x}"\nC='"'"'$A'"'"'\nD="two\nlines"\n' > .env; echo 'A=local' > .env.local; echo 'A=staging' > .env.staging; echo 'A=other' > other.env
echo 'const { A, B, C, D } = process.env; console.log(JSON.stringify([A, B, C, D]));' > env.ts
check ".env" '["local","local-x","$A","two\nlines"]' "$("$bao" env.ts)"
check ".env: what is set" '["set","set-x","$A","two\nlines"]' "$(A=set "$bao" env.ts)"
check ".env by NODE_ENV" '["local","local-x","$A","two\nlines"]' "$(NODE_ENV=staging "$bao" env.ts)"
check ".env in tests" '"1"' "$(NODE_ENV=test "$bao" -p 'JSON.stringify(process.env.A)')"
check "--env-file" '["other",null,null,null]' "$("$bao" --env-file other.env env.ts)"
check "--no-env-file" '[null,null,null,null]' "$("$bao" --no-env-file env.ts)"
check "--env-file that is missing" 1 "$("$bao" --env-file=none.env env.ts > /dev/null 2>&1; echo $?)"
popd > /dev/null

# --watch: each step waits for the output of the one before.
echo 'export const step: number = 1;' > step.ts
echo 'import { step } from "./step"; console.log(`step ${step}`); setInterval(() => {}, 1000);' > watched.ts
"$bao" --watch watched.ts > "$tmp/watch.log" 2>&1 & watcher=$!
seen() { for _ in $(seq 100); do grep -q "$1" "$tmp/watch.log" && return; sleep 0.05; done; echo "FAIL cli: --watch did not print: $1"; cat "$tmp/watch.log"; failed=1; }
seen "step 1"; sleep 0.2; echo 'export const step = ;' > step.ts
seen "the program ended"; sleep 0.2; echo 'export const step = 3;' > step.ts
seen "step 3"
kill "$watcher"; wait "$watcher"; check "--watch ends with its signal" 143 $?; watcher=

report() { # name arguments...
  local name=$1; shift
  { "$bao" test "$@" 2>&1; echo "exit code $?"; } | sed -E "s/ ?\[[0-9.]+m?s\]//; s#$tmp#TMP#g" > "$tmp/$name.out"
  if [ "${update:-}" ]; then cp "$tmp/$name.out" "$here/$name.out"
  elif diff "$here/$name.out" "$tmp/$name.out"; then echo "ok   bao test: $name"; else echo "FAIL bao test: $name"; failed=1; fi
}
[ "${1:-}" = --update ] && update=1
report passes passes modules --coverage
report hoisted hoisted
report fails fails
report snapshots snapshots
cat tests/snapshots.spec.tsx tests/__snapshots__/* > "$tmp/written.out"
[ "${update:-}" ] && cp "$tmp/written.out" "$here/written.out"
check "written snapshots" "$(cat "$here/written.out")" "$(cat "$tmp/written.out")"
report snapshots-again snapshots --ci
sed -i 's/b: 1/b: 2/' tests/snapshots.spec.tsx
report snapshots-changed snapshots
report snapshots-updated snapshots -u
report names passes -t 'pick|fake'
"$bao" test passes --reporter=junit --reporter-outfile="$tmp/junit.xml" 2> /dev/null
check "junit" "13 1" "$(grep -c '<testcase' "$tmp/junit.xml") $(grep -c '<testsuite ' "$tmp/junit.xml")"
check "no test files" 1 "$("$bao" test nothing-like-this 2> /dev/null; echo $?)"
[ $failed = 0 ] && echo "ok   the command line"
exit $failed
