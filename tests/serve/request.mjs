// The URL and headers of a request as sent, and the headers of answers.
const server = Bao.serve({ port: 0, fetch: (request) => Response.json({ url: request.url, x: request.headers.get('x') }) });
const ask = async (target, host) => {
  const answer = await fetch(`http://127.0.0.1:${server.port}${target}`, { headers: host ? { host, x: 'host' } : {} });
  console.log(target, host ?? '', (await answer.text()).replaceAll(`:${server.port}`, ':PORT'));
};
for (const target of ['/', '/a/b?x=1&y=a+b', '/a//b/', '/~a/b.c', '/.x/..y', '/%7e/%C3%A9?q=%20', '/?', "/it's"]) await ask(target);
await server.stop();

const types = (response) => [response.headers.get('content-type'), [...response.headers].length];
console.log(types(new Response('a')), types(new Response(null)), types(new Response('a', { headers: { 'Content-Type': 'text/html' } })),
  types(new Response(new Uint8Array(1))), types(Response.json(1)), types(Response.json(1, { headers: { 'content-type': 'a/b' } })), types(Response.json(1, { headers: { x: 'y' } })), types(new Response('a').clone()));
const changed = new Response('a');
changed.headers.set('content-type', 'text/css');
console.log(types(changed), types(changed.clone()));

const tsx = new Bao.Transpiler({ loader: 'tsx', jsxImportSource: '#jsx' });
console.log(tsx.transformSync('const a: number = 1; export const b = <p id="x">{a as any}</p>;'));
console.log(await new Bao.Transpiler({ loader: 'ts' }).transform(new TextEncoder().encode('enum E { A = 1 }')));
try { tsx.transformSync('const a = ;\nlet b: = 1;'); } catch (error) { console.log(error.name, error.message); }
try { new Bao.Transpiler({ loader: 'css' }); } catch (error) { console.log(error.name, error.message); }
