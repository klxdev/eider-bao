import { late } from './cycle-a.mjs';
export const b = 'b ' + typeof late;
