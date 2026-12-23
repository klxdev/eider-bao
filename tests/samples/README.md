# Samples

Eight TypeScript programs that define "phase 1 works" (issue #16). Each is a small version of
something people really write, and runs in two steps with no build step or configuration:

```console
$ bao install
$ bao main.ts
```

| Sample | What it is | What it needs from bao |
|---|---|---|
| `rules` | A rule language: lexer, parser, compiler to closures | Type stripping, imports of `.ts` files |
| `job-queue` | Priorities, retries, typed events, 50 workers | Enums, a namespace, parameter properties, `await using` |
| `access-log` | A command-line report over a log file | `process`, `node:fs/promises`, `node:path`; date-fns |
| `docs-site` | A static site generator | TSX, `tsconfig.json`, writing files; marked, Preact |
| `link-check` | A crawler with a limit, timeouts and retries | `fetch`, `AbortSignal`, `URL`; p-limit |
| `webhooks` | A receiver for signed webhooks | Request bodies and headers, `crypto`, `TextEncoder`; @noble/hashes, nanoid |
| `orders-api` | A JSON API with an HTML page | `Request` and `Response` in full, TSX; Hono, Zod |
| `todo-solid` | A todo app: JSON API, and Solid 2 components on the server and in the browser | `Bao.Transpiler`, conditions in `imports`; solid-js |

`run.sh` runs them and compares the output with `expected.out`. `passing` lists those that work;
CI fails when one of them breaks, and when another starts to work and is not on the list.

- `run.sh --npm` installs with npm, to see how far the rest is without `bao install`.
- `run.sh --node` runs them on Node, with a TypeScript loader and `on-node.mjs` in place of
  `Bao.serve`, to check the samples themselves. `expected.out` was made this way.

A sample's `args` file has its command line, and `exit` its exit code if that is not 0.

`bao main.ts --serve` in `todo-solid` keeps the app running on port 3000, to try in a browser.
