// Receives signed webhooks, as from a payment provider: raw request bodies, HMAC-SHA256
// signatures, and each event handled once.
import { nanoid } from 'nanoid';
import { sign, verify } from './signature.ts';

type PaymentEvent =
  | { id: string; type: 'payment.succeeded'; amount: bigint; currency: 'EUR' | 'USD' }
  | { id: string; type: 'payment.failed'; reason: string };

const secret = crypto.getRandomValues(new Uint8Array(32));
const now = () => Math.floor(Date.now() / 1000);
const handled = new Set<string>();
let balance = 0n;

function handle(event: PaymentEvent): string {
  if (handled.has(event.id)) return 'already handled';
  handled.add(event.id);
  switch (event.type) {
    case 'payment.succeeded':
      balance += event.amount;
      return `added ${event.amount} ${event.currency}`;
    case 'payment.failed':
      return `failed: ${event.reason}`;
  }
}

const server = Bao.serve({
  port: 0,
  async fetch(req: Request) {
    if (req.method !== 'POST') return new Response('POST only', { status: 405, headers: { allow: 'POST' } });
    const body = new Uint8Array(await req.arrayBuffer());
    const verdict = verify(secret, req.headers.get('x-signature'), body, now());
    if (verdict !== 'ok') return Response.json({ error: verdict }, { status: 401 });
    const event = JSON.parse(new TextDecoder().decode(body), (key, value) => (key === 'amount' ? BigInt(value) : value));
    return Response.json({ result: handle(event as PaymentEvent) });
  },
});

async function send(label: string, body: string, change: { signature?: string; timestamp?: number; body?: string } = {}) {
  const signature = change.signature ?? sign(secret, change.timestamp ?? now(), new TextEncoder().encode(body));
  const response = await fetch(`http://127.0.0.1:${server.port}/hooks`, {
    method: 'POST', body: change.body ?? body, headers: { 'X-Signature': signature, 'content-type': 'application/json' },
  });
  console.log(`${label}: ${response.status} ${JSON.stringify(await response.json())}`);
}

const id = `evt_${nanoid()}`;
const paid = JSON.stringify({ id, type: 'payment.succeeded', amount: '9007199254740993', currency: 'EUR' });
await send('valid', paid);
await send('sent twice', paid);
await send('UTF-8 body', JSON.stringify({ id: `evt_${nanoid()}`, type: 'payment.failed', reason: 'Karte abgelehnt – ungültig 💳' }));
await send('changed body', paid, { body: paid.replace('9007', '9999') });
await send('old', paid, { timestamp: now() - 3600 });
await send('no signature', paid, { signature: 'none' });
const wrongMethod = await fetch(`http://127.0.0.1:${server.port}/hooks`);
console.log(`GET: ${wrongMethod.status}, allow ${wrongMethod.headers.get('allow')}`);
console.log(`balance ${balance}, ids of ${id.length} characters`);
await server.stop();
