// Bao.serve on Node, so that run.sh can check the samples themselves: run.sh --node
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { transformSync } from 'esbuild';

globalThis.Bao = {
  Transpiler: class {
    #options;
    constructor(options) { this.#options = options; }
    transformSync(code) { return transformSync(code, { jsx: 'automatic', ...this.#options }).code; }
  },
  serve({ port = 3000, fetch }) {
    port ||= 20000 + Math.floor(Math.random() * 10000); // Node reports the real one too late
    const server = createServer(async (req, res) => {
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Readable.toWeb(req);
      try {
        const r = await fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, body, duplex: 'half' }));
        res.writeHead(r.status, [...r.headers].flat());
        res.end(Buffer.from(await r.arrayBuffer()));
      } catch (error) {
        console.error(error);
        res.writeHead(500).end('Internal Server Error');
      }
    }).listen(port, '127.0.0.1');
    return {
      port,
      url: new URL(`http://127.0.0.1:${port}/`),
      stop(closeConnections) {
        const closed = new Promise((resolve) => server.close(resolve));
        closeConnections ? server.closeAllConnections() : server.closeIdleConnections();
        return closed;
      },
    };
  },
};
