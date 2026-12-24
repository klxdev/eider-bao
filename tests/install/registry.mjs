// A package registry over a directory, for run.sh. `/log` answers what was asked for since the last time.
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
const [dir, portFile, secret] = process.argv.slice(2);
let log = [], tokens = []; // with a secret, only for those who have it
const server = Bao.serve({ port: 0, async fetch(req) {
  const path = decodeURIComponent(new URL(req.url).pathname);
  if (path === '/log') return new Response(log.splice(0).sort().join(' '));
  if (path === '/tokens') return new Response(tokens.splice(0).join(' '));
  if (req.headers.has('authorization')) tokens.push(path);
  if (secret && req.headers.get('authorization') !== `Bearer ${secret}`) return new Response('{}', { status: 401 });
  log.push(path);
  try {
    const body = await readFile(`${dir}${path}${path.endsWith('.tgz') ? '' : '/meta.json'}`);
    return new Response(path.endsWith('.tgz') ? body : new TextDecoder().decode(body).replaceAll('REGISTRY', server.url.origin));
  } catch { return new Response('{}', { status: 404 }); }
} });
writeFileSync(portFile, String(server.port));
