// JSX to HTML on the server, with Solid's own functions. The browser's counterpart is
// @solidjs/h/jsx-runtime; "imports" in package.json chooses between them.
import { createComponent, ssrElement } from '@solidjs/web';
import type { JSX as Solid } from '@solidjs/h/jsx-runtime';

export declare namespace JSX {
  type Element = any; // Solid's packages do not agree on one
  interface IntrinsicElements extends Solid.IntrinsicElements {}
  interface ElementChildrenAttribute { children: unknown }
}

type Props = Record<string, unknown>;

/** Functions without parameters are values that may change: read them when they are used. */
function live(props: Props): Props {
  const out: Props = {};
  for (const [name, value] of Object.entries(props)) {
    const dynamic = typeof value === 'function' && value.length === 0 && !/^on[A-Z]/.test(name);
    Object.defineProperty(out, name, { enumerable: true, ...(dynamic ? { get: () => value() } : { value }) });
  }
  return out;
}

export const Fragment = (props: Props) => props.children;
/** An element is a function too, so that a component runs inside the one around it. */
export const jsx = (type: string | ((props: any) => unknown), props: Props): any => () =>
  typeof type === 'string' ? ssrElement(type, live(props), undefined, false) : createComponent(type as any, live(props));
export const jsxs = jsx;
