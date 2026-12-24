#!/usr/bin/env bash
# The node: modules and web APIs that Node has too: each script must print what Node printed
# (the .out files; `run.sh --node` writes them again, with Node 24 or later).
set -uo pipefail
cd "$(dirname "$0")"
bao=$(realpath "${BAO:-../../build/bao}")
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
# Keys for this test only.
export RSA_KEY=$(cat keys/rsa.pem) EC_KEY=$(cat keys/ec.pem) ED_KEY=$(cat keys/ed25519.pem)
failed=0
for file in *.mjs *.cjs; do
  name=${file%.*}
  if [ "${1:-}" = --node ]; then node "$file" > "$name.out" 2>/dev/null; continue; fi
  timeout 60 "$bao" "$file" > "$tmp/$name" 2>&1 || echo "exit code $?" >> "$tmp/$name"
  if diff "$name.out" "$tmp/$name"; then echo "ok   node: $name"; else echo "FAIL node: $name"; failed=1; fi
done
exit $failed
