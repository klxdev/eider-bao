# Node's own tests on bao

Node v26.14.0's `test/parallel`, without the tests that need Node's internals or its experimental options, and those that skip themselves. `tests/nodejs/run.sh --all` writes this; the ones that pass are in `passing`, and CI runs them.

| Module | Pass | Tests | |
|---|--:|--:|--:|
| assert | 5 | 13 | 38 % |
| async_hooks | 29 | 46 | 63 % |
| buffer | 52 | 63 | 82 % |
| child_process | 105 | 107 | 98 % |
| cluster | 78 | 79 | 98 % |
| console | 21 | 21 | 100 % |
| crypto | 121 | 145 | 83 % |
| dgram | 68 | 69 | 98 % |
| diagnostics_channel | 65 | 68 | 95 % |
| dns | 22 | 22 | 100 % |
| domain | 32 | 48 | 66 % |
| events | 31 | 33 | 93 % |
| fs | 338 | 366 | 92 % |
| http | 394 | 403 | 97 % |
| http2 | 252 | 263 | 95 % |
| https | 64 | 67 | 95 % |
| module | 41 | 49 | 83 % |
| net | 153 | 170 | 90 % |
| os | 6 | 6 | 100 % |
| path | 16 | 16 | 100 % |
| perf_hooks | 27 | 38 | 71 % |
| process | 110 | 157 | 70 % |
| querystring | 5 | 5 | 100 % |
| readline | 15 | 15 | 100 % |
| repl | 71 | 83 | 85 % |
| stream | 203 | 207 | 98 % |
| string_decoder | 3 | 4 | 75 % |
| test | 18 | 68 | 26 % |
| timers | 46 | 47 | 97 % |
| tls | 182 | 211 | 86 % |
| url | 13 | 14 | 92 % |
| util | 18 | 22 | 81 % |
| v8 | 2 | 12 | 16 % |
| vm | 50 | 72 | 69 % |
| web APIs | 49 | 54 | 90 % |
| webcrypto | 57 | 65 | 87 % |
| webstreams | 12 | 17 | 70 % |
| worker_threads | 107 | 129 | 82 % |
| zlib | 72 | 92 | 78 % |
| others | 89 | 267 | 33 % |
| **all** | 3042 | 3633 | 83 % |
