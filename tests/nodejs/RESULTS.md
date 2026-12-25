# Node's own tests on bao

Node v26.14.0's `test/parallel`, without the tests that need Node's internals or its experimental options, and those that skip themselves. `tests/nodejs/run.sh --all` writes this; the ones that pass are in `passing`, and CI runs them.

| Module | Pass | Tests | |
|---|--:|--:|--:|
| assert | 1 | 13 | 7 % |
| async_hooks | 27 | 46 | 58 % |
| buffer | 48 | 63 | 76 % |
| child_process | 105 | 107 | 98 % |
| cluster | 77 | 79 | 97 % |
| console | 12 | 21 | 57 % |
| crypto | 120 | 145 | 82 % |
| dgram | 68 | 69 | 98 % |
| diagnostics_channel | 65 | 68 | 95 % |
| dns | 2 | 22 | 9 % |
| domain | 31 | 48 | 64 % |
| events | 26 | 33 | 78 % |
| fs | 336 | 366 | 91 % |
| http | 390 | 403 | 96 % |
| http2 | 251 | 263 | 95 % |
| https | 51 | 67 | 76 % |
| module | 17 | 49 | 34 % |
| net | 152 | 170 | 89 % |
| os | 6 | 6 | 100 % |
| path | 12 | 16 | 75 % |
| perf_hooks | 14 | 38 | 36 % |
| process | 99 | 157 | 63 % |
| querystring | 2 | 5 | 40 % |
| readline | 4 | 15 | 26 % |
| repl | 2 | 83 | 2 % |
| stream | 203 | 207 | 98 % |
| string_decoder | 3 | 4 | 75 % |
| test | 16 | 68 | 23 % |
| timers | 44 | 47 | 93 % |
| tls | 117 | 210 | 55 % |
| url | 6 | 14 | 42 % |
| util | 6 | 23 | 26 % |
| v8 | 2 | 12 | 16 % |
| vm | 44 | 72 | 61 % |
| web APIs | 31 | 54 | 57 % |
| webcrypto | 57 | 65 | 87 % |
| webstreams | 12 | 17 | 70 % |
| worker_threads | 104 | 129 | 80 % |
| zlib | 72 | 92 | 78 % |
| others | 69 | 267 | 25 % |
| **all** | 2704 | 3633 | 74 % |
