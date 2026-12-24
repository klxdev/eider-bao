#!/usr/bin/env bash
# Bundles the program of each npm package in tests/npm, readable and minified, and runs the result.
# It must print what the program prints without a bundler. `run.sh [name...]`; --quick: without them
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
bao=$(realpath "${BAO:-$here/../../build/bao}") npm=$here/../npm
if [ -n "${KEEP:-}" ]; then tmp=$KEEP; mkdir -p "$tmp"; else tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT; fi
failed=0
for dir in "$here"/cases/*/; do
  for options in "" --minify --minify-whitespace --minify-identifiers "--minify --sourcemap=inline"; do
    # shellcheck disable=SC2086
    "$bao" build "$dir/main.mjs" --outfile "$tmp/case.mjs" $options > "$tmp/case.log" 2>&1 && "$bao" "$tmp/case.mjs" 2>&1 | diff "$dir/expected.out" - > "$tmp/case.diff" ||
      { failed=1; echo "FAIL $(basename "$dir") ($options)"; cat "$tmp/case.log" "$tmp/case.diff" | head -12; }
  done
done
"$bao" "$here/api.mjs" 2>&1 | diff "$here/api.out" - || { failed=1; echo "FAIL Bao.build"; }
[ "${1:-}" = --quick ] && { [ $failed = 0 ] && echo "ok   bao build"; exit $failed; }
cp "$npm"/{package.json,bao.lock,programs.mjs} "$tmp" && cd "$tmp" || exit 1
timeout 300 "$bao" ci > log 2>&1 || { tail -5 log; echo "cannot install"; exit 1; }
export TZ=UTC NO_COLOR=1; unset DEBUG
# These read files that lie beside them, or refuse to be in a bundle.
outside=(); for p in typescript esbuild rollup '@rollup/*' sql.js; do outside+=(--external "$p"); done
one() { # name, form, options
  local f=${1//\//_} d=out-$2 name=$1; shift 2
  [ "$name ${1:-}" = 'sass --minify' ] && set -- --minify-whitespace # it looks at the names of its functions
  timeout 60 "$bao" build "one/$f.mjs" --outfile "$d/$f.mjs" "${outside[@]}" "$@" > "$d/$f.log" 2>&1 || { cp "$d/$f.log" "$d/$f.out"; return; }
  timeout 60 "$bao" "$d/$f.mjs" > "$d/$f.out" 2>&1 || echo "exit code $?" >> "$d/$f.out"
}
mapfile -t names < <("$bao" "$here/split.mjs" programs.mjs one)
[ $# -gt 0 ] && names=("$@")
mkdir -p out-plain out-minified
for name in "${names[@]}"; do
  for form in "plain" "minified --minify --sourcemap"; do
    while [ "$(jobs -rp | wc -l)" -ge "${JOBS:-$(nproc)}" ]; do wait -n; done
    # shellcheck disable=SC2086
    one "$name" $form &
  done
done
wait
for form in plain minified; do
  passed=0
  for name in "${names[@]}"; do
    if diff <(awk -v n="== $name" '/^== /{on = $0 == n; next} on' "$npm/expected.out") "out-$form/${name//\//_}.out" > diff.txt; then passed=$((passed + 1)); else
      failed=1; echo "FAIL $name ($form)"; head -"${LINES_SHOWN:-8}" diff.txt | cut -c1-300
    fi
  done
  echo "$passed of ${#names[@]} bundles work ($form), $(cat out-$form/*.mjs | wc -c) bytes"
done
for file in express zod vue; do
  [ -f "out-plain/$file.mjs" ] || continue
  "$bao" build "one/$file.mjs" --sourcemap --outfile map.js > log 2>&1 && "$bao" "$here/map.mjs" map.js > map.txt 2>&1; grep -q ^ok map.txt || { failed=1; echo "FAIL the source map of $file: $(cat map.txt)"; }
done
exit $failed
