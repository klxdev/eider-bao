#!/usr/bin/env bash
# The long load test: a service with JSON, files and an upstream at a fixed rate.
#   run.sh [seconds] [requests per second] [bao|node|bun...]     default: 3600 2000 bao
# Prints a line a minute (EVERY=seconds for another interval). Node sends the requests.
set -euo pipefail
cd "$(dirname "$0")"
seconds=${1:-3600} rate=${2:-2000}; shift $(($# < 2 ? $# : 2))
bao=${BAO:-$PWD/../../build/bao}
[ -d node_modules ] || "$bao" install > /dev/null
port=${PORT:-3900} failed=0
for runtime in "${@:-bao}"; do
  case $runtime in
    bao) command=("$bao" server.ts) ;;
    bun) command=(bun server.ts) ;;
    node) command=(node server.ts) ;;
  esac
  PORT=$port "${command[@]}" > "/tmp/soak-$port.log" 2>&1 &
  pid=$!
  trap 'kill $pid 2>/dev/null || true' EXIT
  for _ in $(seq 100); do grep -q ready "/tmp/soak-$port.log" && break; sleep 0.1; done
  grep -q ready "/tmp/soak-$port.log" || { echo "$runtime did not start:" >&2; cat "/tmp/soak-$port.log" >&2; exit 1; }
  echo "== $runtime, $rate requests a second"
  node load.mjs "http://127.0.0.1:$port" "$seconds" "$rate" $pid "${EVERY:-60}" || failed=1
  kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true
  tail -5 "/tmp/soak-$port.log" | grep -v '^ready' || true
  port=$((port + 1))
done
exit $failed
