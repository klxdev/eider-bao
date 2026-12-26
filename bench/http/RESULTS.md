# HTTP results

Hello-world GET over keep-alive HTTP/1.1 on loopback, measured on 2026-12-23 at the end of phase 0
with `bench/http/run.sh`: median of 5 rounds, no failed requests. Fedora 44 virtual machine
with 8 vCPUs and nothing else running. Node 26.14.0, Bun 1.5.0, Eider 0.10.5,
JavaScriptCore from webkitgtk-2.54.5. "eider" is eider-http answering with no JavaScript, the
ceiling for this design.

## All 8 CPUs, shared with the load generator (`run.sh 5 10`)

| Server | 64 connections | CPU per request | 256 connections | CPU per request |
|---|---:|---:|---:|---:|
| bao | 208,824 req/s | 20.8 us | 201,665 req/s | 22.3 us |
| bun | 141,248 req/s | 7.2 us | 133,433 req/s | 7.6 us |
| node | 86,191 req/s | 11.5 us | 64,731 req/s | 15.7 us |
| eider | 220,702 req/s | 15.7 us | 216,558 req/s | 17.0 us |

bao leads because its connections run on several cores. The load generator had two threads,
so it may be what limits bao and eider here.

## Server on one CPU (`SERVER_CPUS=0 LOAD_CPUS=2-7 run.sh 5 8`)

| Server | 64 connections | CPU per request | 256 connections | CPU per request |
|---|---:|---:|---:|---:|
| bao | 43,014 req/s | 23.2 us | 45,230 req/s | 22.2 us |
| bun | 109,510 req/s | 9.1 us | 134,217 req/s | 7.5 us |
| node | 50,419 req/s | 19.3 us | 62,674 req/s | 16.0 us |
| eider | 89,770 req/s | 11.1 us | 91,539 req/s | 11.0 us |

On one CPU bao is 15% and 28% behind Node. About half its time per request goes to
eider-http and the other half to handing the request to the main thread and running the
JavaScript handler; that split has not been profiled.

These servers do not do equal work: bao's `Request` holds only the method and path, while
Bun and Node build their full request objects.

## After the full Request and Response (2026-12-23)

A handler that answers `'hello ' + request.url`, 64 connections, all CPUs, in one session with
the version before it, three runs each. The tables above are from another day.

| Version | Requests per second | Main thread per request |
|---|---:|---:|
| Before: only method and path | 151,000 to 210,000 | 4.2 to 4.8 us |
| Now: headers, body and the real URL | 108,000 to 160,000 | 6.0 to 7.6 us |

The main thread is what limits it. With no JavaScript objects at all, the loop and the bridge
take about 4.3 us of it.

## One CPU again (2026-12-24)

The same handler, on another machine (8 vCPUs, shared with other virtual machines, so only rows of one
table compare): the server on CPU 0, h2load on CPUs 4 to 7. Median of 7 runs of a second, the
versions taking turns.

| Server | 64 connections | CPU per request | 256 connections | CPU per request |
|---|---:|---:|---:|---:|
| bao, before | 34,989 req/s | 28.6 us | 30,426 req/s | 33.9 us |
| bao, now | 71,602 req/s | 14.1 us | 40,732 req/s | 25.0 us |
| node | 68,672 req/s | 14.6 us | 55,900 req/s | 19.0 us |

The row "before" is from a separate session, when Node did 59,673 and 48,887. What changed:

- Before, a run in five fell to about 11,000 requests a second: the threads kept interrupting each
  other. With one CPU, bao now asks for `SCHED_BATCH` and has one worker thread (`suitOneCPU` in
  `host/main.cpp`). Both make two CPUs slower, so they are only for one.
- Headers are copied once instead of three times, and the event loop takes up to 16 events per
  round. With four CPUs this gives about 10% more, too: 176,552 to 193,836.

With 256 connections it is still behind Node. The kernel's part does not grow, and the main thread
with JavaScript takes 4 us. The server's threads go from 7 to 14 us, as their data is no longer in the
CPU's cache: all waiting requests are read before the first is answered.

## One CPU without other threads (2026-12-26)

The same handler and machine: the server on CPU 0, h2load on CPUs 2 to 7. Median of 7 runs of a second,
the servers taking turns.

| Server | 64 connections | CPU per request | 256 connections | CPU per request |
|---|---:|---:|---:|---:|
| bao 0.0.2 | 90,833 req/s | 11.3 us | 79,312 req/s | 12.7 us |
| bao, now | 164,439 req/s | 6.1 us | 167,337 req/s | 6.1 us |
| node 26.14 | 107,319 req/s | 9.5 us | 102,937 req/s | 10.0 us |

With one CPU the event loop now reads plain requests, runs the handler and sends the answers itself
(`host/direct.cpp`), so nothing is handed from thread to thread. What is not plain goes on in the connection's
task as before: bodies that come in parts, streams, files, WebSockets, TLS and HTTP/2. This holds if the
process may use only one CPU (`taskset`, `docker run --cpuset-cpus=0`), or the time of one at most (`docker run
--cpus=1`, a CPU limit of 1 in Kubernetes). With all CPUs
nothing changed: 279,521 against 273,194 requests a second.

With a quota of one CPU (`cpu.max` of 100000 100000, as `docker run --cpus=1` sets it), all 8 CPUs to be seen and
h2load on them too. Median of 3 runs of 2 seconds:

| Server | 64 connections | CPU per request | 256 connections | CPU per request |
|---|---:|---:|---:|---:|
| bao 0.0.2 | 49,749 req/s | 20.5 us | 48,143 req/s | 21.9 us |
| bao, now | 157,253 req/s | 6.4 us | 152,480 req/s | 6.7 us |
| node 26.14 | 74,072 req/s | 13.6 us | 63,794 req/s | 15.8 us |
