#!/usr/bin/env bash
# TypeScript and JSX programs, compared with *.out. `run.sh --node` writes those files, by
# running the programs on Node with tsx (which must be installed in this directory).
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$here"
bao=../../build/bao failed=0
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for t in emit.ts erase.ts using.ts place.ts page.tsx classic.tsx common.ts decorators.ts old/old.ts; do
  if [ "${1:-}" = --node ]; then
    [[ $t == *old.ts || $t == decorators.ts || $t == common.ts ]] && continue # made with TypeScript: tsc.mjs
    $([ $t = classic.tsx ] && echo "env TSX_TSCONFIG_PATH=classic.json") node --import tsx "$t" > "${t%.*}.out" || exit 1
  elif ! timeout 20 "$bao" "$t" 2>&1 | diff "${t%.*}.out" - ; then
    echo "FAIL typescript: $t"
    failed=1
  fi
done
[ "${1:-}" = --node ] && exit

error() { # name source expected-text [extension]
  printf '%s\n' "$2" > "$tmp/case.${4:-ts}"
  local out; out=$(timeout 10 "$bao" "$tmp/case.${4:-ts}" 2>&1)
  [[ $out == *"$3"* ]] || { printf 'FAIL typescript: %s\n  expected: %s\n  actual:   %s\n' "$1" "$3" "$out"; failed=1; }
}
error "syntax error" $'let x: number = 1;\nlet y: string = ;' "SyntaxError: Unexpected token
$tmp/case.ts:2:17
    let y: string = ;
                    ^"
error "columns are UTF-16 units" $'let é = "💳" + ;' "case.ts:1:16"
error "error in the JavaScript part" $'type A = 1;\nlet x: A = 1; let x = 2;' "case.ts:2"
error "unclosed element" $'const a = 1;\nconst x = <div><p></div>;' "case.tsx:2:21" tsx
error "decorators of parameters" 'class A { m(@dec a) {} }' "need \`experimentalDecorators\` in tsconfig.json"
error "a decorator without a class" $'@dec\nfunction f() {}' "case.ts:2:1"
error "lines after decorators" $'const d = (x: any, c: any) => x;\n@d class A {\n  @d\n  @d m(a: number,\n    b: string) { throw new Error("here"); }\n}\nnew A().m(1, "");' "case.ts:5:33"
error "using, then export" $'using a = null;\nexport const b = 1;' "not supported yet"
[ $failed = 0 ] && echo "all typescript tests passed"
exit $failed
