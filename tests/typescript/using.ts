const log: string[] = [];
const open = (name: string, fails = false) => ({ name, [Symbol.dispose]() { log.push(`close ${name}`); if (fails) throw new Error(`cannot close ${name}`); } });
const openAsync = (name: string) => ({ name, async [Symbol.asyncDispose]() { await null; log.push(`close ${name}`); } });

function early(): string {
  using a = open('a'), b = open('b');
  using none = null;
  if (a.name) return `${a.name}${b.name}`;
  return 'never';
}
console.log(early(), log.splice(0).join());

for (const n of [1, 2, 3]) { using x = open(`loop${n}`); if (n === 1) continue; if (n === 2) break; }
console.log(log.splice(0).join());

async function waits() {
  await using a: { name: string } = openAsync('async');
  await using s = open('sync in async');
  using u = open('using');
  log.push(`body ${a.name}`);
}
await waits();
console.log(log.splice(0).join());

try { using a = open('one', true); using b = open('two', true); throw new Error('body'); } catch (e: any) {
  console.log(e.name, e.error.message, e.suppressed.error.message, e.suppressed.suppressed.message, log.splice(0).join());
}
try { using bad = {} as any; } catch (e: any) { console.log(e.constructor.name); }
const using = 'a name'; console.log(using);
{
  await using top = openAsync('block');
  const inside = 1;
  function hoisted() { return inside; }
  log.push(`body ${hoisted()}`);
}
console.log(log.splice(0).join());
