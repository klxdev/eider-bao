export interface P { x: number }
export const add = (a: number, b: number): number => a + b;
export function never(): string {
  const y = 1;
  return 'no' + y;
}
export function pick(n: number) {
  if (n > 3) {
    return 'big';
  } else {
    return 'small';
  }
}
