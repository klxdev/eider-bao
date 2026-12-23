// Crawls a website and reports broken links: many requests at once, with a limit, a timeout
// for each request, and retries.
import pLimit from 'p-limit';
import { startSite } from './site.ts';

type Outcome = { ok: true; status: number; links: URL[] } | { ok: false; reason: string };

const site = startSite();
const home = new URL(`http://127.0.0.1:${site.port}/`);
const limit = pLimit(8);
const seen = new Map<string, Promise<Outcome>>();
const foundOn = new Map<string, string>();
let active = 0, most = 0;

async function visit(url: URL, retries = 3): Promise<Outcome> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(500), headers: { accept: 'text/html' } });
    if (response.status === 503 && retries > 0) {
      await response.body?.cancel();
      return visit(url, retries - 1);
    }
    if (!response.ok) return { ok: false, reason: `status ${response.status}` };
    const html = await response.text();
    const links = Array.from(html.matchAll(/href="([^"]+)"/g), ([, href]) => new URL(href!, response.url));
    return { ok: true, status: response.status, links };
  } catch (error) {
    return { ok: false, reason: error instanceof DOMException ? error.name : String(error) };
  }
}

async function crawl(url: URL, from: string): Promise<void> {
  url.hash = '';
  if (url.origin !== home.origin || seen.has(url.href)) return;
  foundOn.set(url.href, from);
  const outcome = limit(async () => {
    most = Math.max(most, ++active);
    try { return await visit(url); } finally { active--; }
  });
  seen.set(url.href, outcome);
  const result = await outcome;
  if (result.ok) await Promise.all(result.links.map((link) => crawl(link, url.pathname)));
}

await crawl(home, '(start)');
const results = await Promise.all([...seen].map(async ([href, outcome]) => ({ href, outcome: await outcome })));
const broken = results.flatMap(({ href, outcome }) => (outcome.ok ? [] : [{ href, reason: outcome.reason }]));

console.log(`${results.length} pages, ${broken.length} broken, at most ${most} requests at once`);
for (const { href, reason } of broken.sort((a, b) => a.href.localeCompare(b.href))) {
  console.log(`  ${href.slice(home.origin.length)}  ${reason}  (linked from ${foundOn.get(href)})`);
}
await site.stop(true);
