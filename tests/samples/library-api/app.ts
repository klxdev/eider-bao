import compression from 'compression';
import cookieParser from 'cookie-parser';
import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { z } from 'zod';
import { Conflict, type Library } from './store.ts';

const NewBook = z.object({ title: z.string().min(1), author: z.string().min(1), year: z.coerce.number().int().min(1450).max(2100) });
const Id = z.object({ id: z.coerce.number().int().positive() });

const signedIn: RequestHandler = (request, response, next) => {
  const reader = request.signedCookies.reader;
  if (!reader) return void response.status(401).json({ error: 'sign in first' });
  response.locals.reader = reader;
  next();
};

export function createApp(library: Library): express.Express {
  const app = express();
  app.use(helmet(), compression({ threshold: 200, filter: (request, response) => response.getHeader('content-type') !== 'text/event-stream' && compression.filter(request, response) }));
  app.use(express.json(), cookieParser('a secret for this sample'));

  app.post('/sign-in', (request, response) => {
    const { name } = z.object({ name: z.string().min(2) }).parse(request.body);
    response.cookie('reader', name, { signed: true, httpOnly: true }).status(204).end();
  });

  const books = express.Router();
  books.get('/', (request, response) => {
    const { q, author } = z.object({ q: z.string().optional(), author: z.string().optional() }).parse(request.query);
    response.json([...library.search({ q, author })]);
  });
  books.get('/:id', (request, response) => {
    const book = library.get(Id.parse(request.params).id);
    if (book) response.json(book);
    else response.status(404).json({ error: 'no such book' });
  });
  books.post('/', signedIn, (request, response) => {
    const book = library.add(NewBook.parse(request.body));
    response.status(201).location(`/books/${book.id}`).json(book);
  });
  // Many at once: a CSV file, sent as a form does it.
  books.post('/import', signedIn, multer({ limits: { fileSize: 100_000 } }).single('file'), (request, response) => {
    if (!request.file) return void response.status(400).json({ error: 'no file' });
    const [header, ...lines] = request.file.buffer.toString('utf8').trim().split('\n');
    const names = header!.split(',');
    const added = lines.map((line) => library.add(NewBook.parse(Object.fromEntries(line.split(',').map((value, i) => [names[i], value])))));
    response.status(201).json({ file: request.file.originalname, added: added.length });
  });
  books.put('/:id/loan', signedIn, (request, response) => {
    const book = library.lend(Id.parse(request.params).id, response.locals.reader);
    response.status(book ? 200 : 404).json(book ?? { error: 'no such book' });
  });
  books.delete('/:id/loan', signedIn, (request, response) => {
    library.giveBack(Id.parse(request.params).id);
    response.sendStatus(204);
  });
  app.use('/books', books);

  // Changes as they happen, as server-sent events.
  app.get('/events', (request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    response.write(': connected\n\n');
    const send = (event: { type: string; book: { title: string } }) => { response.write(`event: ${event.type}\ndata: ${JSON.stringify(event.book)}\n\n`); };
    library.on('change', send);
    request.on('close', () => library.off('change', send));
  });

  app.use((request, response) => { response.status(404).json({ error: `no route for ${request.method} ${request.path}` }); });
  const failed: ErrorRequestHandler = (error, _request, response, _next) => {
    if (error instanceof z.ZodError) response.status(422).json({ error: 'not valid', fields: error.issues.map((issue) => issue.path.join('.')) });
    else if (error instanceof Conflict) response.status(409).json({ error: error.message });
    else response.status(error.status ?? 500).json({ error: error.expose ? error.message : 'internal error' });
  };
  app.use(failed);
  return app;
}
