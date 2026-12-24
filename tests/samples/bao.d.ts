// The parts of the Bao API that the samples use.
declare module 'bao' {
  export interface ServerWebSocket<Data = undefined> {
    data: Data;
    readonly readyState: number;
    readonly remoteAddress: string;
    send(data: string | ArrayBuffer | ArrayBufferView): number;
    close(code?: number, reason?: string): void;
    terminate(): void;
    ping(data?: string | ArrayBufferView): number;
    subscribe(topic: string): void;
    unsubscribe(topic: string): void;
    isSubscribed(topic: string): boolean;
    /** To all others that are subscribed. */
    publish(topic: string, data: string | ArrayBuffer | ArrayBufferView): number;
  }
  export type Content = string | ArrayBuffer | ArrayBufferView | Blob | Response | Request;
  /** Writes a file piece by piece. */
  export interface FileSink { write(data: string | ArrayBuffer | ArrayBufferView): number; flush(): Promise<number>; end(error?: Error): Promise<number> }
  /** A file that is read when its content is asked for. */
  export interface BaoFile extends Blob {
    readonly name: string;
    readonly lastModified: number;
    exists(): Promise<boolean>;
    json(): Promise<any>;
    formData(): Promise<FormData>;
    slice(start?: number, end?: number, type?: string): BaoFile;
    stat(): Promise<import('node:fs').Stats>;
    delete(): Promise<void>;
    write(data: Content): Promise<number>;
    writer(): FileSink;
  }
  export type Pipe = 'pipe' | 'inherit' | 'ignore' | number | null;
  export interface SpawnOptions {
    cwd?: string;
    env?: Record<string, string | undefined>;
    stdin?: Pipe | ReadableStream | Blob | ArrayBuffer | ArrayBufferView | Response | Request;
    stdout?: Pipe;
    stderr?: Pipe;
    timeout?: number;
    signal?: AbortSignal;
    killSignal?: string | number;
    onExit?(process: Subprocess, code: number | null, signal: string | null): void;
  }
  export interface Subprocess extends AsyncDisposable {
    readonly pid: number;
    readonly stdin: { write(data: string | ArrayBuffer | ArrayBufferView): number; flush(): number; end(): number } | null;
    readonly stdout: ReadableStream<Uint8Array<ArrayBuffer>> | null;
    readonly stderr: ReadableStream<Uint8Array<ArrayBuffer>> | null;
    /** The exit code, or 128 and the number of the signal. */
    readonly exited: Promise<number>;
    readonly exitCode: number | null;
    readonly signalCode: string | null;
    readonly killed: boolean;
    kill(signal?: string | number): void;
    ref(): void;
    unref(): void;
  }
  export interface BuildOptions {
    entrypoints: string[];
    /** Without it the files are only in memory. */
    outdir?: string;
    target?: 'browser' | 'bao' | 'node';
    format?: 'esm' | 'cjs' | 'iife';
    minify?: boolean | { whitespace?: boolean; syntax?: boolean; identifiers?: boolean };
    sourcemap?: boolean | 'none' | 'linked' | 'inline' | 'external';
    external?: string[];
    /** Files of their own for what `import()` loads and what several entry points share. */
    splitting?: boolean;
    /** JavaScript in place of global names. */
    define?: Record<string, string>;
    root?: string;
    /** Whether a failed build is an error; true unless given. */
    throw?: boolean;
  }
  export interface BuildOutput {
    success: boolean;
    outputs: (Blob & { readonly path: string; readonly kind: 'entry-point' | 'chunk' | 'sourcemap' })[];
    logs: { level: 'error' | 'warning'; message: string }[];
  }
  export type RouteRequest = Request & { readonly params: Record<string, string> };
  export type Handler<Data> = (request: RouteRequest, server: Server<Data>) => Response | undefined | Promise<Response | undefined>;
  export type Route<Data> = Response | Blob | false | Handler<Data> | { [method in 'GET' | 'HEAD' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'OPTIONS']?: Handler<Data> | Response | Blob };
  export interface Server<Data> {
    readonly port: number;
    readonly url: URL;
    /** Stops listening. With `true`, also closes the connections that are open. */
    stop(closeConnections?: boolean): Promise<void>;
    /** Other handlers or routes from now on. */
    reload(options: Partial<ServeOptions<Data>>): Server<Data>;
    fetch(request: Request | string): Promise<Response>;
    upgrade(request: Request, options?: { data?: Data; headers?: HeadersInit }): boolean;
    publish(topic: string, data: string | ArrayBuffer | ArrayBufferView): number;
    subscriberCount(topic: string): number;
    requestIP(request: Request): { address: string; port: number; family: string } | null;
  }
  export interface ServeOptions<Data> {
    port?: number;
    hostname?: string;
    /** The path of a Unix socket, instead of a port. */
    unix?: string;
    tls?: { cert: string; key: string };
    /** The most bytes of a request's body: 128 MB unless given. */
    maxRequestBodySize?: number;
    /** Seconds that an idle connection is kept, 0 for ever. */
    idleTimeout?: number;
    /** HTTP/2 beside HTTP/1.1; on with `tls` unless false. */
    http2?: boolean;
    /** Paths, with `:name` for a part and `*` for the rest. */
    routes?: Record<string, Route<Data>>;
    fetch?(request: Request, server: Server<Data>): Response | undefined | Promise<Response | undefined>;
    error?(error: unknown): Response | Promise<Response>;
    websocket?: {
      open?(ws: ServerWebSocket<Data>): void;
      message(ws: ServerWebSocket<Data>, message: string | Uint8Array): void;
      close?(ws: ServerWebSocket<Data>, code: number, reason: string): void;
      drain?(ws: ServerWebSocket<Data>): void;
    };
  }
}
declare const Bao: {
  /** TypeScript and JSX to JavaScript. Imports stay as they are written. */
  Transpiler: new (options?: { loader?: 'js' | 'jsx' | 'ts' | 'tsx'; jsxImportSource?: string }) => { transformSync(code: string): string };
  file(path: string | URL | number, options?: { type?: string }): import('bao').BaoFile;
  write(to: string | URL | import('bao').BaoFile, data: import('bao').Content | (string | Blob)[], options?: { mode?: number; createPath?: boolean }): Promise<number>;
  spawn(command: string[], options?: import('bao').SpawnOptions): import('bao').Subprocess;
  spawnSync(command: string[], options?: import('bao').SpawnOptions): { exitCode: number | null; signalCode?: string; success: boolean; stdout: Buffer; stderr: Buffer };
  /** Puts programs in one file each, as `bao build` does. */
  build(options: import('bao').BuildOptions): Promise<import('bao').BuildOutput>;
  gzipSync(data: string | ArrayBuffer | ArrayBufferView, options?: { level?: number }): Uint8Array<ArrayBuffer>;
  sleep(time: number | Date): Promise<void>;
  which(name: string, options?: { PATH?: string; cwd?: string }): string | null;
  escapeHTML(text: unknown): string;
  readonly main: string;
  serve<Data = undefined>(options: import('bao').ServeOptions<Data>): import('bao').Server<Data>;
};

