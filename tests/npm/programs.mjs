// What run.sh does with each package: `programs.mjs <name>` runs one and prints what it answers.
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const folder = () => mkdtemp(join(tmpdir(), 'npm-'));
const listening = async (server) => { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return `http://127.0.0.1:${server.address().port}`; };

const programs = {
  // Values and data
  async lodash() { const { default: _ } = await import('lodash'); return [_.chunk([1, 2, 3], 2), _.groupBy(['a', 'bb', 'cc'], 'length'), _.merge({ a: { b: 1 } }, { a: { c: 2 } }), _.template('hi <%= name %>')({ name: 'Ada' })]; },
  async ramda() { const R = await import('ramda'); return R.pipe(R.map(R.multiply(2)), R.filter(R.gt(R.__, 3)), R.sum)([1, 2, 3]); },
  async rxjs() { const { from, map, mergeMap, delay, of, toArray, lastValueFrom } = await import('rxjs'); return lastValueFrom(from([3, 1, 2]).pipe(mergeMap((x) => of(x).pipe(delay(x * 60))), map((x) => x * 10), toArray())); },
  async immer() { const { produce } = await import('immer'); const a = { list: [1], same: {} }, b = produce(a, (d) => { d.list.push(2); }); return [a, b, a.same === b.same, Object.isFrozen(b)]; },
  async immutable() { const { Map, List } = await import('immutable'); return Map({ a: List([1]) }).updateIn(['a'], (l) => l.push(2)).toJS(); },
  async 'decimal.js'() { const { Decimal } = await import('decimal.js'); return [new Decimal('0.1').plus('0.2').toString(), new Decimal(2).sqrt().toFixed(30)]; },
  async mathjs() { const { evaluate, matrix, inv } = await import('mathjs'); return [evaluate('12.7 cm to inch').toString(), inv(matrix([[1, 2], [3, 4]])).toArray().flat().map((x) => +x.toFixed(6))]; },
  async uuid() { const { v5, validate, v4, v7 } = await import('uuid'); return [v5('bao', v5.URL), validate(v4()), validate(v7())]; },
  async nanoid() { const { customAlphabet, nanoid } = await import('nanoid'); return [nanoid().length, /^[ab]{12}$/.test(customAlphabet('ab', 12)())]; },
  async semver() { const { default: semver } = await import('semver'); return [semver.satisfies('1.2.3', '^1.1'), semver.sort(['2.0.0', '1.0.0-rc.1', '1.0.0']), semver.inc('1.2.3', 'minor')]; },
  async 'date-fns'() { const { addMonths, formatDistance, format } = await import('date-fns'); return [format(addMonths(new Date(2026, 0, 31), 1), 'yyyy-MM-dd EEEE'), formatDistance(new Date(0), new Date(9e7))]; },
  async dayjs() { const { default: dayjs } = await import('dayjs'); return dayjs('2026-01-31').add(1, 'month').format('dddd, D MMMM YYYY'); },
  async luxon() { const { DateTime } = await import('luxon'); return DateTime.fromISO('2026-07-01T12:00', { zone: 'Europe/Paris' }).setZone('Asia/Tokyo').setLocale('fr').toLocaleString(DateTime.DATETIME_FULL); },
  // Checking
  async zod() { const { z } = await import('zod'); const S = z.object({ a: z.coerce.number().int(), b: z.string().email().optional() }); return [S.parse({ a: '4' }), S.safeParse({ a: 1.5, b: 'x' }).error.issues.map((i) => [i.path, i.code])]; },
  async ajv() { const { default: Ajv } = await import('ajv'); const ajv = new Ajv({ allErrors: true }), check = ajv.compile({ type: 'object', required: ['x'], properties: { x: { type: 'integer', minimum: 2 } } }); return [check({ x: 3 }), check({ x: 1.5 }), check.errors.map((e) => e.message)]; },
  async joi() { const { default: Joi } = await import('joi'); return Joi.object({ a: Joi.number().min(3), b: Joi.string().required() }).validate({ a: 1 }, { abortEarly: false }).error.message; },
  async valibot() { const v = await import('valibot'); return v.safeParse(v.object({ a: v.pipe(v.string(), v.minLength(3)) }), { a: 'x' }).issues.map((i) => i.message); },
  async effect() { const { Effect, Schedule } = await import('effect'); let n = 0; return Effect.runPromise(Effect.gen(function* () { const x = yield* Effect.retry(Effect.suspend(() => (++n < 3 ? Effect.fail('no') : Effect.succeed(n))), Schedule.recurs(5)); return x * 2; })); },
  // Text and formats
  async 'js-yaml'() { const yaml = await import('js-yaml'); return [yaml.load('a: [1, 2]\nb: &x {c: d}\ne: *x'), yaml.dump({ a: ['x', { y: 1 }] })]; },
  async 'csv-parse'() { const { parse } = await import('csv-parse/sync'); return parse('a,b\n1,"x, ""y"""\n', { columns: true }); },
  async 'fast-xml-parser'() { const { XMLParser } = await import('fast-xml-parser'); return new XMLParser({ ignoreAttributes: false }).parse('<a x="1"><b>2</b><b>3</b></a>'); },
  async marked() { const { marked } = await import('marked'); return marked.parse('# Hi *there*\n\n- a\n- b\n\n```js\nx<1\n```'); },
  async 'markdown-it'() { const { default: MarkdownIt } = await import('markdown-it'); return new MarkdownIt({ linkify: true }).render('see http://x.org\n\n| a |\n|---|\n| b |'); },
  async handlebars() { const { default: H } = await import('handlebars'); return H.compile('{{#each list}}{{@index}}:{{this.n}} {{/each}}{{{raw}}}{{raw}}')({ list: [{ n: 1 }, { n: 2 }], raw: '<b>' }); },
  async ejs() { const { default: ejs } = await import('ejs'); return ejs.render('<% for (const x of list) { %><i><%= x %></i><% } %>', { list: ['a', '<'] }); },
  async cheerio() { const { load } = await import('cheerio'); const $ = load('<ul><li class=a>1<li>2</ul>'); $('li').last().addClass('b').text('two'); return [$('.b').text(), $.html('ul')]; },
  async 'iconv-lite'() { const { default: iconv } = await import('iconv-lite'); return [iconv.decode(Buffer.from([0x82, 0xb1]), 'shift_jis'), iconv.encode('é€', 'win1252')]; },
  // Compilers
  async acorn() { const { parse } = await import('acorn'); return parse('let {a = 1} = b ?? c', { ecmaVersion: 2024 }).body[0].declarations[0].init.operator; },
  async typescript() { const { default: ts } = await import('typescript'); const host = ts.createCompilerHost({}), read = host.getSourceFile; host.getSourceFile = (name, ...rest) => (name === 'x.ts' ? ts.createSourceFile(name, 'const n: number = "s"; const p = Promise.resolve(1).then((x) => x.foo);', 9) : read(name, ...rest)); return ts.getPreEmitDiagnostics(ts.createProgram(['x.ts'], { strict: true, target: 9, types: [] }, host)).map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' ')); },
  async esbuild() { const { transform } = await import('esbuild'); return (await transform('const f = (a?: number) => <b>{a ?? 1}</b>', { loader: 'tsx', minify: true, target: 'es2019' })).code; },
  async '@babel/core'() { const { transformAsync } = await import('@babel/core'); return (await transformAsync('const f = (x) => x ** 2', { configFile: false, babelrc: false, plugins: [({ types: t }) => ({ visitor: { ArrowFunctionExpression(path) { path.arrowFunctionToExpression(); }, Identifier(path) { if (path.node.name === 'x') path.node.name = 'y'; } } })] })).code; },
  async prettier() { const { format } = await import('prettier'); return [await format('const a={b:1,c:[1,2]};if(a)f()', { parser: 'babel', singleQuote: true }), await format('a{color:red;b:c}', { parser: 'css' }), await format('type A=|"a"|"b"', { parser: 'typescript' })]; },
  async eslint() { const { Linter } = await import('eslint'); return new Linter().verify('var a = 1; if (a == 2) debugger', { rules: { eqeqeq: 2, 'no-var': 2, 'no-debugger': 1 } }).map((m) => [m.ruleId, m.line, m.column]); },
  async rollup() { const { rollup } = await import('@rollup/wasm-node'); const files = { main: 'import { used } from "lib"; console.log(used)', lib: 'export const used = 1, unused = 2' }; const b = await rollup({ input: 'main', plugins: [{ name: 'files', resolveId: (id) => id, load: (id) => files[id] }] }); return (await b.generate({ format: 'es' })).output[0].code; },
  async postcss() { const { default: postcss } = await import('postcss'); return (await postcss([{ postcssPlugin: 'x', Declaration(d) { if (d.prop === 'size') d.replaceWith({ prop: 'width', value: d.value }); } }]).process('a { size: 1px; b { c: d } }', { from: undefined })).css; },
  async sass() { const sass = await import('sass'); return sass.compileString('$c: red; a { b { color: darken($c, 10%); } }', { logger: sass.Logger.silent }).css; },
  // Pages
  async react() { const { createElement: h, useState, Suspense, use } = await import('react'); const { renderToString, renderToPipeableStream } = await import('react-dom/server'); const { PassThrough } = await import('node:stream'); const { text } = await import('node:stream/consumers');
    const N = () => { const [n] = useState(3); return h('b', { className: 'n' }, n); }, later = new Promise((r) => setTimeout(r, 5, 'late')), L = () => h('i', null, use(later)); const out = new PassThrough();
    const s = renderToPipeableStream(h('div', null, h(Suspense, { fallback: '...' }, h(L))), { onAllReady() { s.pipe(out); } }); return [renderToString(h(N)), await text(out)]; },
  async vue() { const { createSSRApp, ref, computed } = await import('vue'); const { renderToString } = await import('vue/server-renderer'); return renderToString(createSSRApp({ setup() { const n = ref(2); return { n, d: computed(() => n.value * 2) }; }, template: '<p :class="{ on: n > 1 }">{{ d }}<i v-for="x in n">{{ x }}</i></p>' })); },
  async preact() { const { h } = await import('preact'); const { render } = await import('preact-render-to-string'); return render(h('p', { style: { color: 'red' } }, 'a<b')); },
  async svelte() { const { compile } = await import('svelte/compiler'); return compile('<script>let { n = 1 } = $props()</script><b>{n}</b>', { generate: 'server' }).js.code.includes('$$renderer'); },
  async '@reduxjs/toolkit'() { const { createSlice, configureStore } = await import('@reduxjs/toolkit'); const s = createSlice({ name: 'n', initialState: { n: 0 }, reducers: { add(s, a) { s.n += a.payload; } } }), store = configureStore({ reducer: s.reducer, devTools: false }); store.dispatch(s.actions.add(4)); return store.getState(); },
  async mobx() { const { makeAutoObservable, autorun } = await import('mobx'); const seen = [], o = makeAutoObservable({ a: 1, get b() { return this.a * 2; }, up() { this.a++; } }); autorun(() => seen.push(o.b)); o.up(); return seen; },
  async three() { const { Vector3, Matrix4, Raycaster, Mesh, BoxGeometry } = await import('three'); const m = new Mesh(new BoxGeometry(1, 1, 1)); return [new Vector3(1, 0, 0).applyMatrix4(new Matrix4().makeRotationZ(Math.PI / 2)).toArray().map((x) => Math.round(x)), new Raycaster(new Vector3(0, 0, 5), new Vector3(0, 0, -1)).intersectObject(m)[0].distance]; },
  async d3() { const d3 = await import('d3'); return [d3.scaleLinear([0, 10], [0, 100])(4), d3.line()([[0, 1], [2, 3]]), d3.format(',.2f')(12345.678)]; },
  // Servers and clients
  async express() { const { default: express } = await import('express'); const app = express(); app.use(express.json()); app.post('/x/:id', (q, r) => r.status(201).json({ id: q.params.id, got: q.body })); const { createServer } = await import('node:http'); const s = createServer(app), url = await listening(s); const r = await fetch(`${url}/x/4`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' }); const out = [r.status, await r.json(), r.headers.get('x-powered-by')]; s.close(); return out; },
  async fastify() { const { default: fastify } = await import('fastify'); const app = fastify(); app.get('/x', { schema: { response: { 200: { type: 'object', properties: { a: { type: 'integer' } } } } } }, () => ({ a: 1, secret: 2 })); const r = await app.inject('/x'); await app.close(); return [r.statusCode, r.body]; },
  async koa() { const { default: Koa } = await import('koa'); const app = new Koa(); app.use(async (c, next) => { await next(); c.set('x-t', 'y'); }); app.use((c) => { c.body = { path: c.path }; }); const s = app.listen(0, '127.0.0.1'); await once(s, 'listening'); const r = await fetch(`http://127.0.0.1:${s.address().port}/p`); const out = [await r.json(), r.headers.get('x-t')]; s.close(); return out; },
  async hono() { const { Hono } = await import('hono'); const { cors } = await import('hono/cors'); const app = new Hono().use(cors()).get('/x/:y', (c) => c.json(c.req.param())); const r = await app.request('/x/z'); return [await r.json(), r.headers.get('access-control-allow-origin')]; },
  async ws() { const { WebSocketServer, WebSocket } = await import('ws'); const s = new WebSocketServer({ port: 0, host: '127.0.0.1' }); await once(s, 'listening'); s.on('connection', (c) => c.on('message', (m) => c.send(`echo ${m}`))); const c = new WebSocket(`ws://127.0.0.1:${s.address().port}`); await once(c, 'open'); c.send('hi'); const [m] = await once(c, 'message'); c.close(); s.close(); return String(m); },
  async 'socket.io'() { const { Server } = await import('socket.io'); const { io } = await import('socket.io-client'); const { createServer } = await import('node:http'); const h = createServer(), s = new Server(h); s.on('connection', (c) => c.on('sum', (a, b, done) => done(a + b))); const url = await listening(h), c = io(url); const out = await c.emitWithAck('sum', 2, 3); c.close(); s.close(); return out; },
  async axios() { const { default: axios } = await import('axios'); const { createServer } = await import('node:http'); const s = createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }).on('end', () => r.writeHead(q.url === '/no' ? 404 : 200, { 'content-type': 'application/json' }).end(JSON.stringify({ m: q.method, b }))); }), url = await listening(s); const out = [(await axios.post(url, { a: 1 })).data, await axios.get(`${url}/no`).catch((e) => e.response.status)]; s.close(); return out; },
  async got() { const { default: got } = await import('got'); const { createServer } = await import('node:http'); let n = 0; const s = createServer((q, r) => r.writeHead(++n < 3 ? 503 : 200).end('{"n":' + n + '}')), url = await listening(s); const out = await got(url, { retry: { limit: 4, calculateDelay: ({ computedValue }) => computedValue && 1 } }).json(); s.close(); return out; },
  async undici() { const { request, Pool } = await import('undici'); const { createServer } = await import('node:http'); const s = createServer((q, r) => r.end(q.url)), url = await listening(s); const pool = new Pool(url); const out = [await (await request(`${url}/a`)).body.text(), (await Promise.all([1, 2, 3].map(async (i) => (await pool.request({ path: `/${i}`, method: 'GET' })).body.text())))]; await pool.close(); s.close(); s.closeAllConnections(); return out; },
  async graphql() { const { graphql, buildSchema } = await import('graphql'); return graphql({ schema: buildSchema('type Query { add(a: Int!, b: Int = 2): Int }'), source: '{ add(a: 1) x: add(a: 1, b: 5) }', rootValue: { add: async ({ a, b }) => a + b } }); },
  async '@trpc/server'() { const { initTRPC } = await import('@trpc/server'); const t = initTRPC.create(), r = t.router({ hi: t.procedure.query(({ ctx }) => `hi ${ctx.who}`) }); return t.createCallerFactory(r)({ who: 'Ada' }).hi(); },
  async nodemailer() { const { default: nodemailer } = await import('nodemailer'); const sent = await nodemailer.createTransport({ jsonTransport: true }).sendMail({ from: 'a@example.org', to: 'b@example.org', subject: 'é', text: 'x' }); return JSON.parse(sent.message).subject; },
  // Secrets
  async jsonwebtoken() { const { default: jwt } = await import('jsonwebtoken'); const t = jwt.sign({ a: 1, iat: 1 }, 'k'); let bad; try { jwt.verify(t, 'other'); } catch (e) { bad = e.message; } return [t, jwt.verify(t, 'k'), bad]; },
  async jose() { const { SignJWT, jwtVerify, generateKeyPair } = await import('jose'); const { publicKey, privateKey } = await generateKeyPair('ES256'); const t = await new SignJWT({ a: 1 }).setProtectedHeader({ alg: 'ES256' }).sign(privateKey); return (await jwtVerify(t, publicKey)).payload; },
  async bcryptjs() { const { default: b } = await import('bcryptjs'); const h = await b.hash('pw', 4); return [h.length, await b.compare('pw', h), await b.compare('no', h)]; },
  async '@noble/curves'() { const { ed25519 } = await import('@noble/curves/ed25519.js'); const k = new Uint8Array(32).fill(7), m = new TextEncoder().encode('m'), s = ed25519.sign(m, k); return [Buffer.from(s).toString('hex').slice(0, 32), ed25519.verify(s, m, ed25519.getPublicKey(k))]; },
  // Command lines, files and logs
  async commander() { const { Command } = await import('commander'); let got; new Command().option('-p, --port <n>', 'port', Number).argument('<file>').action((file, o) => { got = [file, o]; }).parse(['x', '-p', '80'], { from: 'user' }); return got; },
  async yargs() { const { default: yargs } = await import('yargs'); return yargs(['go', '--n=3', '--no-color']).scriptName('x').command('go', 'goes').number('n').parse(); },
  async chalk() { const { Chalk } = await import('chalk'); return JSON.stringify(new Chalk({ level: 3 }).bold.hex('#ff8800')('x')); },
  async execa() { const { execa } = await import('execa'); const r = await execa({ reject: false })`sh -c ${'echo out; echo err >&2; exit 3'}`; return [r.stdout, r.stderr, r.exitCode]; },
  async 'fast-glob'() { const { default: glob } = await import('fast-glob'); const d = await folder(); for (const f of ['a.ts', 'b.js', '.c.ts']) await writeFile(join(d, f), ''); return [(await glob('*.ts', { cwd: d })).sort(), (await glob('*', { cwd: d, dot: true })).sort()]; },
  async chokidar() { const { watch } = await import('chokidar'); const d = await folder(), w = watch(d, { ignoreInitial: true }); await once(w, 'ready'); await writeFile(join(d, 'new.txt'), 'x'); const [path] = await once(w, 'add'); await w.close(); return path.slice(d.length + 1); },
  async 'fs-extra'() { const { default: fs } = await import('fs-extra'); const d = await folder(); await fs.outputJson(join(d, 'a/b/c.json'), { x: 1 }); await fs.copy(join(d, 'a'), join(d, 'z')); await fs.remove(join(d, 'a')); return [await fs.readJson(join(d, 'z/b/c.json')), await fs.pathExists(join(d, 'a'))]; },
  async jszip() { const { default: JSZip } = await import('jszip'); const z = new JSZip(); z.file('a.txt', 'hello '.repeat(50)); const b = await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }); return [b.length < 300, (await (await JSZip.loadAsync(b)).file('a.txt').async('string')).length]; },
  async tar() { const { create, extract } = await import('tar'); const d = await folder(), e = await folder(); await writeFile(join(d, 'a.txt'), 'in a tar'); await create({ gzip: true, file: join(d, 'x.tgz'), cwd: d }, ['a.txt']); await extract({ file: join(d, 'x.tgz'), cwd: e }); return readFile(join(e, 'a.txt'), 'utf8'); },
  async pino() { const { default: pino } = await import('pino'); const out = []; const log = pino({ base: null, timestamp: false, redact: ['pw'] }, { write: (l) => out.push(l) }); log.child({ c: 1 }).info({ pw: 'x', err: new Error('e').message }, 'hi %d', 3); return out; },
  async winston() { const { default: winston } = await import('winston'); const { Writable } = await import('node:stream'); const out = [], log = winston.createLogger({ format: winston.format.simple(), transports: [new winston.transports.Stream({ stream: new Writable({ write(c, e, done) { out.push(String(c)); done(); } }) })] }); log.warn('careful', { a: 1 }); await new Promise((r) => setTimeout(r, 10)); return out; },
  async dotenv() { const { parse } = await import('dotenv'); return parse('A=1\nB="x\\ny" # c\n'); },
  async debug() { return require('debug')('x').enabled; },
  // Databases
  async 'drizzle-orm'() { const { drizzle } = await import('drizzle-orm/pg-proxy'); const { pgTable, integer, text } = await import('drizzle-orm/pg-core'); const { eq, and, gt } = await import('drizzle-orm'); const t = pgTable('t', { id: integer(), name: text() }); return drizzle(async () => ({ rows: [] })).select().from(t).where(and(eq(t.name, 'x'), gt(t.id, 2))).toSQL(); },
  async kysely() { const { Kysely, PostgresAdapter, DummyDriver, PostgresIntrospector, PostgresQueryCompiler } = await import('kysely'); const db = new Kysely({ dialect: { createAdapter: () => new PostgresAdapter(), createDriver: () => new DummyDriver(), createIntrospector: (d) => new PostgresIntrospector(d), createQueryCompiler: () => new PostgresQueryCompiler() } }); return db.selectFrom('a').innerJoin('b', 'a.id', 'b.a').select(['a.id']).where('b.n', '>', 3).compile().sql; },
  async 'sql.js'() { const { default: init } = await import('sql.js'); const db = new (await init()).Database(); db.run('create table t (a, b)'); db.run('insert into t values (1, ?)', ['x']); return db.exec('select a + 1 as n, b from t'); },
};

const name = process.argv[2];
if (name) console.log(name, '=', await programs[name]());
else console.log(Object.keys(programs).join('\n'));
