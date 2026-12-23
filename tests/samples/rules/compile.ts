import { lex, RuleError, type Op, type Token } from './lexer.ts';

export type Value = number | string | boolean;
export type Facts = { readonly [name: string]: Value | Facts };
type Run = (facts: Facts) => Value;

const POWER = {
  '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6,
} as const satisfies Partial<Record<Op, number>>;
type Binary = keyof typeof POWER;
const isBinary = (op: Op): op is Binary => op in POWER;

const FUNCTIONS: Record<string, (...args: Value[]) => Value> = {
  min: (...a) => Math.min(...(a as number[])),
  max: (...a) => Math.max(...(a as number[])),
  lower: (s) => String(s).toLowerCase(),
  startsWith: (s, prefix) => String(s).startsWith(String(prefix)),
};

function apply(op: Binary, left: Run, right: Run): Run {
  switch (op) {
    case '||': return (f) => left(f) || right(f);
    case '&&': return (f) => left(f) && right(f);
    case '==': return (f) => left(f) === right(f);
    case '!=': return (f) => left(f) !== right(f);
    case '<': return (f) => left(f) < right(f);
    case '<=': return (f) => left(f) <= right(f);
    case '>': return (f) => left(f) > right(f);
    case '>=': return (f) => left(f) >= right(f);
    case '+': return (f) => <number>left(f) + <number>right(f);
    case '-': return (f) => (left(f) as number) - (right(f) as number);
    case '*': return (f) => (left(f) as number) * (right(f) as number);
    case '/': return (f) => (left(f) as number) / (right(f) as number);
    default: {
      const never: never = op;
      throw new Error(`unhandled ${never}`);
    }
  }
}

/** Compiles a rule such as `order.total > 100 && customer.tier == "gold"` to a function. */
export function compile(source: string): Run {
  const tokens: Token[] = [...lex(source)];
  let next = 0;
  const peek = (): Token => tokens[next]!;
  const fail = (what: string, t: Token = peek()): never => {
    throw new RuleError(what, source, t.at);
  };
  const isOp = (value: Op): boolean => {
    const t = peek();
    return t.kind === 'op' && t.value === value;
  };
  const take = (value: Op): boolean => isOp(value) && !!++next;
  const expect = (value: Op): void => { if (!take(value)) fail(`expected ${value}`); };

  function primary(): Run {
    const t = tokens[next++]!;
    if (t.kind === 'number' || t.kind === 'string') return () => t.value;
    if (t.kind === 'name') return name(t);
    if (t.kind === 'op') {
      if (t.value === '(') { const inner = expression(0); expect(')'); return inner; }
      if (t.value === '!') { const inner = primary(); return (f) => !inner(f); }
      if (t.value === '-') { const inner = primary(); return (f) => -inner(f); }
    }
    return fail(t.kind === 'end' ? 'the rule ends too early' : 'expected a value', t);
  }

  function name(t: Extract<Token, { kind: 'name' }>): Run {
    if (t.value === 'true' || t.value === 'false') return () => t.value === 'true';
    if (take('(')) {
      const fn = Object.hasOwn(FUNCTIONS, t.value) ? FUNCTIONS[t.value]! : fail(`no function ${t.value}`, t);
      const args: Run[] = [];
      if (!take(')')) {
        do args.push(expression(0)); while (take(','));
        expect(')');
      }
      return (f) => fn(...args.map((a) => a(f)));
    }
    const path = [t.value];
    while (take('.')) {
      const part = tokens[next++]!;
      path.push(part.kind === 'name' ? part.value : fail('expected a name', part));
    }
    return (facts) => {
      let at: Value | Facts | undefined = facts;
      for (const part of path) at = typeof at === 'object' ? at[part] : undefined;
      if (at === undefined || typeof at === 'object') throw new RuleError(`no value for ${path.join('.')}`, source, t.at);
      return at;
    };
  }

  function expression(floor: number): Run {
    let left = primary();
    for (let t = peek(); t.kind === 'op' && isBinary(t.value) && POWER[t.value] > floor; t = peek()) {
      next++;
      left = apply(t.value, left, expression(POWER[t.value]));
    }
    return left;
  }

  const run = expression(0);
  if (peek().kind !== 'end') fail('expected an operator');
  return run;
}
