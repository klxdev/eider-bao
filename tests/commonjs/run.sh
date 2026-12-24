#!/usr/bin/env bash
# CommonJS, as Node runs it (the .out files; `run.sh --node` writes them again), and what bao
# says when an import or a file is wrong.
set -uo pipefail
cd "$(dirname "$0")"
bao=$(realpath "${BAO:-../../build/bao}")
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
failed=0
for file in main.cjs main.mjs; do
  if [ "${1:-}" = --node ]; then node "$file" > "$file.out"; continue; fi
  timeout 30 "$bao" "$file" 2>&1 | diff "$file.out" - || { echo "FAIL commonjs: $file"; failed=1; }
done
[ "${1:-}" = --node ] && exit
says() { # name file expected-text...
  local name=$1 out; out=$(cd "$tmp" && timeout 10 "$bao" "$2" 2>&1); shift 2
  for text; do case $out in *"$text"*) ;; *) echo "FAIL $name: expected ... $text ..."; echo "$out"; failed=1 ;; esac; done
}
echo 'export const there = 1; export const other = 2;' > "$tmp/lib.mjs"
printf 'import { there } from "./lib.mjs";\nimport { other,\n  missing } from "./lib.mjs";\n' > "$tmp/a.mjs"
says "a missing name" a.mjs "Importing binding name 'missing' is not found" "/lib.mjs does not export it" "/a.mjs:3:3" "  missing } from"
echo 'import { inner } from "./b.mjs";' > "$tmp/outer.mjs"; echo 'export { nope as inner } from "./lib.mjs";' > "$tmp/b.mjs"
says "a missing name that is exported again" outer.mjs "/lib.mjs does not export it" "/b.mjs:1:10"
echo 'import { DatabaseSync } from "node:sqlite"; import { missing } from "./lib.mjs";' > "$tmp/two.mjs"
says "a module that bao does not have" two.mjs "node:sqlite is not in bao yet" "/two.mjs:1:10"
echo 'const http = require("node:sqlite"); console.log("loaded"); http.createServer();' > "$tmp/late.cjs"
says "such a module, when it is used" late.cjs loaded "bao does not have node:sqlite yet (createServer was called)"
printf 'exports.a = 1;\nlet b = = 2;\n' > "$tmp/bad.cjs"
says "a syntax error" bad.cjs "/bad.cjs:2:9"
echo 'require("left-pad")' > "$tmp/no.cjs"
says "a package that is not installed" no.cjs "left-pad" "not installed"
echo 'await 1; export default 1;' > "$tmp/tla.mjs"; echo 'require("./tla.mjs")' > "$tmp/r.cjs"; echo 'setTimeout(() => {}); await new Promise((r) => setTimeout(r, 1)); export {}' > "$tmp/tla.mjs"
says "require of a module that waits" r.cjs "await"
[ $failed = 0 ] && echo "all commonjs tests passed"
exit $failed
