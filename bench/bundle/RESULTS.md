# Bundler results

`bao build` against esbuild and Bun, measured on 2026-12-24 with `bench/bundle/run.sh 5`: medians of
5 runs of the whole command. Fedora 44 virtual machine with 8 vCPUs and nothing else running.
esbuild 0.28.2, Bun 1.5.0. The programs are those of `tests/npm`; sizes are in bytes.

| Program | Tool | Minified | gzip | Time | |
|---|---|---:|---:|---:|---|
| react | bao | 235562 | 70911 | 88.6 ms |  |
| react | esbuild | 233476 | 70067 | 59.6 ms |  |
| react | bun | 233265 | 70989 | 53.8 ms |  |
| vue | bao | 677354 | 217133 | 300.0 ms |  |
| vue | esbuild | 664604 | 212893 | 170.7 ms |  |
| vue | bun | 673708 | 213221 | 95.5 ms |  |
| d3 | bao | 76935 | 24066 | 103.1 ms |  |
| d3 | esbuild | 285804 | 96593 | 92.9 ms |  |
| d3 | bun | 133254 | 43957 | 70.1 ms |  |
| three | bao | 324636 | 73077 | 285.2 ms |  |
| three | esbuild | 763996 | 195380 | 130.9 ms |  |
| three | bun | 315294 | 71841 | 80.7 ms |  |
| rxjs | bao | 151862 | 31470 | 115.2 ms |  |
| rxjs | esbuild | 146966 | 32947 | 116.7 ms |  |
| rxjs | bun | 147858 | 33072 | 76.1 ms |  |
| zod | bao | 390733 | 92035 | 122.6 ms |  |
| zod | esbuild | 461819 | 94831 | 109.2 ms |  |
| zod | bun | 90760 | 25832 | 81.3 ms |  |
| effect | bao | 127445 | 46648 | 438.7 ms |  |
| effect | esbuild | 967079 | 323985 | 402.9 ms |  |
| effect | bun | 121283 | 40996 | 119.9 ms |  |
| date-fns | bao | 24848 | 7312 | 63.0 ms |  |
| date-fns | esbuild | 82535 | 21529 | 90.4 ms |  |
| date-fns | bun | 28494 | 8095 | 63.2 ms |  |
| lodash | bao | 74202 | 26411 | 48.9 ms |  |
| lodash | esbuild | 73780 | 26412 | 31.0 ms |  |
| lodash | bun | 74404 | 26443 | 39.0 ms |  |
| express | bao | 615335 | 236676 | 123.7 ms |  |
| express | esbuild | 823691 | 275374 | 113.9 ms |  |
| express | bun | 610571 | 238663 | 72.4 ms |  |
| prettier | bao | 5002291 | 1552403 | 431.0 ms |  |
| prettier | esbuild | 5010310 | 1553716 | 527.8 ms |  |
| prettier | bun | 4981397 | 1553129 | 276.5 ms |  |
| @babel/core | bao | 1054503 | 276789 | 261.3 ms |  |
| @babel/core | esbuild | 1043319 | 274713 | 206.7 ms |  |
| @babel/core | bun | 1053561 | 274807 | 100.5 ms |  |
| all, --splitting | bao | 22014074 | 6306838 | 5533.2 ms | 75 of 76 work |
| all, --splitting | esbuild | 24382760 | 6949116 | 5934.6 ms | 68 of 76 work |
| all, --splitting | bun | 21602706 | 6197974 | 1695.9 ms | 76 of 76 work |

- **Size.** Against esbuild, bao's output is smaller for seven of the twelve programs (prettier
  0.2%, zod 15%, express 25%, three 58%, date-fns 70%, d3 73%, effect 87%) and 0.6% to 3.3% larger for the other five.
  After gzip the difference for those five is at most 2%, and rxjs is smaller.
- **Unused parts of `await import()`.** The programs of `tests/npm` load packages with
  `const d3 = await import('d3')`. bao and Bun look at which members of `d3` are used and leave out the
  rest; esbuild keeps the whole package. zod is the one of the twelve where bao keeps much more than Bun.
- **With static imports** the sizes in bytes are:

  | Program | bao | esbuild | Bun |
  |---|---:|---:|---:|
  | `import * as d3`, three functions | 45,934 | 45,829 | 46,162 |
  | `import { z } from 'zod'` | 85,463 | 453,926 | 81,634 |
  | `import { Vector3 } from 'three'` | 88,058 | 253,331 | 253,703 |
  | `import { format } from 'date-fns'` | 19,965 | 19,637 | 20,156 |
  | `import { Effect } from 'effect'` | 89,296 | 96,993 | 30,922 |

- **Time.** For one program bao takes from 0.7 to 2.2 times as long as esbuild (three is the slowest),
  and Bun is usually the fastest. bao works on one core.
- **All programs with `--splitting`** (about 6,000 modules): bao takes 5.5 s, esbuild 5.9 s and Bun
  1.7 s. Rewriting code into shorter code (`--minify-syntax`, part of `--minify`) is about a fifth of bao's time.
- **What does not work.** bao: sass, which looks at the names of its functions; it works with
  `--minify-whitespace`. esbuild: dotenv, eslint, immutable, mobx, react, rxjs, undici and vue,
  under Node too, because `import()` of a CommonJS package in another file gives only `default`.
