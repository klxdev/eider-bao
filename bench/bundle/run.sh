#!/usr/bin/env bash
# Bundles programs with bao, esbuild and Bun: the size of the minified output and the time.
#
#   bench/bundle/run.sh [rounds] [name...]   after scripts/build.sh; needs esbuild and bun
#                                            (on PATH, or ESBUILD=... and BUN=...)
#
# The programs are those of tests/npm, one for each package. All three get the same settings: ES
# modules for Node, minified, NODE_ENV production, no source map, no license comments. Each output
# is run by bao and must print what tests/npm expects; "wrong" marks one that does not. Times are
# medians of whole runs of the command. The last rows are all the programs in one build.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd) root=$(cd "$(dirname "$0")/../.." && pwd)
bao=$root/build/bao esbuild=${ESBUILD:-esbuild} bun=${BUN:-bun} npm=$root/tests/npm
rounds=${1:-5}; shift
names=("$@"); [ $# -gt 0 ] || names=(react vue d3 three rxjs zod effect date-fns lodash express prettier @babel/core)
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
cp "$npm"/{package.json,bao.lock,programs.mjs} "$tmp" && cd "$tmp" || exit 1
"$bao" ci > log 2>&1 || { tail -5 log; exit 1; }
"$bao" "$root/tests/bundle/split.mjs" programs.mjs one > all.txt
export TZ=UTC NO_COLOR=1 NODE_ENV=production; unset DEBUG
outside=(); for p in typescript esbuild rollup '@rollup/*' sql.js jiti jiti/package.json; do outside+=("--external=$p"); done
# esbuild has no `require` in ES modules; the others make one.
banner='import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);'
build() { # tool, directory, options and files
  local tool=$1 out=$2; shift 2
  case $tool in
    bao) "$bao" build "$@" --outdir "$out" --target node --minify --define process.env.NODE_ENV='"production"' "${outside[@]}" ;;
    esbuild) "$esbuild" "$@" --bundle --outdir="$out" --platform=node --format=esm --minify --legal-comments=none --define:process.env.NODE_ENV='"production"' --banner:js="$banner" "${outside[@]/#--external=/--external:}" --log-level=error ;;
    bun) "$bun" build "$@" --root one --outdir "$out" --target node --format esm --minify --define process.env.NODE_ENV='"production"' "${outside[@]}" ;;
  esac
}
measure() { # tool, options and files: leaves the output in out-<tool>, prints milliseconds
  local tool=$1 times=() start; shift
  for _ in $(seq "$rounds"); do
    rm -rf "out-$tool"; start=${EPOCHREALTIME/./}
    build "$tool" "out-$tool" "$@" > "$tool.log" 2>&1 || { echo failed; return; }
    times+=($(((${EPOCHREALTIME/./} - start) / 100)))
  done
  printf '%s\n' "${times[@]}" | sort -n | awk '{t[NR] = $1} END {printf "%.1f", t[int((NR + 1) / 2)] / 10}'
}
works() { # tool, name
  local file=${2//\//_}
  timeout 60 "$bao" "out-$1/$file.js" 2>&1 | diff -q <(awk -v n="== $2" '/^== /{on = $0 == n; next} on' "$npm/expected.out") - > /dev/null
}
echo "| Program | Tool | Minified | gzip | Time | |"; echo "|---|---|---:|---:|---:|---|"
for name in "${names[@]}"; do for tool in bao esbuild bun; do
  file=${name//\//_}
  ms=$(measure $tool "one/$file.mjs")
  note=""; works $tool "$name" || note=wrong
  echo "| $name | $tool | $(cat out-$tool/*.js | wc -c) | $(cat out-$tool/*.js | gzip -9 | wc -c) | $ms ms | $note |"
done; done
mapfile -t all < all.txt
files=(); for name in "${all[@]}"; do files+=("one/${name//\//_}.mjs"); done
for tool in bao esbuild bun; do
  ms=$(measure $tool --splitting "${files[@]}")
  good=0; for name in "${all[@]}"; do works $tool "$name" && good=$((good + 1)); done
  echo "| all, --splitting | $tool | $(cat out-$tool/*.js | wc -c) | $(cat out-$tool/*.js | gzip -9 | wc -c) | $ms ms | $good of ${#all[@]} work |"
done
