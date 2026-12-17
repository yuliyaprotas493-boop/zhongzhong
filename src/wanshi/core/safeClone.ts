import { toRaw } from 'vue';

// Intrinsic methods check internal slots, unlike instanceof or Symbol.toStringTag.
function hasBrand(value: object, check: (this: any, ...args: any[]) => unknown): boolean {
  try { check.call(value); return true; } catch { return false; }
}

const nativeChecks = [
  Date.prototype.getTime,
  Object.getOwnPropertyDescriptor(RegExp.prototype, 'source')!.get!,
  Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength')!.get!,
  ...(typeof SharedArrayBuffer === 'undefined' ? [] : [Object.getOwnPropertyDescriptor(SharedArrayBuffer.prototype, 'byteLength')!.get!]),
  Boolean.prototype.valueOf, Number.prototype.valueOf, String.prototype.valueOf,
  BigInt.prototype.valueOf, Symbol.prototype.valueOf,
  WeakMap.prototype.has, WeakSet.prototype.has,
  ...(typeof WeakRef === 'undefined' ? [] : [WeakRef.prototype.deref]),
];
// This private token can never have been registered by the caller.
const registryProbe = {};
const isFinalizationRegistry = (value: object): boolean => {
  if (typeof FinalizationRegistry === 'undefined') return false;
  try { FinalizationRegistry.prototype.unregister.call(value, registryProbe); return true; } catch { return false; }
};

// Saved games overwhelmingly consist of records, arrays and primitive data.
// Prove this shape without reading any getter first: trying native clone and
// retrying blindly could call a getter twice on a later nested Vue proxy.
// Weird brands still go to structuredClone itself, never a JSON round trip.
function plainData(source: object): boolean {
  const seen = new WeakSet<object>();
  const stack = [source];
  while (stack.length) {
    const item = stack.pop()!;
    if (seen.has(item)) continue;
    seen.add(item);
    const proto = Object.getPrototypeOf(item);
    if (proto !== Object.prototype && proto !== null && proto !== Array.prototype) return false;
    if (Object.hasOwn(item, '__v_raw') || toRaw(item) !== item) return false;
    for (const key of Object.keys(item)) {
      const field = Object.getOwnPropertyDescriptor(item, key);
      if (!field || !Object.hasOwn(field, 'value')) return false;
      const child = field.value;
      if (child !== null && typeof child === 'object') stack.push(child);
    }
  }
  return true;
}

/** Unwrap Vue proxies recursively before handing state to the native clone algorithm. */
export function safeClone<T>(value: T): T {
  if (value === null || typeof value !== 'object') return structuredClone(value);
  const root = toRaw(value);
  if (plainData(root)) {
    try { return structuredClone(root); }
    catch (error) {
      // A native container with its prototype replaced can conceal a proxy.
      if (!(error instanceof DOMException && error.name === 'DataCloneError')) throw error;
    }
  }
  const seen = new WeakMap<object, unknown>();
  function unwrap(input: unknown, initial?: object): unknown {
    if (input === null || typeof input !== 'object') return input;
    const raw = initial ?? toRaw(input);
    if (seen.has(raw)) return seen.get(raw);
    if (Array.isArray(raw)) {
      const result: unknown[] = new Array(raw.length);
      seen.set(raw, result);
      for (const key of Object.keys(raw)) Object.defineProperty(result, key, { value: unwrap((raw as unknown as Record<string, unknown>)[key]), enumerable: true, writable: true, configurable: true });
      return result;
    }
    if (hasBrand(raw, Map.prototype.has)) {
      const result = new Map();
      seen.set(raw, result);
      for (const [key, entry] of Map.prototype.entries.call(raw)) result.set(unwrap(key), unwrap(entry));
      return result;
    }
    if (hasBrand(raw, Set.prototype.has)) {
      const result = new Set();
      seen.set(raw, result);
      for (const entry of Set.prototype.values.call(raw)) result.add(unwrap(entry));
      return result;
    }
    // These types have no side-effect-free intrinsic slot check in JavaScript.
    // Leave same-realm instances (including subclasses) to structuredClone.
    if (Promise.prototype.isPrototypeOf(raw) || Error.prototype.isPrototypeOf(raw) || isFinalizationRegistry(raw)) return raw;
    // Preserve native clone semantics and native errors for branded values.
    if (ArrayBuffer.isView(raw) || nativeChecks.some(check => hasBrand(raw, check))) return raw;
    const result: Record<string, unknown> = {};
    seen.set(raw, result);
    for (const key of Object.keys(raw)) Object.defineProperty(result, key, { value: unwrap((raw as Record<string, unknown>)[key]), enumerable: true, writable: true, configurable: true });
    return result;
  }
  return structuredClone(unwrap(value, root)) as T;
}
