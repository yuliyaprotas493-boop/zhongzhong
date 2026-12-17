import { toRaw } from 'vue';
import type { GameState } from '../types';
import { safeClone } from './safeClone';

/** Per synchronous feed rebuild. Legacy replay still mutates its own state;
 * clone non-transcript fields for each isolated composition parse, but copy the
 * immutable transcript only once. Freeze recursively to catch future parser
 * writes rather than silently contaminating other replay contexts. */
export function createReplaySnapshotFactory(source: GameState): () => GameState {
  let transcript: GameState['messages'] | undefined;
  return () => {
    if (!transcript) {
      transcript = safeClone(source.messages);
      const pending: object[] = [transcript];
      const seen = new WeakSet<object>();
      while (pending.length) {
        const value = pending.pop()!;
        if (seen.has(value)) continue;
        seen.add(value);
        for (const child of Object.values(value)) {
          if (child && typeof child === 'object') pending.push(child);
        }
        Object.freeze(value);
      }
    }
    // Spread preserves Vue ref unwrapping, but wraps every child in a proxy.
    // Peel only those roots on this private copy so plain saves stay eligible
    // for native cloning. Nested proxies and special values still go via safeClone.
    const fields = { ...source, messages: [] } as GameState;
    for (const [key, value] of Object.entries(fields)) {
      if (value && typeof value === 'object' && !Object.hasOwn(value, '__v_raw')) {
        Reflect.set(fields, key, toRaw(value));
      }
    }
    const snapshot = safeClone(fields);
    snapshot.messages = transcript;
    return snapshot;
  };
}
