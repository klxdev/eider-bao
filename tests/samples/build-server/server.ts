// The HTTP side: routes, a live log as server-sent events, and files that go out without passing through JavaScript.
import { join } from 'node:path';
import type { Server } from 'bao';
import { type Build, Builder, type Recipe } from './builds.ts';

class HttpError extends Error { constructor(readonly status: number, message: string) { super(message); } }
type Params = { id: string; name: string };

const recipeOf = (value: unknown): Recipe => {
  const { steps, files = {}, env = {} } = (value ?? {}) as Partial<Recipe>;
  if (!Array.isArray(steps) || !steps.length || !steps.every((s) => typeof s?.name === 'string' && typeof s?.run === 'string')) throw new HttpError(422, 'steps: a list of { name, run }');
  if (Object.keys(files).some((name) => name.startsWith('/') || name.split('/').includes('..'))) throw new HttpError(422, 'files: must stay in the directory of the build');
  return { steps, files, env };
};

export function buildServer({ port, directory, atOnce = 2 }: { port: number; directory: string; atOnce?: number }): Server<undefined> {
  const builder = new Builder(directory, atOnce);
  const find = (request: { params: Partial<Params> }): Build => {
    const build = builder.builds.get(Number(request.params.id));
    if (!build) throw new HttpError(404, `no build ${request.params.id}`);
    return build;
  };
  const summary = async (build: Build) => ({ id: build.id, state: build.state, failedAt: build.failedAt, artifacts: build.over ? await build.artifacts() : [] });

  return Bao.serve({
    port,
    maxRequestBodySize: 64 * 1024,
    routes: {
      '/': Bao.file(new URL('./page.html', import.meta.url)),
      '/builds': {
        GET: async () => Response.json(await Promise.all([...builder.builds.values()].map(summary))),
        POST: async (request) => {
          // Commands for the shell: another site that is open in the same browser must not send any.
          const local = ['localhost', '127.0.0.1'].includes(new URL(request.url).hostname);
          if (!local || request.headers.get('content-type') !== 'application/json') throw new HttpError(403, 'send JSON, from this machine');
          const recipe = recipeOf(await request.json().catch(() => { throw new HttpError(400, 'not JSON'); }));
          const { id } = builder.add(recipe);
          return Response.json({ id }, { status: 201, headers: { location: `/builds/${id}` } });
        },
      },
      '/builds/:id': {
        GET: async (request) => Response.json(await summary(find(request))),
        DELETE: (request) => new Response(null, { status: find(request).cancel() ? 202 : 409 }),
      },
      // A client that lost the connection says which event it had last.
      '/builds/:id/events': (request) => {
        const build = find(request), events = build.follow(Number(request.headers.get('last-event-id') ?? -1) + 1);
        const body = new ReadableStream<string>({
          async pull(controller) {
            const { value, done } = await events.next();
            if (done) return controller.close();
            const [id, event] = value;
            controller.enqueue(`id: ${id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
          },
          cancel() { void events.return(undefined); },
        });
        return new Response(body.pipeThrough(new TextEncoderStream()), { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } });
      },
      '/builds/:id/log': (request) => new Response(Bao.file(join(find(request).directory, 'log.txt'))),
      '/builds/:id/artifacts/:name': async (request) => {
        const { name } = request.params as Params, file = Bao.file(join(find(request).out, name));
        if (name.includes('/') || !(await file.exists())) throw new HttpError(404, `no artifact ${name}`);
        return new Response(file, { headers: { 'content-disposition': `attachment; filename="${encodeURIComponent(name)}"` } });
      },
    },
    fetch: (request) => { throw new HttpError(request.method === 'GET' ? 404 : 405, `${request.method} ${new URL(request.url).pathname}`); },
    error: (error) => (error instanceof HttpError ? Response.json({ error: error.message }, { status: error.status }) : (console.error(error), new Response('Internal error', { status: 500 }))),
  });
}
