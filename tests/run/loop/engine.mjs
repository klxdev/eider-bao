// Work that waits on the engine's own run loop.
// An empty WebAssembly module: compiled on another thread, which then has to wake the loop.
const module = await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
console.log('compiled:', module instanceof WebAssembly.Module);

// The registry's callback comes from a collection, which only happens when the garbage
// collector's timers run or enough is allocated.
let collected = false;
const registry = new FinalizationRegistry(() => { collected = true; });
(() => { for (let i = 0; i < 1000; i++) registry.register({ i }, i); })();
const until = Date.now() + 20000;
while (!collected && Date.now() < until) {
  for (let i = 0; i < 100; i++) new Array(10000).fill(i);
  await new Promise((resolve) => setTimeout(resolve, 1));
}
console.log('collected:', collected);
