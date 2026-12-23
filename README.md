# eider-bao

A JavaScript and TypeScript runtime in the style of [Bun](https://bun.com), written in
[Eider](https://github.com/klxdev/eider-lang) on JavaScriptCore. The program is called `bao`.

**Early: phase 0 is done, and the [open issues](https://github.com/klxdev/eider-bao/issues) are the roadmap.** It runs ES modules and has just enough of an HTTP server to measure the
design. It is not usable for real work yet: no TypeScript, no `fetch`,
files or most of the web APIs.

## What works

```console
$ bao main.mjs
$ bao run main.mjs
```

- ES modules from files: relative and absolute imports, dynamic `import`, top-level `await`,
  JSON modules, `import.meta.url` and `import.meta.filename`.
- Installed packages: `node_modules`, `exports` and `imports` in `package.json`, and `paths` in
  `tsconfig.json`. As in Bun, imports may leave out extensions and `index` files. There is no
  `bao install` yet, and only packages that are ES modules load.
- `console.log`, `info`, `debug`, `warn`, `error`.
- `setTimeout`, `setInterval`, `setImmediate`, their `clear` functions, and `queueMicrotask`.
- `Bao.serve({ port, fetch })`, listening on 127.0.0.1. `fetch` gets `{ method, url }`, where
  `url` is the request's path and query, and answers a `Response` of a string body, `status`
  and a `content-type` header, or a promise of one.
- The program ends when no timer, operation or server is left. It ends with exit code 1 on an
  uncaught error, a rejection that nothing handles, or a top-level `await` that nothing will
  settle. The report has the stack, or the place of a syntax error, and any `cause`.

## What comes next

The seven TypeScript programs in [`tests/samples`](tests/samples) define the end of phase 1:
`bao install`, then `bao main.ts`, with no build step. CI counts how many work.

## Layout

| Directory | Language | What it does |
|---|---|---|
| `engine/` | shell | Builds JavaScriptCore from a pinned WebKit release |
| `host/` | C++ | `main`, the module loader, the bridge to Eider |
| `core/` | Eider | Module resolution and loading, the event loop, the HTTP server |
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
