#!/usr/bin/env bash
# Hello-world GET over keep-alive HTTP/1.1 on loopback: bao against Node, Bun and eider-http
# with no JavaScript (the ceiling for bao's design).
#
#   bench/http/run.sh [rounds] [seconds]     after scripts/build.sh; needs h2load (nghttp2),
#                                            node, and bun (on PATH or BUN=...)
#   SERVER_CPUS=0 LOAD_CPUS=2-7 bench/http/run.sh
#                                            the same with each side held to those CPUs: bao and
#                                            eider-http use several cores, Node and Bun about one
#
# Server and load generator share the machine, so compare rows of one run, not runs on
# different machines. Prints the median requests per second and the server's CPU time per
# request (all its threads).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
rounds=${1:-3}; secs=${2:-10}
bun=${BUN:-bun}; eider=${EIDER:-eider}
# eider.ei imports http, which the core's manifest declares: build it from inside that package
cp "$here/eider.ei" "$root/core/zz_bench.ei"
trap 'rm -f "$root/core/zz_bench.ei"' EXIT
(cd "$root/core" && "$eider" build zz_bench.ei -o "$root/build/bench-eider")

pin=(); load=()
[ -n "${SERVER_CPUS:-}" ] && pin=(taskset -c "$SERVER_CPUS")
[ -n "${LOAD_CPUS:-}" ] && load=(taskset -c "$LOAD_CPUS")

cpu_ticks() { awk '{print $14 + $15}' "/proc/$1/stat"; }
tick=$(getconf CLK_TCK)

run() { # name connections
  case $1 in
    bao)   "${pin[@]}" "$root/build/bao" "$here/bao.mjs" & ;;
    node)  "${pin[@]}" node "$here/node.mjs" & ;;
    bun)   "${pin[@]}" "$bun" "$here/bun.mjs" & ;;
    eider) "${pin[@]}" "$root/build/bench-eider" & ;;
  esac
  local pid=$!
  for _ in $(seq 50); do curl -sf -o /dev/null http://127.0.0.1:8080/ && break; sleep 0.1; done
  "${load[@]}" h2load --h1 -t 2 -c "$2" -D 2 http://127.0.0.1:8080/users/42 >/dev/null
  local before after out
  before=$(cpu_ticks $pid)
  out=$("${load[@]}" h2load --h1 -t 2 -c "$2" -D "$secs" http://127.0.0.1:8080/users/42)
  after=$(cpu_ticks $pid)
  kill $pid; wait $pid 2>/dev/null || true
  local ok failed rps
  ok=$(sed -n 's/^status codes: \([0-9]*\) 2xx.*/\1/p' <<<"$out")
  failed=$(sed -n 's/^requests: .* \([0-9]*\) failed.*/\1/p' <<<"$out")
  rps=$(sed -n 's/^finished in [^,]*, \([0-9.]*\) req\/s.*/\1/p' <<<"$out")
  echo "$1 $2 $rps $(( (after - before) * 1000000 / tick )) $ok $failed"
}

for c in 64 256; do
  for _ in $(seq "$rounds"); do
    for k in bao node bun eider; do run $k $c; done
  done
done | python3 -c '
import sys, statistics as st, collections
d = collections.defaultdict(list)
for line in sys.stdin:
    k, c, rps, us, ok, failed = line.split()
    d[(int(c), k)].append((float(rps), int(us) / int(ok), int(failed)))
print("conns  server      req/s   cpu us/req  failed")
for (c, k), v in sorted(d.items()):
    print(f"{c:<6} {k:<6} {st.median(x[0] for x in v):>10.0f}  {st.median(x[1] for x in v):>10.1f}  {sum(x[2] for x in v):>6}")
'