declare module 'bao:test' {
  type Awaitable = void | Promise<void>;
  type Body = (done: (error?: unknown) => void) => Awaitable;
  type Options = number | { timeout?: number; retry?: number; repeats?: number };
  interface Each {
    <T extends readonly unknown[] | readonly [unknown]>(table: readonly T[]): (name: string, body: (...args: T) => Awaitable, options?: Options) => void;
    <T>(table: readonly T[]): (name: string, body: (value: T) => Awaitable, options?: Options) => void;
    (names: TemplateStringsArray, ...values: unknown[]): (name: string, body: (row: any) => Awaitable, options?: Options) => void;
  }
  interface Declare<B> {
    (name: string, body?: B, options?: Options): void;
    only: Declare<B>; skip: Declare<B>; todo: Declare<B>; failing: Declare<B>;
    if(condition: unknown): Declare<B>; skipIf(condition: unknown): Declare<B>;
    each: Each;
  }
  export const describe: Declare<() => void>;
  export const test: Declare<Body>;
  export const it: Declare<Body>;
  export function beforeAll(body: Body, options?: Options): void;
  export function beforeEach(body: Body, options?: Options): void;
  export function afterEach(body: Body, options?: Options): void;
  export function afterAll(body: Body, options?: Options): void;
  export function onTestFinished(body: Body): void;
  interface Matchers<R> {
    not: Matchers<R>; resolves: Matchers<Promise<void>>; rejects: Matchers<Promise<void>>;
    toBe(expected: unknown): R; toEqual(expected: unknown): R; toStrictEqual(expected: unknown): R; toMatchObject(expected: object): R;
    toBeTruthy(): R; toBeFalsy(): R; toBeNull(): R; toBeUndefined(): R; toBeDefined(): R; toBeNaN(): R;
    toBeCloseTo(expected: number, digits?: number): R; toBeInstanceOf(type: unknown): R;
    toBeGreaterThan(expected: number | bigint): R; toBeGreaterThanOrEqual(expected: number | bigint): R; toBeLessThan(expected: number | bigint): R; toBeLessThanOrEqual(expected: number | bigint): R;
    toContain(item: unknown): R; toContainEqual(item: unknown): R; toHaveLength(length: number): R; toHaveProperty(path: string | (string | number)[], value?: unknown): R; toMatch(pattern: string | RegExp): R;
    toThrow(expected?: unknown): R;
    toHaveBeenCalled(): R; toHaveBeenCalledTimes(times: number): R; toHaveBeenCalledWith(...args: unknown[]): R; toHaveBeenLastCalledWith(...args: unknown[]): R; toHaveBeenNthCalledWith(n: number, ...args: unknown[]): R;
    toMatchSnapshot(hint?: string): R; toMatchInlineSnapshot(snapshot?: string): R;
  }
  interface Shapes { any(type: unknown): any; anything(): any; objectContaining(sample: object): any; arrayContaining(sample: unknown[]): any; stringContaining(text: string): any; stringMatching(pattern: string | RegExp): any }
  export const expect: Shapes & { (value: unknown, label?: string): Matchers<void>; not: Omit<Shapes, 'any' | 'anything'>; extend(matchers: object): void; assertions(count: number): void; hasAssertions(): void };
  type Fn = (...args: any[]) => any;
  export type Mock<F extends Fn> = F & {
    mock: { calls: Parameters<F>[]; results: { type: 'return' | 'throw' | 'incomplete'; value: any }[] };
    mockReturnValue(value: ReturnType<F>): Mock<F>; mockReturnValueOnce(value: ReturnType<F>): Mock<F>; mockResolvedValue(value: Awaited<ReturnType<F>>): Mock<F>; mockRejectedValue(error: unknown): Mock<F>;
    mockImplementation(body: F): Mock<F>; mockClear(): Mock<F>; mockReset(): Mock<F>; mockRestore(): void;
  };
  export const mock: { <F extends Fn>(body?: F): Mock<F>; module(name: string, make: () => object | Promise<object>): void | Promise<void>; restore(): void };
  export function spyOn<T extends object, K extends keyof T>(object: T, name: K): Mock<T[K] & Fn>;
  export const jest: {
    fn: typeof mock; spyOn: typeof spyOn; mock(name: string, make?: () => object): void; clearAllMocks(): void; resetAllMocks(): void; restoreAllMocks(): void;
    useFakeTimers(options?: { now?: number | Date }): void; useRealTimers(): void; advanceTimersByTime(ms: number): void; advanceTimersByTimeAsync(ms: number): Promise<void>; runAllTimers(): void; runOnlyPendingTimers(): void; setSystemTime(time?: number | Date): void;
  };
  export const vi: typeof jest;
}
