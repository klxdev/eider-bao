// The parts of the Bao API that the samples use.
declare const Bao: {
  serve(options: { port?: number; fetch: (req: Request) => Response | Promise<Response> }): {
    readonly port: number;
    /** Stops listening. With `true`, also closes the connections that are open. */
    stop(closeConnections?: boolean): Promise<void>;
  };
};
