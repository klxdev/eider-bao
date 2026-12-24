# eider-bao

A JavaScript and TypeScript runtime in the style of [Bun](https://bun.com), written in
[Eider](https://github.com/klxdev/eider-lang) on JavaScriptCore. The program is called `bao`.

**Early: it runs small programs and services, but it is not ready for real work.** The
[open issues](https://github.com/klxdev/eider-bao/issues) are the roadmap.

```console
$ bao add hono          # or `bao install`, for what package.json asks
$ bao main.ts           # TypeScript and JSX, with no build step
```

[`tests/samples`](tests/samples) has eight programs that work this way, among them a JSON API
with Hono and Zod, a site generator, and a todo app whose Solid 2 components run on the server
and in the browser.

## What works

- **TypeScript and JSX.** Types are removed, not checked. Enums, namespaces, parameter
  properties and `using` work; decorators, `export =` and `import x = require()` do not yet.
  `jsx`, `jsxImportSource` and `paths` in `tsconfig.json` are followed. `Bao.Transpiler` gives
  programs the same compiler.
- **Packages.** `bao install` and `bao add [-d] <package>` put npm packages into `node_modules`
  and write `bao.lock`; `--frozen-lockfile` is for CI. Archives are checked against the
  registry's checksums and kept in `~/.bao/cache`. Install scripts are never run. Not there
  yet: workspaces, `overrides`, git and file dependencies, and private registries.
- **Modules.** ES modules from files and packages, with `exports` and `imports` in
  `package.json`, JSON modules, dynamic `import`, top-level `await` and `import.meta`. As in Bun,
  imports may leave out extensions and `index` files.
- **CommonJS.** `require`, `module` and `exports`, from the same resolver; ES modules can import
  CommonJS ones with their named exports, and `require` loads ES modules that have no top-level
  `await`. Native addons (`.node`) do not load.
- **Web APIs.** `fetch`, `Request`, `Response`, `Headers`, `FormData`, `Blob`, `File`, `URL`,
  `URLSearchParams`, `ReadableStream`, `TextEncoder`, `TextDecoder`, `AbortController`, events,
  `structuredClone`, `performance`, timers, `console`, `URLPattern`, `MessageChannel`,
  `BroadcastChannel`, `reportError` and `crypto`. The body of a `fetch` response is read as it
  comes; that of a request is sent whole. `crypto.subtle` lacks AES-CBC and AES-CTR, RSA
  encryption, making RSA keys, and P-521. There is no `WritableStream` or `WebSocket`.
- **`Bao.serve({ port, hostname, fetch, error })`**, on 127.0.0.1 unless told otherwise. The body
  of an answer is collected before it is sent, also when it is a stream.
- **`node:` modules:** `assert`, `async_hooks`, `buffer`, `crypto`, `events`, `fs`, `module`, `os`, `path`,
  `perf_hooks`, `process`, `querystring`, `stream`, `string_decoder`, `timers`, `tty`, `url` and
  `util`. The others, such as `http` and `child_process`, load, but fail with an error that
  names them when they are used. The store of an `AsyncLocalStorage` is lost after an `await`.
- **The process.** `process.stdin`, signals (`process.on('SIGTERM', ...)`), `process.kill`, and
  the `uncaughtException` and `unhandledRejection` events.
- **The end of a program.** It ends when no timer, operation or server is left, and with exit
  code 1 on an uncaught error, a rejection that nothing handles, or a top-level `await` that
  nothing will settle.

## Layout

| Directory | Language | What it does |
|---|---|---|
| `engine/` | shell | Builds JavaScriptCore from a pinned WebKit release |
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

Linux x86-64, tested on Fedora. Needs an [Eider](https://github.com/klxdev/eider-lang)
toolchain (0.10.5), clang, CMake, Ninja, Ruby, Python 3, Perl and the ICU headers.

```console
$ scripts/build.sh      # build/bao
$ tests/test.sh
```

The first build fetches part of WebKit and compiles JavaScriptCore, which takes about five
minutes on 4 cores and 1 GB of disk. Later builds reuse `engine/out`. CI keeps each engine
build as a workflow artifact with its checksum.

## Licence

The engine is JavaScriptCore, parts of which are under the LGPL: see [NOTICE.md](NOTICE.md).
