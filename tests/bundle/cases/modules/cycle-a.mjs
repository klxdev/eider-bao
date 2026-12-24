import { b } from './cycle-b.mjs';
export function late() { return 'late ' + b; }
export const fromB = () => b.length;
