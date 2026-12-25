// util's parseArgs, MIMEType, diff, debounce and throttle; vm.compileFunction. The same output as Node's.
import { parseArgs, MIMEType, diff, debounce, throttle } from 'node:util';
import vm from 'node:vm';
const say = (...what) => console.log(...what);
const fails = (run) => { try { run(); } catch (error) { say(error.code, error.message); } };
const options = { all: { type: 'boolean', short: 'a' }, name: { type: 'string', short: 'n', default: 'x' }, tag: { type: 'string', multiple: true } };
say({ ...parseArgs({ args: ['-an', 'me', '--tag=1', '--tag', '2', 'file', '--', '-z'], options, allowPositionals: true }).values });
say({ ...parseArgs({ args: ['--no-all'], options, allowNegative: true }).values });
fails(() => parseArgs({ args: ['--other'], options }));
fails(() => parseArgs({ args: ['--name'], options }));
fails(() => parseArgs({ args: ['word'], options }));
const mime = new MIMEType('Text/HTML; Charset="utf-8"; q=1');
mime.params.set('q', 'a b');
say(`${mime}`, mime.essence, mime.params.get('charset'));
fails(() => new MIMEType('nothing'));
say(diff(['a', 'b', 'c'], ['a', 'c', 'd']));
if (debounce) {
  const seen = [], late = debounce((x) => { seen.push(x); return x * 2; }, 10);
  say(await Promise.all([late(1), late(2)]), seen);
  const one = throttle((x) => x, 1, 60000, { overflow: 'drop' });
  say(await one(5), await one(6).catch(({ code }) => code));
}
const context = vm.createContext({ y: 3 });
say(vm.compileFunction('return x + y', ['x'], { parsingContext: context })(4), vm.compileFunction('return z', [], { contextExtensions: [{ z: 9 }] })());
fails(() => vm.compileFunction('', 'x'));
try { vm.compileFunction('}, function () {'); } catch (error) { say(error.name); }
