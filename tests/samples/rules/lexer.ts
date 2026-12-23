export type Token =
  | { kind: 'number'; value: number; at: number }
  | { kind: 'string'; value: string; at: number }
  | { kind: 'name'; value: string; at: number }
  | { kind: 'op'; value: Op; at: number }
  | { kind: 'end'; at: number };

const OPS = ['&&', '||', '==', '!=', '<=', '>=', '<', '>', '+', '-', '*', '/', '(', ')', '!', ',', '.'] as const;
export type Op = (typeof OPS)[number];

export class RuleError extends Error {
  override name = 'RuleError';
  constructor(message: string, public readonly source: string, public readonly at: number) {
    super(message);
  }
  pretty(): string {
    return `${this.message}\n  ${this.source}\n  ${' '.repeat(this.at)}^`;
  }
}

export function* lex(source: string): Generator<Token, void, undefined> {
  const word = /[A-Za-z_]\w*/y, number = /\d+(?:\.\d+)?/y, text = /"([^"]*)"/y;
  const match = (re: RegExp, at: number): RegExpExecArray | null => ((re.lastIndex = at), re.exec(source));
  let at = 0;
  while (at < source.length) {
    if (/\s/.test(source[at]!)) { at++; continue; }
    let m: RegExpExecArray | null;
    if ((m = match(number, at))) yield { kind: 'number', value: Number(m[0]), at };
    else if ((m = match(text, at))) yield { kind: 'string', value: m[1]!, at };
    else if ((m = match(word, at))) yield { kind: 'name', value: m[0], at };
    else {
      const op = OPS.find((o) => source.startsWith(o, at));
      if (op === undefined) throw new RuleError(`unexpected ${JSON.stringify(source[at])}`, source, at);
      yield { kind: 'op', value: op, at };
      at += op.length;
      continue;
    }
    at += m[0].length;
  }
  yield { kind: 'end', at };
}
