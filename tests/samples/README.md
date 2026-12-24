# Samples

TypeScript programs, simple ones first, that say how far bao is. Each is a small version of
something people really write, and runs in two steps with no build step or configuration:

```console
$ bao install
$ bao main.ts
```

| Sample | What it is | What it needs from bao |
|---|---|---|
| `rules` | A rule language: lexer, parser, compiler to closures, with tests | Type stripping, imports of `.ts` files, `bao test` |
| `job-queue` | Priorities, retries, typed events, 50 workers | Enums, a namespace, parameter properties, `await using` |
| `access-log` | A command-line report over a log file | `process`, `node:fs/promises`, `node:path`; date-fns |
| `docs-site` | A static site generator | TSX, `tsconfig.json`, writing files; marked, Preact |
| `link-check` | A crawler with a limit, timeouts and retries | `fetch`, `AbortSignal`, `URL`; p-limit |
| `webhooks` | A receiver for signed webhooks | Request bodies and headers, `crypto`, `TextEncoder`; @noble/hashes, nanoid |
| `orders-api` | A JSON API with an HTML page | `Request` and `Response` in full, TSX; Hono, Zod |
| `todo-solid` | A todo app: JSON API, and Solid 2 components on the server and in the browser | `Bao.Transpiler`, conditions in `imports`; solid-js |
| `library-api` | An API on Express | `node:http`, streams, `zlib`, descriptors, `readline`; express, multer, helmet, compression, cookie-parser, Zod |
| `live-chat` | Chat rooms, with a page | WebSockets, both ends; topics |
| `build-server` | Runs jobs, streams their logs, serves what they made | Routes, `Bao.spawn`, `Bao.file`, server-sent events, ranges |
| `monorepo` | A delivery planner in four packages: an API, and routes planned on several threads | `workspaces`, `node:worker_threads`, `await using`; Hono, Zod |
| `help-desk` | A ticket API with roles, validation and a database | Decorators with type metadata, CommonJS packages, WebAssembly; NestJS, TypeORM, sql.js |
| `bookings` | Seats for a theatre, with 30 people after the same ones | `AsyncLocalStorage` for each request's id and transaction, PostgreSQL in WebAssembly; Fastify, Drizzle, PGlite, pino |
| `expenses` | An expenses app: React in the browser, an API on the server, one schema for both | `Bao.build` for browsers with JSX, `define` and minifying, `node:vm` contexts; React, Zod, happy-dom |

`run.sh` runs them and compares the output with `expected.out`. `passing` lists those that work;
CI fails when one of them breaks, and when another starts to work and is not on the list.

- `run.sh --npm` installs with npm, to see how far the rest is without `bao install`.
- `run.sh --node` runs them on Node, with a TypeScript loader and `on-node.mjs` in place of
  `Bao.serve`, to check the samples themselves. `expected.out` was made this way.

Where `package.json` has a `test` script, `bao run test` must pass as well.

A sample's `args` file has its command line, `exit` its exit code if that is not 0, and
`bao-only` says that Node cannot run it.

`bao main.ts --serve` in `todo-solid`, `library-api`, `live-chat`, `build-server`, `monorepo`, `help-desk`, `bookings` or `expenses` keeps the app running on port 3000, to try in a browser.
