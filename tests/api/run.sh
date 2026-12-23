#!/usr/bin/env bash
# The runtime's APIs. Each program prints what it got, which must be what Node gets (*.out;
# `run.sh --node` writes those files).
set -uo pipefail
cd "$(dirname "$0")"
failed=0
for t in *.mjs; do
  if [ "${1:-}" = --node ]; then
    NAME=value TZ=UTC node --no-warnings "$t" one 'two three' > "${t%.mjs}.out" 2>&1; echo "exit code $?" >> "${t%.mjs}.out"
  else
    { NAME=value TZ=UTC timeout 30 ../../build/bao "$t" one 'two three' 2>&1; echo "exit code $?"; } |
      diff -a "${t%.mjs}.out" - || { echo "FAIL api: $t"; failed=1; }
  fi
done
[ $failed = 0 ] && [ "${1:-}" != --node ] && echo "all api tests passed"
exit $failed
