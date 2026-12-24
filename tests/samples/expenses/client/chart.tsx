import { categories, money, type Expense } from '../schema';

export default function Chart({ expenses }: { expenses: Expense[] }) {
  const sums = categories.map((category) => ({ category, cents: expenses.filter((e) => e.category === category).reduce((sum, e) => sum + e.cents, 0) }));
  const most = Math.max(1, ...sums.map((s) => s.cents));
  return (
    <section id="bars">
      {sums.map(({ category, cents }) => (
        <div key={category} title={money(cents)}>{category}<div className="bar" style={{ width: `${Math.round((cents / most) * 100)}%` }} /></div>
      ))}
    </section>
  );
}
