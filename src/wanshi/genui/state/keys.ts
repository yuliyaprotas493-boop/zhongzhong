import type { Scope } from './index';
import { validKey } from './index';

export const ROOT_ADDR = 'n';
export const MAX_ROOM_ADDR = 600;
export { MAX_KEYS_PER_ROOM, MAX_KEYS_PER_FENCE, MAX_INITIAL_BYTES } from './limits';
export const MAX_PERSIST_BYTES = 32 * 1024;
export const MAX_RECEIPT_BYTES = 4 * 1024;

export type AddressSegment = { id: string } | { index: number };

export function childAddr(parent: string, node: { id?: unknown }, index: number): string {
 const seg = typeof node.id === 'string' && node.id.length > 0 ? `i:${node.id}` : `#${index}`;
 return `${parent}/${seg}`;
}

export function decodeAddr(addr: string): AddressSegment[] {
 if (typeof addr !== 'string' || addr.length > MAX_ROOM_ADDR) throw new Error('Invalid address');
 const parts = addr.split('/');
 if (parts.shift() !== ROOT_ADDR) throw new Error('Invalid address');
 return parts.map(part => {
  if (part.startsWith('i:') && validKey(part.slice(2))) return { id: part.slice(2) };
  if (/^#(0|[1-9][0-9]*)$/.test(part)) {
   const index = Number(part.slice(1));
   if (Number.isSafeInteger(index)) return { index };
  }
  throw new Error('Invalid address');
 });
}

export function fieldKey(scope: Scope, addr: string, key: string): string {
 return JSON.stringify([scope.saveId, scope.messageId, scope.fenceIndex, addr, key]);
}
