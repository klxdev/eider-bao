// Host calls that settle promises. __bao_read is internal, until there is a file API.
const path = import.meta.filename;
const read = globalThis.__bao_read;
const bytes = await read(path);
console.log(bytes instanceof Uint8Array, bytes[0] === 47, bytes.length > 100);
const many = await Promise.all(Array.from({ length: 500 }, () => read(path)));
console.log(many.every((b) => b.length === bytes.length));
const error = await read(path + '.missing').catch((e) => e);
console.log(error instanceof Error, error.message !== '');
let fired = 0;
const interval = setInterval(() => fired++, 1);
for (let i = 0; i < 200; i++) await read(path);
while (!fired) await read(path);
clearInterval(interval);
console.log('timers run between reads');
read(path).then((b) => console.log('a read alone keeps the program alive:', b.length === bytes.length));
