# Answers whose bodies come in pieces, for tests/fetch/run.sh. Prints its port.
import gzip, http.server, sys, threading, time, zlib


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *_):
        pass

    def chunk(self, data):
        self.wfile.write(b'%x\r\n%s\r\n' % (len(data), data))
        self.wfile.flush()

    def head(self, *headers):
        self.send_response(200)
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()

    def do_GET(self):
        chunked = ('Transfer-Encoding', 'chunked')
        try:
            if self.path == '/slow':
                self.head(chunked)
                for i in range(4):
                    self.chunk(b'part %d\n' % i)
                    time.sleep(0.1)
                self.chunk(b'')
            elif self.path == '/gzip':
                self.head(chunked, ('Content-Encoding', 'gzip'))
                z = zlib.compressobj(wbits=31)
                for i in range(3):
                    self.chunk(z.compress(b'zipped %d ' % i * 1000) + z.flush(zlib.Z_SYNC_FLUSH))
                    time.sleep(0.05)
                self.chunk(z.flush())
                self.chunk(b'')
            elif self.path == '/small-gzip':
                body = gzip.compress(b'small')
                self.head(('Content-Encoding', 'gzip'), ('Content-Length', str(len(body))))
                self.wfile.write(body)
            elif self.path == '/big':
                self.head(('Content-Length', str(200 << 20)))
                block = bytes(range(256)) * 4096
                for _ in range(200):
                    self.wfile.write(block)
            elif self.path == '/endless':
                self.head(chunked)
                while True:
                    self.chunk(b'tick\n')
                    time.sleep(0.02)
            elif self.path == '/cut':
                self.head(('Content-Length', '100'))
                self.wfile.write(b'only this')
                self.wfile.flush()
                time.sleep(0.1)
                self.close_connection = True
            elif self.path == '/headers':
                body = '\n'.join(f'{k.lower()}: {v}' for k, v in self.headers.items() if k.lower() != 'host').encode()
                self.head(('Content-Length', str(len(body))))
                self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            Handler.gone = True
            self.close_connection = True

    do_POST = do_GET


server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
server.daemon_threads = True
print(server.server_port, flush=True)
threading.Timer(120, lambda: server.shutdown()).start()
server.serve_forever()
