# Node's own tests on bao

Node v26.14.0's `test/parallel`, without the tests that need Node's internals or its experimental options, and those that skip themselves. `tests/nodejs/run.sh --all` writes this; the ones that pass are in `passing`, and CI runs them.

| Module | Pass | Tests | |
|---|--:|--:|--:|
| assert | 1 | 13 | 7 % |
| async_hooks | 13 | 46 | 28 % |
| buffer | 48 | 63 | 76 % |
| child_process | 59 | 107 | 55 % |
| cluster | 62 | 79 | 78 % |
| console | 12 | 21 | 57 % |
| crypto | 45 | 134 | 33 % |
| dgram | 68 | 69 | 98 % |
| diagnostics_channel | 35 | 68 | 51 % |
| dns | 2 | 22 | 9 % |
| domain | 1 | 48 | 2 % |
| events | 25 | 33 | 75 % |
| fs | 226 | 366 | 61 % |
| http | 386 | 403 | 95 % |
| http2 | 250 | 263 | 95 % |
| https | 50 | 67 | 74 % |
| module | 17 | 49 | 34 % |
| net | 146 | 170 | 85 % |
| os | 6 | 6 | 100 % |
| path | 12 | 16 | 75 % |
| perf_hooks | 14 | 38 | 36 % |
| process | 51 | 158 | 32 % |
| querystring | 2 | 5 | 40 % |
| readline | 3 | 15 | 20 % |
| repl | 2 | 83 | 2 % |
| stream | 101 | 207 | 48 % |
| string_decoder | 3 | 4 | 75 % |
| test | 19 | 68 | 27 % |
| timers | 28 | 47 | 59 % |
| tls | 69 | 210 | 32 % |
| url | 6 | 14 | 42 % |
| util | 6 | 23 | 26 % |
| v8 | 2 | 12 | 16 % |
| vm | 44 | 72 | 61 % |
| web APIs | 29 | 54 | 53 % |
| webcrypto | 8 | 60 | 13 % |
| webstreams | 5 | 17 | 29 % |
| worker_threads | 53 | 129 | 41 % |
| zlib | 15 | 92 | 16 % |
| others | 64 | 267 | 23 % |
| **all** | 1988 | 3618 | 54 % |
