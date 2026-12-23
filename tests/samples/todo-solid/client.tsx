// What the browser runs: the page the server made, now alive.
import { render } from '@solidjs/web';
import { connect } from './api.ts';
import { Todos } from './todos.tsx';

const root = document.getElementById('app')!;
const { todos, filter } = JSON.parse(document.getElementById('data')!.textContent!);
root.textContent = '';
render(() => <Todos todos={todos} filter={filter} api={connect('')} />, root);
