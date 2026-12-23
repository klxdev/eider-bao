// JSX in the browser: calls of Solid's `h`. Its own @solidjs/h/jsx-runtime (2.0.3) hands an
// element's children over as one list, and what may change in a list of several then never does.
import h from '@solidjs/h';
import type { jsx as Server } from './jsx-server.ts';

export const Fragment = (props: { children?: unknown }) => props.children;
export const jsx: typeof Server = (type, props) => {
  if (typeof type !== 'string') return h(type as any, props);
  const { children, ...rest } = props;
  return h(type, rest, ...(Array.isArray(children) ? children : [children]));
};
export const jsxs = jsx;
