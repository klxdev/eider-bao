import { lazy, Suspense, useEffect, useMemo, useReducer, useState, type FormEvent } from 'react';
import { categories, money, NewExpense, type Expense } from '../schema';

declare const BUILD: string;
// Loaded when it is first shown.
const Chart = lazy(() => import('./chart'));

type Action = { type: 'all'; expenses: Expense[] } | { type: 'one'; expense: Expense };
function reducer(state: Expense[], action: Action): Expense[] {
  if (action.type === 'all') return action.expenses;
  const at = state.findIndex((e) => e.id === action.expense.id);
  return at < 0 ? [...state, action.expense] : state.with(at, action.expense);
}

async function ask<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const answer = await response.json();
  if (!response.ok) throw new Error(answer.error);
  return answer;
}

export function App() {
  const [expenses, change] = useReducer(reducer, []);
  const [error, setError] = useState('');
  const [chart, showChart] = useState(false);
  const total = useMemo(() => expenses.reduce((sum, e) => sum + e.cents, 0), [expenses]);

  useEffect(() => { ask<Expense[]>('/api/expenses').then((all) => change({ type: 'all', expenses: all }), (e) => setError(e.message)); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, data = new FormData(form);
    const checked = NewExpense.safeParse({ title: data.get('title'), cents: Math.round(Number(data.get('amount')) * 100), category: data.get('category') });
    if (!checked.success) return setError(checked.error.issues[0]!.message);
    try {
      change({ type: 'one', expense: await ask<Expense>('/api/expenses', checked.data) });
      setError('');
      form.reset();
    } catch (e) { setError((e as Error).message); }
  }
  const approve = (id: number) => ask<Expense>(`/api/expenses/${id}/approve`, {}).then((expense) => change({ type: 'one', expense }), (e) => setError(e.message));

  return (
    <main data-build={BUILD}>
      <h1>Expenses</h1>
      <form onSubmit={submit}>
        <input name="title" placeholder="What for" />
        <input name="amount" type="number" step="any" placeholder="0.00" />
        <select name="category">{categories.map((c) => <option key={c}>{c}</option>)}</select>
        <button>Add</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      <table>
        <thead><tr><th>What</th><th>Category</th><th className="sum">Amount</th><th /></tr></thead>
        <tbody>
          {expenses.map((e) => (
            <tr key={e.id}>
              <td>{e.title}</td><td>{e.category}</td><td className="sum">{money(e.cents)}</td>
              <td>{e.approved ? <span className="approved">approved</span> : <button type="button" onClick={() => approve(e.id)}>Approve</button>}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><th>Total</th><th /><th className="sum" id="total">{money(total)}</th><th /></tr></tfoot>
      </table>
      <p><button type="button" id="chart" onClick={() => showChart(!chart)}>{chart ? 'Hide' : 'Show'} the chart</button></p>
      {chart && <Suspense fallback={<p>Loading</p>}><Chart expenses={expenses} /></Suspense>}
    </main>
  );
}
