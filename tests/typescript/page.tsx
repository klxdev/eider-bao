/** @jsxImportSource ./jsx */
import type { Node } from './jsx/jsx-runtime.ts';
const show = (n: Node) => console.log(JSON.stringify(n));
const List = <T,>({ items, children }: { items: T[]; children: (x: T) => Node }) => <ul>{items.map(children)}</ul>;
const props = { id: 'p', class: 'q' }, Ns = { Deep: { Item: 'ns-item' } }, on = 1 < 2;
show(<div />);
show(<a href="x&amp;y" title='"q" &copy; &#65;&#x42; \n' data-n={1} disabled {...props} class="last">text</a>);
show(<p>
  one   two
  three {'{'}four{/* comment */}{' '}
  <b>five</b> six &nbsp;&lt;&unknown;

  {on && <i>seven</i>}{...[1, 2]}
</p>);
show(<><Ns.Deep.Item key="k" a=<b/> /><my-element x:y="1">{}</my-element></>);
show(<List<number> items={[1, 2]}>{(x) => <li key={x}>{x as number}</li>}</List>);
show(<div key={`k${1}`} {...props}>{`t${<span>in a template</span> && 'x'}`} // not a comment 'nor a string</div>);
const later = <T extends Node>(n: T): T => n;
show(later(<br />));
try {
  show(<div
    title="lines"
    key="z"
  >
    text {(() => { throw new Error('here'); })()}
  </div>);
} catch (e) { console.log((e as Error).stack!.split('\n').find((l) => l.includes('page.tsx'))!.replace(/^.*\/(page\.tsx:\d+):\d+\)?$/, '$1')); }
