// A small rule language: lexer, parser and compiler to closures. No packages.
import { compile, type Facts } from './compile.ts';
import { RuleError } from './lexer.ts';

const facts = {
  order: { total: 180, items: 3, country: 'DE' },
  customer: { tier: 'gold', email: 'Ada@Example.org', orders: 12 },
} satisfies Facts;

const rules = [
  'order.total > 100 && customer.tier == "gold"',
  '1 + 2 * 3 - 4 / 2',
  '(1 + 2) * -3',
  'min(order.total * 0.1, 15)',
  'startsWith(lower(customer.email), "ada@") && !(order.country == "US")',
  'order.weight > 2',
  'order.total >',
  'order.total # 2',
  'price(3)',
];

for (const rule of rules) {
  try {
    console.log(`${rule}  =>  ${compile(rule)(facts)}`);
  } catch (error) {
    if (!(error instanceof RuleError)) throw error;
    console.log(`error: ${error.pretty()}`);
  }
}

const discount = compile('order.total > 50 && customer.orders >= 10 || customer.tier == "gold"');
let matched = 0;
for (let i = 0; i < 1_000_000; i++) {
  if (discount({ order: { total: i % 100 }, customer: { orders: i % 20, tier: i % 7 ? 'basic' : 'gold' } })) matched++;
}
console.log(`${matched} of 1000000 orders get the discount`);
