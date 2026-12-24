// What belongs to the request that is being answered: nothing has to pass it along.
import { AsyncLocalStorage } from 'node:async_hooks';
import pino from 'pino';
import type { Tx } from './database.ts';

export interface Context { request: string; user?: string; tx?: Tx }
const storage = new AsyncLocalStorage<Context>();
export const context = () => storage.getStore();
export const within = <T>(more: Partial<Context>, run: () => T): T => storage.run({ request: '-', ...storage.getStore(), ...more }, run);
export const enter = (context: Context) => storage.enterWith(context);

export const lines: Array<Record<string, unknown>> = [];
export const log = pino(
  { base: null, timestamp: false, mixin: () => ({ request: context()?.request, user: context()?.user }) },
  { write: (line: string) => { lines.push(JSON.parse(line)); } },
);
