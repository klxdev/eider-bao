#!/usr/bin/env bash
# Standard input, signals and uncaught errors.
set -uo pipefail
bao=$(realpath "${BAO:-$(dirname "$0")/../../build/bao}")
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
cd "$tmp"; failed=0
check() { if [ "$2" != "${3% }" ]; then printf 'FAIL %s\n  expected: %s\n  actual:   %s\n' "$1" "$2" "$3"; failed=1; fi; }
run() { printf '%s\n' "$1" > t.mjs; timeout 10 "$bao" t.mjs 2>&1; echo "=$?"; }
all='let n = 0; for await (const c of process.stdin) n += c.length; console.log(n);'
check "a pipe" "11 =0" "$(echo 'some lines' | run "$all" | tr '\n' ' ')"
head -c 3000000 /dev/zero > big; check "a file" "3000000 =0" "$(run "$all" < big | tr '\n' ' ')"
check "a slow pipe" "200000 =0" "$({ head -c 100000 big; sleep 0.2; head -c 100000 big; } | run "$all" | tr '\n' ' ')"
check "nothing" "0 =0" "$(run "$all" < /dev/null | tr '\n' ' ')"
check "readFileSync" "abc =0" "$(printf abc | run 'import { readFileSync } from "fs"; console.log(readFileSync(0, "utf8"));' | tr '\n' ' ')"
check "data events, with an encoding" "é end =0" "$(printf 'é' | run 'process.stdin.setEncoding("utf8").on("data", console.log).on("end", () => console.log("end"));' | tr '\n' ' ')"
check "pipe to stdout" "through=0" "$(printf through | run 'process.stdin.pipe(process.stdout);')"
check "not read: ends" "=0" "$(sleep 3 | { run 'process.stdin; setTimeout(() => {}, 5);'; pkill -P $$ sleep; })"
check "paused: ends" "one =0" "$({ echo one; sleep 3; } | { run 'process.stdin.once("data", (c) => { console.log(String(c).trim()); process.stdin.pause(); });' | tr '\n' ' '; pkill -P $$ sleep; })"
check "stopped early" "one =0" "$({ echo one; sleep 3; } | { run 'for await (const c of process.stdin) { console.log(String(c).trim()); break; }' | tr '\n' ' '; pkill -P $$ sleep; })"
check "a closed readline: ends" "=0" "$(sleep 3 | { run 'import { createInterface } from "readline"; createInterface(process.stdin).close();'; pkill -P $$ sleep; })"
check "a tick after a compile of WebAssembly" "true =0" "$(run 'const t = setInterval(() => {}, 2000), from = Date.now(); await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])); await new Promise((done) => process.nextTick(done)); console.log(Date.now() - from < 1500); clearInterval(t);' | tr '\n' ' ')"
check "a signal" "SIGTERM 15 =3" "$(run 'process.on("SIGTERM", (name, n) => { console.log(name, n); process.exit(3); }); process.kill(process.pid); setInterval(() => {}, 1000);' | tr '\n' ' ')"
check "a listener does not keep it alive" "=0" "$(run 'process.on("SIGINT", () => {});')"
check "once, then the default" "first =143" "$(run 'process.once("SIGTERM", () => { console.log("first"); setTimeout(() => process.kill(process.pid), 20); }); process.kill(process.pid); setInterval(() => {}, 1000);' | tr '\n' ' ')"
printf 'process.on("SIGINT", () => { console.log("stopping"); clearInterval(t); }); const t = setInterval(() => {}, 1000); console.log("ready");' > s.mjs
"$bao" s.mjs > out & pid=$!; for _ in $(seq 100); do grep -q ready out && break; sleep 0.05; done; kill -INT $pid; wait $pid; check "from outside" "ready stopping =0" "$(tr '\n' ' ' < out)=$?"
check "output that nobody reads" "alive=0" "$( { "$bao" -e 'const wait = (ms) => new Promise((done) => setTimeout(done, ms)); await wait(100); for (let i = 0; i < 3; i++) { console.log("lost"); await wait(5); } process.stdout.on("error", (e) => console.error(e.code)); process.stdout.write("x"); await wait(20); console.error("alive");' 2> pipe.err | true; echo "${PIPESTATUS[0]}" > pipe.code; }; tail -1 pipe.err)=$(cat pipe.code)"
check "a program that is started ends when nobody reads" "SIGPIPE=0" "$(run 'import { spawn } from "child_process"; const c = spawn("yes"); c.stdout.once("data", () => c.stdout.destroy()); c.on("exit", (code, signal) => console.log(signal));' | tr -d '\n')"
check "kill: no such process" "ESRCH =0" "$(run 'try { process.kill(2 ** 22 + 5, 0); } catch (e) { console.log(e.code); }' | tr '\n' ' ')"
check "uncaughtException" "caught one uncaughtException caught two unhandledRejection alive =0" "$(run 'process.on("uncaughtException", (e, origin) => console.log("caught", e.message, origin)); setTimeout(() => { throw new Error("one"); }, 1); setTimeout(() => Promise.reject(new Error("two")), 5); setTimeout(() => console.log("alive"), 10);' | tr '\n' ' ')"
check "unhandledRejection" "rejected no true =0" "$(run 'process.on("unhandledRejection", (e, p) => console.log("rejected", e.message, p instanceof Promise)); Promise.reject(new Error("no"));' | tr '\n' ' ')"
check "reportError" "seen x =0" "$(run 'process.on("uncaughtException", (e) => console.log("seen", e.message)); reportError(new Error("x"));' | tr '\n' ' ')"
[ $failed = 0 ] && echo "all process tests passed"
exit $failed
