export let count = 0;
export function log(...values) { console.log(++count, ...values); }
