// A small build server: it runs jobs as processes, streams their logs and serves what they made.
//   bao main.ts            runs a few builds against it
//   bao main.ts --serve    serves on port 3000. It runs any command it is sent, so only on this machine
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Event, Recipe } from './builds.ts';
import { buildServer } from './server.ts';

const directory = await mkdtemp(join(tmpdir(), 'builds-'));
if (process.argv.includes('--serve')) {
  const server = buildServer({ port: 3000, directory });
  console.log(server.url.href);
} else {
  const server = buildServer({ port: 0, directory }), url = (path: string) => new URL(path, server.url);
  const headers = { 'content-type': 'application/json' };
  const start = async (recipe: Recipe): Promise<number> => ((await (await fetch(url('/builds'), { method: 'POST', headers, body: JSON.stringify(recipe) })).json()) as { id: number }).id;
  const get = async (path: string, init?: RequestInit) => { const r = await fetch(url(path), init); return [r.status, r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text()]; };
  /** Reads server-sent events; stops after `limit` of them. */
  async function* follow(id: number, after = -1, limit = Infinity): AsyncGenerator<[number, Event]> {
    const response = await fetch(url(`/builds/${id}/events`), { headers: after < 0 ? {} : { 'last-event-id': String(after) } });
    let rest = '', count = 0;
    for await (const text of response.body!.pipeThrough(new TextDecoderStream())) {
      const parts = (rest + text).split('\n\n');
      rest = parts.pop()!;
      for (const part of parts) {
        yield [Number(/^id: (\d+)/m.exec(part)![1]), JSON.parse(/^data: (.*)/m.exec(part)![1]!) as Event];
        if (++count === limit) return;
      }
    }
  }
  const text = (event: Event): string => (event.type === 'line' ? `  ${event.text}` : event.type === 'step' ? `> ${event.name}` : `= ${event.state}`);

  console.log('A build that passes, as it happens:');
  const site = await start({
    files: { 'src/index.html': '<h1>Hello from build $BUILD</h1>\n', 'src/style.css': 'h1 { color: teal }\n' },
    env: { TARGET: 'production' },
    steps: [
      { name: 'check', run: 'ls src\necho "target: $TARGET"' },
      { name: 'build', run: 'sed "s/\\$BUILD/$BUILD/" src/index.html > "$OUT/index.html"\necho "a warning" >&2\nhead -c 3000000 /dev/zero | tr "\\0" x > "$OUT/large.bin"' },
      { name: 'pack', run: 'gzip -n -c src/style.css > "$OUT/style.css.gz"' },
    ],
  });
  for await (const [, event] of follow(site)) console.log(text(event));
  console.log(await get(`/builds/${site}`));
  console.log('page:', await get(`/builds/${site}/artifacts/index.html`));
  const large = `/builds/${site}/artifacts/large.bin`, whole = await fetch(url(large)), part = await fetch(url(large), { headers: { range: 'bytes=2999990-' } });
  console.log('large:', whole.headers.get('content-length'), (await whole.bytes()).length, '| the end of it:', part.status, part.headers.get('content-range'), await part.text());
  const css = await fetch(url(`/builds/${site}/artifacts/style.css.gz`));
  console.log('unpacked:', (await new Response(css.body!.pipeThrough(new DecompressionStream('gzip'))).text()).trim());

  console.log('One that fails:');
  const broken = await start({ steps: [{ name: 'test', run: 'echo "1 test failed"\nexit 4' }, { name: 'deploy', run: 'echo never' }] });
  for await (const [, event] of follow(broken)) console.log(text(event));
  console.log(await get(`/builds/${broken}`), await get(`/builds/${broken}/log`));

  console.log('Three at once, two at a time; one is cancelled, and a reader comes back:');
  const slow = await start({ steps: [{ name: 'wait', run: 'echo waiting\nexec sleep 30' }] });
  const counts = await start({ steps: [{ name: 'count', run: 'for i in 1 2 3 4 5 6; do echo $i; sleep 0.05; done' }] });
  const third = await start({ steps: [{ name: 'last', run: 'echo at last' }] });
  let last = -1;
  const seen: string[] = [];
  for await (const [id, event] of follow(counts, -1, 4)) { last = id; seen.push(text(event).trim()); }
  seen.push('(gone)');
  for await (const [, event] of follow(counts, last)) seen.push(text(event).trim());
  console.log(seen.join(' '));
  for await (const [, event] of follow(third)) if (event.type === 'line') console.log(event.text);
  console.log('cancel:', (await get(`/builds/${slow}`, { method: 'DELETE' }))[0]);
  for await (const [, event] of follow(slow)) if (event.type === 'state' && event.state !== 'running') console.log(event.state);
  console.log('cancel again:', (await get(`/builds/${slow}`, { method: 'DELETE' }))[0]);

  console.log('What it refuses:');
  for (const body of ['{', '{"steps":[]}', JSON.stringify({ steps: [{ name: 'x', run: '' }], files: { '../x': '' } }), 'x'.repeat(100_000)]) console.log(...await get('/builds', { method: 'POST', headers, body }));
  console.log(...await get('/builds', { method: 'POST', body: '{}' }));
  console.log(...await get('/builds/99'), ...await get(`/builds/${site}/artifacts/..%2Flog.txt`), ...await get('/nothing'), ...await get('/', { method: 'PATCH' }));
  await server.stop();
  await rm(directory, { recursive: true });
}
