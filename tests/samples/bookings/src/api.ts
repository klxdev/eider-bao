import Fastify, { type FastifyError } from 'fastify';
import { book, plan, Refused, report } from './bookings.ts';
import { context, enter, log } from './context.ts';

export function api() {
  const app = Fastify();
  app.addHook('onRequest', (request, reply, done) => {
    enter({ request: String(request.headers['x-request-id'] ?? request.id), user: request.headers['x-user'] as string | undefined });
    reply.header('x-request-id', context()!.request);
    done();
  });
  app.addHook('onResponse', async (request, reply) => { log.info({ status: reply.statusCode }, `${request.method} ${request.url}`); });
  app.setErrorHandler((error: FastifyError | Refused, request, reply) => {
    const status = error instanceof Refused ? error.status : error.statusCode ?? 500;
    log.warn(error.message);
    return reply.code(status).send({ error: status === 500 ? 'internal error' : error.message });
  });

  const id = { type: 'object', properties: { id: { type: 'integer' } } } as const;
  app.get('/shows', report);
  app.get<{ Params: { id: number } }>('/shows/:id', { schema: { params: id } }, (request) => plan(request.params.id));
  app.post<{ Params: { id: number }; Body: { seats: number[] } }>('/shows/:id/bookings', {
    schema: {
      params: id,
      body: { type: 'object', required: ['seats'], properties: { seats: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'integer', minimum: 1 } } } },
    },
    preHandler: async () => { if (!context()!.user) throw new Refused('who are you?', 401); },
  }, async (request, reply) => reply.code(201).send(await book(request.params.id, request.body.seats)));
  return app;
}
