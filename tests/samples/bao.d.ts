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
  export interface Server<Data> {
    readonly port: number;
    readonly url: URL;
    /** Stops listening. With `true`, also closes the connections that are open. */
    stop(closeConnections?: boolean): Promise<void>;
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
    fetch(request: Request, server: Server<Data>): Response | undefined | Promise<Response | undefined>;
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
