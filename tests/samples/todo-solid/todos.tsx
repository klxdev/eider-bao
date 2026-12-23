// The user interface, in Solid 2. The server renders it to HTML and the browser runs it.
//
// JSX runs through Solid's own runtime here, with no compiler plugin, so what may change is
// written as a function: `{() => todo.title}`. `live` says the same of a component's property,
// whose type is that of the value.
import { createMemo, createSignal, createStore, For, Show } from 'solid-js';
import type { Api, Change, Todo } from './api.ts';

export type Filter = 'all' | 'open' | 'done';
const filters: Filter[] = ['all', 'open', 'done'];
const live = <T,>(read: () => T): T => read as unknown as T;
const matches = (todo: Todo, filter: Filter) => filter === 'all' || todo.done === (filter === 'done');

function Item(props: { todo: Todo; onChange: (change: Change) => void; onRemove: (event: Event) => void }) {
  return (
    <li class={() => (props.todo.done ? 'done' : 'open')}>
      <input type="checkbox" aria-label="Done" checked={() => props.todo.done} onChange={(_event: Event) => props.onChange({ done: !props.todo.done })} />
      <span>{() => props.todo.title}</span>
      <button type="button" class="remove" onClick={(event: Event) => props.onRemove(event)}>Remove</button>
    </li>
  );
}

export function Todos(props: { todos: Todo[]; filter: Filter; api: Api }) {
  const [todos, setTodos] = createStore<Todo[]>(props.todos);
  const [filter, setFilter] = createSignal<Filter>(props.filter);
  const [problem, setProblem] = createSignal('');
  const shown = createMemo(() => todos.filter((todo) => matches(todo, filter())));
  const left = createMemo(() => todos.filter((todo) => !todo.done).length);

  // The page changes when the server has agreed.
  async function attempt(work: () => Promise<void>) {
    try {
      await work();
      setProblem('');
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  }
  const add = (event: SubmitEvent) => {
    event.preventDefault();
    const input = (event.currentTarget as HTMLFormElement).elements.namedItem('title') as HTMLInputElement;
    return attempt(async () => {
      const todo = await props.api.add(input.value);
      setTodos((list) => { list.push(todo); });
      input.value = '';
    });
  };
  const change = (id: number, what: Change) => attempt(async () => {
    const todo = await props.api.change(id, what);
    setTodos((list) => { Object.assign(list.find((t) => t.id === id)!, todo); });
  });
  const remove = (id: number) => attempt(async () => {
    await props.api.remove(id);
    setTodos((list) => { list.splice(list.findIndex((t) => t.id === id), 1); });
  });

  return (
    <main>
      <h1>Todos</h1>
      <form onSubmit={add}>
        <input name="title" placeholder="What needs doing?" aria-label="New todo" />
        <button>Add</button>
      </form>
      <Show when={live(() => problem() !== '')}><p role="alert">{problem}</p></Show>
      <ul>
        <For each={live(shown)}>
          {(todo: Todo) => <Item todo={todo} onChange={(what) => change(todo.id, what)} onRemove={(_event) => remove(todo.id)} />}
        </For>
      </ul>
      <footer>
        <span class="left">{() => `${left()} left`}</span>
        <nav>
          {filters.map((name) => (
            <a href={`?show=${name}`} aria-current={() => (filter() === name ? 'page' : undefined)}
              onClick={(event: Event) => { event.preventDefault(); setFilter(name); }}>{name}</a>
          ))}
        </nav>
      </footer>
    </main>
  );
}
