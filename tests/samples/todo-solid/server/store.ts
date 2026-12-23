// The todos, in memory, behind the same interface that the browser uses over HTTP.
import { ApiError, type Api, type Change, type Todo } from '../api.ts';

const titleOf = (value: unknown): string => {
  const title = typeof value === 'string' ? value.trim() : '';
  if (!title) throw new ApiError(422, 'a todo needs a title');
  if (title.length > 200) throw new ApiError(422, 'the title is too long');
  return title;
};

export class Store implements Api {
  #todos = new Map<number, Todo>();
  #lastId = 0;

  #get(id: number): Todo {
    const todo = this.#todos.get(id);
    if (!todo) throw new ApiError(404, `there is no todo ${id}`);
    return todo;
  }
  async list() { return [...this.#todos.values()]; }
  async add(title: unknown) {
    const todo = { id: ++this.#lastId, title: titleOf(title), done: false };
    this.#todos.set(todo.id, todo);
    return todo;
  }
  async change(id: number, change: Change) {
    const todo = this.#get(id);
    if (change.title !== undefined) todo.title = titleOf(change.title);
    if (change.done !== undefined) todo.done = Boolean(change.done);
    return todo;
  }
  async remove(id: number) { this.#todos.delete(this.#get(id).id); }
}
