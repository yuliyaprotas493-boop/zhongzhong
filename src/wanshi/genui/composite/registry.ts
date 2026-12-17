// C15 · L2 复合组件注册与实例化：只产出 L1 规格，不碰渲染器。
import type { CompositionSpec } from '../schema';
import { indexComposition } from '../state/scope';
import type { CompositeDefinition, CompositeResult, RegistryResult } from './types';
import { resolveParams, substitute, validateDefinition, validateL1Tree } from './validate';

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) out[key] = canonical(record[key]);
    return out;
  }
  return value;
}

/** 确定性序列化：对象键排序，数组顺序保留。 */
export function serializeComposite(definition: CompositeDefinition): string {
  return JSON.stringify(canonical(definition));
}

export function parseComposite(text: string): RegistryResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, errors: ['composite is not valid JSON'] };
  }
  const errors = validateDefinition(value);
  return errors.length > 0 ? { ok: false, errors } : { ok: true, definition: value as CompositeDefinition };
}

export interface CompositeRegistry {
  register(definition: unknown): RegistryResult;
  get(name: string): CompositeDefinition | undefined;
  names(): string[];
  instantiate(name: string, params?: unknown): CompositeResult;
  serialize(name: string): { ok: true; text: string } | { ok: false; errors: string[] };
}

export function createCompositeRegistry(initial: readonly unknown[] = []): CompositeRegistry {
  const definitions = new Map<string, CompositeDefinition>();
  const registry: CompositeRegistry = {
    register(definition) {
      const errors = validateDefinition(definition);
      if (errors.length > 0) return { ok: false, errors };
      const candidate = definition as CompositeDefinition;
      if (definitions.has(candidate.name)) return { ok: false, errors: [`duplicate composite '${candidate.name}'`] };
      definitions.set(candidate.name, candidate);
      return { ok: true, definition: candidate };
    },
    get: name => definitions.get(name),
    names: () => [...definitions.keys()],
    instantiate(name, params) {
      const definition = definitions.get(name);
      if (!definition) return { ok: false, errors: [`unknown composite '${name}'`], path: [] };
      const resolution = resolveParams(definition, params);
      if (!resolution.ok) return { ok: false, errors: resolution.errors, path: [] };
      try {
        const root = substitute(definition.template, resolution.values);
        const errors = validateL1Tree(root);
        if (errors.length > 0) return { ok: false, errors, path: [] };
        const spec: CompositionSpec = { schema: 'wanshi-composition', version: 1, root };
        indexComposition(spec);
        return { ok: true, spec, composite: definition.name, version: definition.version, path: [] };
      } catch (error) {
        return { ok: false, errors: [error instanceof Error ? error.message : 'invalid composite'], path: [] };
      }
    },
    serialize(name) {
      const definition = definitions.get(name);
      return definition ? { ok: true, text: serializeComposite(definition) } : { ok: false, errors: [`unknown composite '${name}'`] };
    },
  };
  for (const definition of initial) {
    const result = registry.register(definition);
    if (!result.ok) throw new Error(`invalid initial composite: ${result.errors.join('; ')}`);
  }
  return registry;
}
