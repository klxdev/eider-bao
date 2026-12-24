import { log } from './log.mjs';
export const ready = await new Promise((r) => setTimeout(r, 5, 'ready'));
log('later');
