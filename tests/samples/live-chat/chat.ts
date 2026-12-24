import type { ServerWebSocket } from 'bao';

export type FromClient = { type: 'say'; text: string } | { type: 'join'; room: string } | { type: 'typing' };
export type ToClient =
  | { type: 'welcome'; room: string; history: Message[]; people: string[] }
  | { type: 'message'; message: Message }
  | { type: 'joined'; name: string }
  | { type: 'left'; name: string }
  | { type: 'typing'; name: string }
  | { type: 'error'; text: string };
export interface Message { id: number; name: string; text: string }
interface Room { history: Message[]; people: Set<string> }
interface Person { name: string; room: string; sent: number[] }

const KEEP = 50, BURST = 5, PER_MS = 1000;

/** Chat rooms over WebSockets. Everybody in a room is subscribed to a topic with its name. */
export function chatServer(options: { port: number; page?: () => Response }) {
  const rooms = new Map<string, Room>();
  let lastId = 0;
  const roomOf = (name: string): Room => {
    let room = rooms.get(name);
    if (!room) rooms.set(name, room = { history: [], people: new Set() });
    return room;
  };
  const pack = (message: ToClient) => JSON.stringify(message);
  const enter = (ws: ServerWebSocket<Person>, name: string) => {
    const room = roomOf(name);
    ws.data.room = name;
    ws.publish(name, pack({ type: 'joined', name: ws.data.name }));
    ws.subscribe(name);
    room.people.add(ws.data.name);
    ws.send(pack({ type: 'welcome', room: name, history: room.history, people: [...room.people] }));
  };
  const leave = (ws: ServerWebSocket<Person>) => {
    const { room, name } = ws.data;
    ws.unsubscribe(room);
    roomOf(room).people.delete(name);
    server.publish(room, pack({ type: 'left', name }));
  };

  const server = Bao.serve<Person>({
    port: options.port,
    fetch(request, server) {
      const url = new URL(request.url);
      if (url.pathname === '/chat') {
        const name = url.searchParams.get('name')?.trim();
        if (!name) return new Response('a name is needed', { status: 400 });
        if ([...rooms.values()].some((room) => room.people.has(name))) return new Response('that name is taken', { status: 409 });
        return server.upgrade(request, { data: { name, room: url.searchParams.get('room') ?? 'lobby', sent: [] } }) ? undefined : new Response('this is for WebSockets', { status: 426 });
      }
      if (url.pathname === '/rooms') return Response.json(Object.fromEntries([...rooms].map(([name, room]) => [name, room.people.size])));
      return url.pathname === '/' && options.page ? options.page() : new Response('not found', { status: 404 });
    },
    websocket: {
      open(ws) { enter(ws, ws.data.room); },
      message(ws, data) {
        let message: FromClient;
        try { message = JSON.parse(String(data)); } catch { return ws.close(1007, 'not JSON'); }
        switch (message.type) {
          case 'typing': return void ws.publish(ws.data.room, pack({ type: 'typing', name: ws.data.name }));
          case 'join': leave(ws); return enter(ws, message.room);
          case 'say': {
            const now = performance.now(), { sent, room, name } = ws.data;
            while (sent.length && now - sent[0]! > PER_MS) sent.shift();
            if (sent.length >= BURST) return void ws.send(pack({ type: 'error', text: 'not so fast' }));
            sent.push(now);
            const said = { id: ++lastId, name, text: message.text.slice(0, 500) }, { history } = roomOf(room);
            history.push(said);
            if (history.length > KEEP) history.shift();
            server.publish(room, pack({ type: 'message', message: said }));
            return;
          }
          default: message satisfies never;
        }
      },
      close(ws) { leave(ws); },
    },
  });
  return server;
}
