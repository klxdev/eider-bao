// An expenses app: React in the browser, an API on the server, one language and no build step to
// run. `bao main.ts --serve` starts it on port 3000. Without that it opens its own page in a
// simulated browser, uses it as a person would, and prints what is on the screen.
import { start } from './server';

if (process.argv.includes('--serve')) {
  const { server, size } = await start(3000);
  console.log(`Expenses on ${server.url} (client: ${Math.round(size.packed / 1024)} kB compressed)`);
} else {
  const { server, size } = await start(0);
  const { Window } = await import('happy-dom');
  const window = new Window({ url: server.url.href, settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true } });
  const { document } = window;
  const until = async (what: string, ready: () => unknown) => {
    for (let i = 0; i < 300; i++) { if (ready()) return; await Bao.sleep(10); }
    throw new Error(`waited too long for ${what}`);
  };
  const click = (selector: string) => (document.querySelector(selector) as unknown as HTMLElement).click();
  const type = (name: string, value: string) => { (document.querySelector(`[name=${name}]`) as unknown as HTMLInputElement).value = value; };
  const rows = () => [...document.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent).join(' | '));

  const html = await (await fetch(server.url)).text();
  document.write(html.replace(/<script.*?<\/script>|<link.*?>/g, ''));
  const source = await (await fetch(new URL('/client.js', server.url))).text();
  console.log('client: one file,', source.includes('import ') && /^import /m.test(source) ? 'with imports' : 'no imports', size.packed < 100_000 ? 'under 100 kB compressed' : `${size.packed} bytes`);
  console.log('development code of React:', source.includes('Download the React DevTools'));
  window.eval(source);

  await until('the first rows', () => rows().length === 2);
  console.log(rows(), document.querySelector('#total')!.textContent, document.querySelector('main')!.getAttribute('data-build'));

  click('form button');
  await until('the message', () => document.querySelector('[role=alert]'));
  console.log('empty form:', document.querySelector('[role=alert]')!.textContent);

  type('title', 'Oscilloscope'); type('amount', '129.99'); type('category', 'tools');
  click('form button');
  await until('the third row', () => rows().length === 3);
  click('tbody tr:nth-child(2) button');
  await until('the approval', () => document.querySelector('.approved'));
  console.log(rows(), document.querySelector('#total')!.textContent, 'message:', document.querySelector('[role=alert]')?.textContent ?? 'none');

  click('#chart');
  await until('the chart', () => document.querySelector('#bars'));
  console.log([...document.querySelectorAll('#bars > div')].map((bar) => `${bar.textContent} ${bar.getAttribute('title')} ${(bar.firstElementChild as unknown as HTMLElement).style.width}`));

  const refused = await fetch(new URL('/api/expenses', server.url), { method: 'POST', body: '{"title":"x","cents":-1,"category":"food"}' });
  console.log(refused.status, await refused.json());
  await window.happyDOM.close();
  await server.stop(true);
}
