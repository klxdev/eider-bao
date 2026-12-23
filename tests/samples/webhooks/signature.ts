import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes } from '@noble/hashes/utils.js';

const encoder = new TextEncoder();

export function sign(secret: Uint8Array, timestamp: number, body: Uint8Array): string {
  return `t=${timestamp},v1=${bytesToHex(hmac(sha256, secret, concatBytes(encoder.encode(`${timestamp}.`), body)))}`;
}

export type Verdict = 'ok' | 'malformed' | 'expired' | 'wrong signature';

export function verify(secret: Uint8Array, header: string | null, body: Uint8Array, now: number): Verdict {
  const parts = header?.match(/^t=(\d+),v1=([0-9a-f]{64})$/);
  if (!parts) return 'malformed';
  const [, timestamp, given] = parts as unknown as [string, string, string];
  if (Math.abs(now - Number(timestamp)) > 300) return 'expired';
  const wanted = hexToBytes(sign(secret, Number(timestamp), body).split('v1=')[1]!);
  const difference = hexToBytes(given).reduce((d, byte, i) => d | (byte ^ wanted[i]!), 0);
  return difference === 0 ? 'ok' : 'wrong signature';
}
