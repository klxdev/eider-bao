# eider-bao

A JavaScript and TypeScript runtime in the style of [Bun](https://bun.com), written in
[Eider](https://github.com/klxdev/eider-lang) on JavaScriptCore. The program is called `bao`.

**Early: it runs small programs and services, but it is not ready for real work.** The
[open issues](https://github.com/klxdev/eider-bao/issues) are the roadmap.

## Installing

For Linux on x86-64 or ARM (aarch64), with glibc 2.34 or newer: Debian 12, Ubuntu 22.04, Fedora 35,
RHEL 9, and later ones.

```console
$ curl -fsSL https://raw.githubusercontent.com/klxdev/eider-bao/main/install.sh | sh
```

This puts `bao` into `~/.bao/bin` and says how to add that to your `PATH`. Run it again for a newer
version; `| sh -s -- --version 0.0.3` installs a certain one, and `--dir` another place. To remove bao,
delete `~/.bao`, where it also keeps its cache of packages.

Or without a script: the [releases](https://github.com/klxdev/eider-bao/releases/latest) have
`bao-linux-x86_64.tar.gz` and `bao-linux-aarch64.tar.gz`. Unpack one and put its `bao` where you like;
it needs no other file.

## Using it

```console
$ bao add hono          # or `bao install`, for what package.json asks
$ bao main.ts           # TypeScript and JSX, with no build step
$ bao                   # a prompt, for trying things out
$ bao --watch main.ts   # again when a file changes
$ bao --env-file prod.env main.ts   # instead of .env, .env.<NODE_ENV> and .env.local, which are read by themselves
$ bao run build         # a script of package.json, or a package's command
$ bao test              # *.test.ts and similar files
```

[`tests/samples`](tests/samples) has programs that work this way, among them an API on Express, a
JSON API with Hono and Zod, chat rooms over WebSockets, and a todo app whose Solid 2 components
run on the server and in the browser.

## What works

- **TypeScript and JSX.** Types are removed, not checked. Enums, namespaces, parameter
  properties, `using`, `export =` and decorators work: the standard ones, and those of
  `experimentalDecorators` with `emitDecoratorMetadata`, for NestJS or TypeORM.
  `jsx`, `jsxImportSource` and `paths` in `tsconfig.json` are followed. `Bao.Transpiler` gives
  programs the same compiler.
- **Packages.** `bao install`, `add`, `remove` and `update` put npm packages into `node_modules`
  and write `bao.lock`; `bao ci` is for CI. Packages can also come from git, an address, an
  archive or a directory, and from private registries that `.npmrc` names. `workspaces`,
  `overrides` and `resolutions` are followed. Archives are checked against the registry's
  checksums and kept in `~/.bao/cache`. Install scripts of packages run only for those in
  `trustedDependencies`.
- **Scripts.** `bao run <name>` runs a script with its `pre` and `post` scripts, or a command from
  `node_modules/.bin`; `bao <name>` does too when there is no such file. Commands written for
  Node run on `bao` when there is no Node on the PATH. `-e` and `-p` take code, `-` or a pipe gives it.
  `bao` alone, or with `-i`, runs what is typed, line by line: TypeScript, `import` and `await` work there, and
  Ctrl+R looks for earlier lines, which are kept in `~/.bao/history` (or where `NODE_REPL_HISTORY` says).
  Options that people use with `node` work too, among them `-r`, `--import`, `--check`,
  `--unhandled-rejections` and those about warnings; `bao --help` lists them.
- **Bundles.** `bao build main.ts --outfile app.js` puts a program and its packages in one file, for
  `bao`, Node or browsers (`--target`), without the parts that are not used, also of what `import()` loads. `--minify`,
  `--sourcemap`, `--external`, `--define` and `--format` (`esm`, `cjs`, `iife`) are as in Bun, and
  `Bao.build` does the same for programs. With `--splitting`, what `import()` loads and what several
  programs share get files of their own, and modules still run in the order the program says;
  without it a dynamic `import()` is in the same file and runs when it is reached. No CSS yet.
  Sizes and times beside esbuild and Bun: `bench/bundle/RESULTS.md`.
- **Executables.** `bao build main.ts --compile --outfile app` writes one file with the program and bao
  in it (about 86 MB), which runs where there is no bao. All arguments are the program's, and it reads no
  `.env` files. Files that the program opens, and those of workers, are not in it: `import.meta.url` is
  beside the executable, so put them there. It runs on the systems that the `bao` it was made with runs
  on. Before you give one to others, read [NOTICE.md](NOTICE.md).
- **Tests.** `bao test` runs each test file in a process of its own, several at a time. `bao:test`
  has Jest's `test`, `describe`, `expect`, mocks, fake timers and snapshots, which are globals too;
  `bao test --help` lists the options, among them `--coverage`, `-t`, `--bail` and JUnit reports.
  `jest.mock`, `vi.mock` and `mock.module` replace a module, also for the static imports of the
  test file. Files that import from `vitest` or `@jest/globals` get bao's functions.
- **Modules.** ES modules from files and packages, with `exports` and `imports` in
  `package.json`, JSON modules, dynamic `import`, top-level `await` and `import.meta`. As in Bun,
  imports may leave out extensions and `index` files.
- **CommonJS.** `require`, `module` and `exports`, from the same resolver; ES modules can import
  CommonJS ones with their named exports, and `require` loads ES modules that have no top-level
  `await`. Tools can hook in as in Node, through `Module._load`, `Module._resolveFilename`,
  `require.extensions` and `module._compile`; `module.registerHooks` is missing. Native addons
  (`.node`) do not load.
- **Web APIs.** `fetch` (also of `data:` and `blob:` URLs), `Request`, `Response`, `Headers`,
  `FormData`, `Blob`, `File`, `URL`, `URLSearchParams`, `URLPattern`, the streams with their byte
  streams, `CompressionStream`, `TextEncoder`, `TextDecoder` with all encodings of the web,
  `AbortController`, events, `structuredClone`, `performance`, timers, `console`, `MessageChannel`,
  `BroadcastChannel`, `WebSocket`, `navigator`, `reportError` and `crypto` with `crypto.subtle`. The body of a
  `fetch` response is read as it comes; that of a request is sent whole. `tests/wpt/run.sh` runs
  the web platform tests: 95% pass, which is the level agreed on, and `tests/wpt/expected.json` lists the rest, such as
  the curves X448 and Ed448.
- **`Bao.serve({ port, hostname, unix, tls, routes, fetch, error, websocket })`**, on 127.0.0.1 unless
  told otherwise. Routes have `:name` parts, `*`, and a handler for each method, or are a fixed
  response or file. With `tls` it speaks HTTP/2 too. `requestCert` with `ca` admits only clients with a
  certificate from those authorities. `maxRequestBodySize` (128 MB) and
  `idleTimeout` (10 s) are the limits. On SIGTERM a program that does not listen for it stops
  accepting, answers what it has begun, and ends. `request.signal` is aborted when the client leaves
  before the answer is complete (not over HTTP/2). Streams are sent as they come. WebSockets have topics (`subscribe`, `publish`), as in
  Bun.
- **Files and processes.** `Bao.file(path)` is a `Blob` that is read when it is needed; as a
  response it is sent without passing through JavaScript, with ranges. `Bao.write`, `Bao.spawn`,
  `Bao.spawnSync`, `Bao.which` and `Bao.sleep` are as in Bun.
- **Threads.** `Worker` and `node:worker_threads` run TypeScript in a thread with an engine of its
  own. Buffers and ports can be transferred, `SharedArrayBuffer` and `Atomics` work, and
  `terminate` also stops one that is busy. The standard streams of a worker are those of its `Worker`
  object, `SHARE_ENV` and `postMessageToThread` work, and `import` takes `data:` URLs. Missing: `resourceLimits`
  have no effect, and there are no profiles of a worker and no `moveMessagePortToContext`.
- **`node:` modules:** `http`, `https`, `net`, `tls`, `fs`, `child_process`, `stream`, `zlib`, `crypto`,
  `readline`, `repl`, `dns`, `dgram`, `http2`, `domain` and most of the smaller ones. Express, Fastify, Koa, `ws`, Socket.IO, axios, got
  and undici give the same results as on Node. How many of Node's own tests pass for each module is in
  [RESULTS.md](tests/nodejs/RESULTS.md). Missing:
  the experimental ZIP archives of `zlib`. `tls` and `https` speak TLS 1.2 and 1.3 (and older
  versions when asked to), with sessions that go on, keys known to both sides, and several certificates on a
  server (SNI), also on a connection that is open (STARTTLS). They have no renegotiation and no Diffie-Hellman
  over finite fields (`DHE-` ciphers), and such shared keys only up to TLS 1.2. `fetch` and `Bao.serve` speak TLS 1.3 only.
  `fs` has all of Node's functions but the class `Utf8Stream`. `node:http` speaks strict HTTP/1.1 over `node:net` on both sides; `--max-http-header-size` and
  `--insecure-http-parser` work as in Node. `crypto` has no X448 or Ed448 keys, and reads no
  PKCS #12 files sealed with RC2 or RC4. Post-quantum keys (ML-DSA and ML-KEM) are only in `crypto.subtle`, which has
  the other algorithms of Node but Argon2, X448, Ed448 and the hybrids of ML-KEM.
  `AsyncLocalStorage` follows promises, `await`, sockets and requests; the hooks of `createHook` do not hear of
  promises and sockets, and `domain` does not follow promises. `vm` contexts have a global object and classes of
  their own, enough for happy-dom to run a page's scripts; `timeout` has no effect, and there are no
  `vm` modules.
- **The process.** `process.stdin`, signals (`process.on('SIGTERM', ...)`), `process.kill`, `execve`, the memory
  and CPU time in use, users and groups, and the `beforeExit`, `uncaughtException` and `unhandledRejection`
  events. Dates follow a change of `process.env.TZ`.
- **The end of a program.** It ends when no timer, operation or server is left, and with exit
  code 1 on an uncaught error, a rejection that nothing handles, or a top-level `await` that
  nothing will settle.

## Layout

| Directory | Language | What it does |
|---|---|---|
| `engine/` | shell | Builds JavaScriptCore from a pinned WebKit release and the patches in `engine/patches` |
| `codecs/` | shell | Builds zlib, Brotli and zstd, which `node:zlib` uses, from pinned releases |
| `host/` | C++ | `main`, the module loader, the bridge to Eider |
| `core/` | Eider | The TypeScript compiler, module resolution, the package installer, the event loop, HTTP |
| `js/` | JavaScript | The APIs scripts see |

Two rules shape it:

- **C++ owns the main thread, and JavaScript runs only there.** JavaScriptCore aborts on the
  stacks Eider's runtime manages, so the Eider core is a static library that C++ calls.
- **Eider owns the event loop** (`core/loop.ei`), which runs on the main thread. JavaScript
  queues operations with the host; the loop collects them after each turn and does the waiting
  in Eider tasks. Finished work and HTTP requests come back through one channel, and each
  gets a turn of JavaScript.

## Building

Linux on x86-64 or ARM (aarch64), tested on Fedora and AlmaLinux. Needs an [Eider](https://github.com/klxdev/eider-lang)
toolchain (0.10.8 or newer), clang, CMake, Ninja, Ruby, Python 3, Perl, make and curl.

```console
$ scripts/build.sh      # build/bao
$ tests/changed.sh      # the tests that your changes since origin/main can break
$ tests/test.sh         # bao's own tests, all of them
```

CI also runs only the tests of what a push changed. Every night after a day with changes it runs all of
them: bao's own, Node's (`tests/nodejs/run.sh`), the web platform tests, and packages from npm.

The first build downloads the engine, which is published for both, for Linux with glibc 2.34 or newer.
Where there is none, or with `BAO_ENGINE=source`, it fetches part of WebKit and compiles
JavaScriptCore, which takes several minutes and 1 GB of disk. Later builds reuse `engine/out`.

## Licence

Copyright 2026 klxdev. Licensed under the [Apache License, Version 2.0](LICENSE).

The engine is JavaScriptCore, parts of which are under the LGPL: see [NOTICE.md](NOTICE.md).
