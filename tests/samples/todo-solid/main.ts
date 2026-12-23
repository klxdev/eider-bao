// A todo app: Solid 2 on the server and in the browser, with a JSON API between them.
//   main.ts            starts it, uses it as a browser would, and stops
//   main.ts --serve    keeps it running, to open in a browser
import { connect } from './api.ts';
import { createApp } from './server/app.tsx';
import { Store } from './server/store.ts';

const serve = process.argv.includes('--serve');
const store = new Store();
const server = Bao.serve({ port: serve ? 3000 : 0, fetch: createApp(store) });
const base = `http://127.0.0.1:${server.port}`;

for (const title of ['Water the plants', 'Read <Solid> & JSX', 'Call Ada']) await store.add(title);
if (serve) {
  console.log(`Todos on ${base}/`);
} else {
  await tour();
  await server.stop();
}

async function tour() {
  const api = connect(base);
  const show = async (path: string) => {
    const html = await (await fetch(base + path)).text();
    console.log(`\nGET ${path}\n${/<div id="app">(.*?)<\/div>/s.exec(html)![1]!.replace(/<(?=li|form|footer|\/main|\/ul)/g, '\n<')}`);
    return html;
  };

  console.log('added', await api.add('  Sleep '));
  console.log('changed', await api.change(1, { done: true }));
  await api.remove(3);
  console.log('left', (await api.list()).map((todo) => `${todo.id}${todo.done ? ' done' : ''}`).join(', '));
  for (const wrong of [() => api.add(' '), () => api.change(99, {}), () => api.remove(3)]) {
    await wrong().catch((error) => console.log(`${error.name} ${error.status}: ${error.message}`));
  }

  const html = await show('/');
  await show('/?show=done');

  // Follow the imports as a browser does, from the page's script on.
  const { imports } = JSON.parse(/<script type="importmap">(.*?)<\/script>/.exec(html)![1]!);
  const seen = new Set<string>();
  const load = async (url: URL): Promise<void> => {
    if (seen.has(url.pathname)) return;
    seen.add(url.pathname);
    const response = await fetch(url), code = await response.text();
    if (!response.ok) return console.log(`missing: ${url.pathname}`);
    const names = Array.from(code.matchAll(/(?:^|;)\s*(?:(?:import|export)\b[^'";]*?\bfrom\s*|import\s*)["']([^"']+)["']/gm), ([, name]) => name!);
    await Promise.all(names.map((name) => {
      const target = imports[name] ?? (/^\.{0,2}\//.test(name) ? name : undefined);
      return target ? load(new URL(target, url)) : console.log(`not in the import map: ${name}`);
    }));
  };
  await load(new URL('/client.tsx', base));
  const own = [...seen].filter((path) => !path.startsWith('/npm/')).sort();
  console.log(`\nthe browser gets ${own.join(', ')} and ${['solid-js', '@solidjs/web', '@solidjs/signals', '@solidjs/h'].filter((name) => [...seen].some((path) => path.startsWith(`/npm/${name}/`))).join(', ')}`);
  console.log(`outside: ${(await fetch(`${base}/npm/solid-js/%2e%2e/%2e%2e/package.json`)).status}, a server file: ${(await fetch(`${base}/server/store.ts`)).status}`);
}
