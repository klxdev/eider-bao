// Chat rooms over WebSockets, without any package.
//   bao main.ts            holds a conversation between a few clients
//   bao main.ts --serve    serves on port 3000: open it in two windows
import { readFileSync } from 'node:fs';
import { chatServer, type FromClient, type ToClient } from './chat.ts';

/** A client that lets us wait for what it is told. */
class Client implements AsyncDisposable {
  readonly heard: ToClient[] = [];
  #waiting: { wants: (message: ToClient) => boolean; resolve: (message: ToClient) => void }[] = [];
  private constructor(readonly name: string, private readonly socket: WebSocket) {
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data) as ToClient;
      this.heard.push(message);
      this.#waiting = this.#waiting.filter(({ wants, resolve }) => !wants(message) || (resolve(message), false));
    });
  }
  static async connect(base: string, name: string): Promise<Client> {
    const client = new Client(name, new WebSocket(`${base.replace('http', 'ws')}chat?name=${encodeURIComponent(name)}`));
    await client.next('welcome');
    return client;
  }
  next<T extends ToClient['type']>(type: T, wants: (message: Extract<ToClient, { type: T }>) => boolean = () => true): Promise<Extract<ToClient, { type: T }>> {
    return new Promise((resolve) => {
      this.#waiting.push({ wants: (m) => m.type === type && wants(m as Extract<ToClient, { type: T }>), resolve: resolve as (message: ToClient) => void });
    });
  }
  send(message: FromClient): void { this.socket.send(JSON.stringify(message)); }
  sendText(text: string): void { this.socket.send(text); }
  closed(): Promise<CloseEvent> { return new Promise((resolve) => this.socket.addEventListener('close', resolve, { once: true })); }
  async [Symbol.asyncDispose](): Promise<void> {
    if (this.socket.readyState === WebSocket.CLOSED) return;
    const over = this.closed();
    this.socket.close(1000);
    await over;
  }
}

if (process.argv.includes('--serve')) {
  const server = chatServer({ port: 3000, page: () => new Response(readFileSync(new URL('./page.html', import.meta.url)), { headers: { 'content-type': 'text/html; charset=utf-8' } }) });
  console.log(server.url.href);
} else {
  const server = chatServer({ port: 0 }), base = server.url.href;
  {
    await using ann = await Client.connect(base, 'Ann');
    const joined = ann.next('joined');
    await using bob = await Client.connect(base, 'Bob');
    console.log('Ann sees', (await joined).name, 'join');
    const typing = ann.next('typing');
    bob.send({ type: 'typing' });
    console.log('Ann sees that', (await typing).name, 'is typing');

    const heard = Promise.all([ann, bob].map((client) => client.next('message')));
    bob.send({ type: 'say', text: 'Grüße! 👋' });
    console.log('both hear', (await heard).map(({ message }) => `${message.name}: ${message.text}`));

    console.log('a second Bob:', await fetch(`${base}chat?name=Bob`).then(async (r) => `${r.status} ${await r.text()}`));
    const refused = bob.next('error');
    for (let i = 1; i <= 6; i++) bob.send({ type: 'say', text: `spam ${i}` });
    console.log('Bob hears', (await refused).text);

    const left = ann.next('left'), moved = bob.next('welcome');
    bob.send({ type: 'join', room: 'garden' });
    console.log('Ann sees', (await left).name, 'leave; the garden has', (await moved).people);
    console.log('rooms', await (await fetch(`${base}rooms`)).json());

    // Many at once: each hears all the others.
    const crowd = await Promise.all(Array.from({ length: 40 }, (_, i) => Client.connect(base, `guest ${i}`)));
    const all = crowd.map((client) => { let count = 0; return client.next('message', ({ message }) => message.text.startsWith('hi') && ++count === crowd.length); });
    for (const client of crowd) client.send({ type: 'say', text: `hi from ${client.name}` });
    await Promise.all(all);
    const orders = new Set(crowd.map((client) => client.heard.flatMap((m) => (m.type === 'message' && m.message.text.startsWith('hi') ? [m.message.id] : [])).join()));
    console.log(crowd.length * crowd.length, 'messages delivered, in', orders.size, 'order');
    const cut = crowd[0]!.closed();
    crowd[0]!.sendText('{ not JSON');
    const { code, reason } = await cut;
    console.log('nonsense closes the connection:', code, reason);
    await Promise.all(crowd.map((client) => client[Symbol.asyncDispose]()));
  }
  await server.stop();
  console.log('stopped');
}
