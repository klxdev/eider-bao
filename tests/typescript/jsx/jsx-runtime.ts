export type Node = [string, Record<string, unknown>, string?] | null;
export const Fragment = 'fragment';
export const jsx = (type: any, props: Record<string, unknown>, key?: string): Node =>
  typeof type === 'function' ? type(props) : key === undefined ? [type, props] : [type, props, `${key}`];
export const jsxs = jsx;
