// Runs one file of the web platform tests and prints its results as JSON, for run.mjs.
//   bao one.mjs <root of the tests> <file, from there> [<variant, such as ?1-100>]
import fs from 'node:fs';
import path from 'node:path';

const [root, name, variant = ''] = process.argv.slice(2), file = path.join(root, name);
const source = fs.readFileSync(file, 'utf8'), base = `http://web-platform.test:8000/${name.replace(/\.js$/, '.html')}${variant}`;
globalThis.self = globalThis;
globalThis.GLOBAL = { isWindow: () => false, isWorker: () => false, isShadowRealm: () => false };
globalThis.location = new URL(base);
delete globalThis.Worker; // their scripts would have to come from the server
// Files of the tests themselves; there is no server.
const { fetch } = globalThis, read = (url) => fs.readFileSync(path.join(root, decodeURIComponent(new URL(url, base).pathname).replace('/resources/WebIDLParser.js', '/resources/webidl2/lib/webidl2.js')));
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.url;
  if (/^(?:data|blob):/.test(url)) return fetch(input, init);
  return new Response(read(url), { headers: url.endsWith('.json') ? { 'content-type': 'application/json' } : {} });
};
(0, eval)(`${read('/resources/testharness.js')}\n//# sourceURL=testharness.js`);
const page = new EventTarget();
for (const name of ['addEventListener', 'removeEventListener', 'dispatchEvent']) globalThis[name] ??= page[name].bind(page);
const results = [];
let done = false;
const finish = (status, message) => {
  if (done) return;
  done = true;
  process.stdout.write(`${JSON.stringify({ status, message, results })}\n`, () => process.exit(0));
};
add_result_callback(({ name, status, message }) => results.push([name, status, message ?? undefined]));
add_completion_callback((_, { status, message }) => finish(['ok', 'error', 'timeout', 'error'][status], message ?? undefined));
// Errors that nothing caught reach the harness as events, as in a browser; some tests make them.
process.on('uncaughtException', (error) => { if (!dispatchEvent(Object.assign(new Event('error', { cancelable: true }), { error, message: String(error?.message) }))) return; finish('error', `uncaught: ${error?.message ?? error}`); });
process.on('unhandledRejection', (reason, promise) => { if (!dispatchEvent(Object.assign(new Event('unhandledrejection', { cancelable: true }), { reason, promise }))) return; finish('error', `unhandled rejection: ${reason?.message ?? reason}`); });
setTimeout(() => finish('timeout'), 20000);
try {
  // As one script, because they share their `const`s.
  const scripts = [...source.matchAll(/^\/\/ META: script=(\S+)/gm)].map(([, script]) => read(new URL(script, base).pathname));
  (0, eval)(`${[...scripts, source].join('\n;\n')}\n//# sourceURL=${name}`);
} catch (error) { finish('error', `${error}`); }
