// A help desk: NestJS on Express, with TypeORM on SQLite. All of them read the types of classes at
// run time, from `emitDecoratorMetadata`.
import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './src/tickets.ts';

const app = await NestFactory.create(AppModule, { logger: ['error', 'warn'] });
app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
const serve = process.argv.includes('--serve');
await app.listen(serve ? 3000 : 0, '127.0.0.1');
const url = await app.getUrl();

if (serve) {
  app.enableShutdownHooks();
  console.log(`${url}/tickets`);
} else {
  const call = async (method: string, path: string, body?: object, role = 'agent') => {
    const r = await fetch(`${url}/tickets${path}`, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-role': role } });
    const text = await r.text();
    const answer = text ? JSON.parse(text, (key, value) => (key === 'created' ? !Number.isNaN(Date.parse(value)) : value)) : '';
    console.log(method, path || '/', r.status, JSON.stringify(answer));
  };
  await call('POST', '', { subject: 'Printer is on fire', tags: ['hardware'], id: 99 });
  await call('POST', '', { subject: 'Cannot log in' });
  await call('POST', '', { subject: 'No', tags: ['a', 2] });
  await call('PATCH', '/1', { agent: 'Ada', status: 'waiting' });
  await call('PATCH', '/2', { agent: 'Ada' });
  await call('PATCH', '/2', { status: 'lost' });
  await call('GET', '?status=waiting');
  await call('GET', '?status=nope');
  await call('GET', '/load');
  await call('DELETE', '/1');
  await call('DELETE', '/1', undefined, 'admin');
  await call('GET', '/1');
  await call('GET', '/x');
  await app.close();
}
