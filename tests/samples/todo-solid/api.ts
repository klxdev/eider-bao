// The todo API: what both sides say to each other, and the client's half.
export interface Todo { id: number; title: string; done: boolean }
export type Change = Partial<Pick<Todo, 'title' | 'done'>>;

export interface Api {
  list(): Promise<Todo[]>;
  add(title: string): Promise<Todo>;
  change(id: number, change: Change): Promise<Todo>;
  remove(id: number): Promise<void>;
}

export class ApiError extends Error {
  override name = 'ApiError';
  constructor(readonly status: number, message: string) { super(message); }
}

/** The API over HTTP, for the browser and for programs. */
export function connect(base: string): Api {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${base}/api/todos${path}`, {
      method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 204) return undefined as T;
    const answer = await response.json();
    if (!response.ok) throw new ApiError(response.status, answer.error);
    return answer;
  }
  return {
    list: () => call('GET', ''),
    add: (title) => call('POST', '', { title }),
    change: (id, change) => call('PATCH', `/${id}`, change),
    remove: (id) => call('DELETE', `/${id}`),
  };
}
