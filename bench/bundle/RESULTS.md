# Bundler results

`bao build` against esbuild and Bun, measured on 2026-12-24 with `bench/bundle/run.sh 5`: medians of
5 runs of the whole command. Fedora 44 virtual machine with 8 vCPUs and nothing else running.
esbuild 0.28.2, Bun 1.5.0. The programs are those of `tests/npm`; sizes are in bytes.

| Program | Tool | Minified | gzip | Time | |
|---|---|---:|---:|---:|---|
| react | bao | 235858 | 71062 | 69.3 ms |  |
| react | esbuild | 233476 | 70067 | 47.9 ms |  |
| react | bun | 233265 | 70989 | 40.7 ms |  |
| vue | bao | 708756 | 220391 | 171.9 ms |  |
| vue | esbuild | 664604 | 212893 | 152.4 ms |  |
| vue | bun | 673708 | 213221 | 111.5 ms |  |
| d3 | bao | 293038 | 97510 | 99.2 ms |  |
| d3 | esbuild | 285804 | 96593 | 116.4 ms |  |
| d3 | bun | 133254 | 43957 | 80.1 ms |  |
| three | bao | 799928 | 198998 | 346.7 ms |  |
| three | esbuild | 763996 | 195380 | 157.2 ms |  |
| three | bun | 315294 | 71841 | 64.8 ms |  |
| rxjs | bao | 156114 | 31773 | 102.8 ms |  |
| rxjs | esbuild | 146966 | 32947 | 114.5 ms |  |
| rxjs | bun | 147858 | 33072 | 76.8 ms |  |
| zod | bao | 410497 | 93071 | 83.4 ms |  |
| zod | esbuild | 461819 | 94831 | 119.9 ms |  |
| zod | bun | 90760 | 25832 | 69.7 ms |  |
| effect | bao | 1039051 | 332077 | 371.8 ms |  |
| effect | esbuild | 967079 | 323985 | 369.5 ms |  |
| effect | bun | 121283 | 40996 | 215.8 ms |  |
| date-fns | bao | 91425 | 22442 | 92.8 ms |  |
| date-fns | esbuild | 82535 | 21529 | 88.1 ms |  |
| date-fns | bun | 28494 | 8095 | 79.2 ms |  |
| lodash | bao | 76540 | 26671 | 38.1 ms |  |
| lodash | esbuild | 73780 | 26412 | 57.1 ms |  |
| lodash | bun | 74404 | 26443 | 68.0 ms |  |
| express | bao | 626702 | 237511 | 100.4 ms |  |
| express | esbuild | 823691 | 275374 | 81.5 ms |  |
| express | bun | 610571 | 238663 | 60.1 ms |  |
| prettier | bao | 5019975 | 1554743 | 358.9 ms |  |
| prettier | esbuild | 5010310 | 1553716 | 489.5 ms |  |
| prettier | bun | 4981397 | 1553129 | 210.7 ms |  |
| @babel/core | bao | 1085813 | 279494 | 175.0 ms |  |
| @babel/core | esbuild | 1043319 | 274713 | 236.2 ms |  |
| @babel/core | bun | 1053561 | 274807 | 137.9 ms |  |
| all, --splitting | bao | 24832537 | 7004389 | 4568.2 ms | 75 of 76 work |
| all, --splitting | esbuild | 24382760 | 6949116 | 5813.9 ms | 68 of 76 work |
| all, --splitting | bun | 21602706 | 6197926 | 1588.4 ms | 76 of 76 work |

- **Size.** bao's output is 0.2% to 11% larger than esbuild's for ten of the twelve programs, and
  smaller for zod (11%) and express (24%). After gzip the difference is at most 4% for those ten.
  bao shortens names and leaves out spaces, but does not rewrite statements and expressions into
  shorter ones, as the others do.
- **Bun's small outputs** (d3, three, zod, effect, date-fns): the programs of `tests/npm` load
  packages with `const d3 = await import('d3')`. Bun looks at which members of `d3` are used and
  leaves out the rest; bao and esbuild keep the whole package.
- **With static imports** the sizes in bytes are:

  | Program | bao | esbuild | Bun |
  |---|---:|---:|---:|
  | `import * as d3`, three functions | 46,908 | 45,829 | 46,162 |
  | `import { z } from 'zod'` | 90,673 | 453,926 | 81,634 |
  | `import { Vector3 } from 'three'` | 91,930 | 253,331 | 253,703 |
  | `import { format } from 'date-fns'` | 21,216 | 19,637 | 20,156 |
  | `import { Effect } from 'effect'` | 100,460 | 96,993 | 30,922 |

- **Time.** For one program bao takes about as long as esbuild, from 0.7 to 2.2 times (three is the
  slowest), and Bun is usually the fastest. bao works on one core.
- **All programs with `--splitting`** (about 6,000 modules): bao takes 4.6 s, esbuild 5.8 s and Bun
  1.6 s. Most of bao's time is reading and parsing.
- **What does not work.** bao: sass, which looks at the names of its functions; it works with
  `--minify-whitespace`. esbuild: dotenv, eslint, immutable, mobx, react, rxjs, undici and vue,
  under Node too, because `import()` of a CommonJS package in another file gives only `default`.
