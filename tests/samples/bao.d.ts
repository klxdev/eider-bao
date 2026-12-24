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
