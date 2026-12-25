# The long load test

`run.sh`, 1500 requests a second for hours: JSON, routing, files and an upstream, on a virtual machine
with 4 processors (Fedora 44, 2026-12-24). The load comes from the same machine.

| | time | requests | errors | median | p99 | memory after 10 min | at the end |
|---|---|---|---|---|---|---|---|
| bao 3e7bc77 | 3 h | 16.2 million | 1 | 0.4 to 1.2 ms | 21 ms | about 95 MB | 130 MB |
| Node | 1 h | 5.4 million | 0 | 0.6 to 0.9 ms | 21 ms | 278 MB | 303 MB |
| Bun 1.5.0 | 1 h | 5.4 million | 6 | 0.3 to 0.5 ms | 21 ms | 55 MB | 55 MB |
| bao before the fix | 80 min | 7.2 million | 0 | 0.5 to 1.0 ms | 21 ms | 113 MB | 258 MB |

The p99 is one request that waits 20 ms for its upstream on purpose.

- **The leak.** The older build grew by doubling: a `Map` of Eider 0.10.5 never uses the place of a
  removed entry again (eider-lang#298), and every request passes through some. The build
  measured here worked around it. Eider 0.10.7 fixes it, and bao has no workaround since: in 4 minutes at
  2000 requests a second (2026-12-25) memory stayed from 93 to 107 MB, and from 94 to 102 MB with it.
- **The step.** The fixed build went from about 100 to 144 MB in minute 52, when answers took up to
  0.7 s and the number of connections rose from 58 to 290 for a moment. Why it paused is not known.
  Memory then stayed from 125 to 132 MB for two hours.
- **The error** was `socket hang up` on `/hello`. Probably the server closed a connection that had been
  idle just as the client used it again. Node's server tells clients how long it keeps one
  (`Keep-Alive: timeout=5`); bao did not then and does now, but this run was not repeated. Bun's six
  errors were `socket hang up` too.
- **Against Bun.** Bun needs less than half of bao's memory and about 20% of a processor.
