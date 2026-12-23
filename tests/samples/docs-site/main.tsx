// A static site generator: Markdown and JSX components in, HTML files out.
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { marked } from 'marked';
import { renderToString } from 'preact-render-to-string';
import { Layout, type Page } from './layout.tsx';

const source = join(import.meta.dirname, 'content');
const out = join(import.meta.dirname, 'out');

async function load(name: string): Promise<Page> {
  const text = await readFile(join(source, name), 'utf8');
  const [, head = '', body = ''] = /^---\n(.*?)\n---\n(.*)$/s.exec(text) ?? [];
  const meta = Object.fromEntries(head.split('\n').map((line) => line.split(/:\s*/, 2) as [string, string]));
  const html = await marked.parse(body);
  return {
    slug: name.replace(/\.md$/, ''),
    title: meta.title ?? name,
    order: Number(meta.order),
    draft: meta.draft === 'true',
    html: html.replace(/href="(\w+)\.md"/g, 'href="$1.html"'),
  };
}

const names = (await readdir(source)).filter((n) => n.endsWith('.md'));
const pages = (await Promise.all(names.map(load))).filter((p) => !p.draft).sort((a, b) => a.order - b.order);

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await Promise.all(pages.map((page) =>
  writeFile(join(out, `${page.slug}.html`), `<!doctype html>${renderToString(<Layout page={page} pages={pages} />)}\n`)));

for (const name of (await readdir(out)).sort()) {
  const file = join(out, name);
  console.log(`== ${name}, ${(await stat(file)).size} bytes\n${await readFile(file, 'utf8')}`);
}
await rm(out, { recursive: true });
