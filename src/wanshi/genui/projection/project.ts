import { component as lookup } from '../fieldPolicy';
// C15 · 语义投影：模型输出 → 语义节点 → L1 组件规格的纯函数链。
// 只接受封闭词表里的合法形状；不合法就带路径和原因拒绝，绝不猜、不补、不降级成别的组件。
import { fingerprint } from '../interactionStore';
import {
  COMPOSITION_LIMITS,
  NESTING_RULES,
  REQUIRED_PROPS,
  type ComponentType,
  type CompositionNode,
  type CompositionSpec,
  type StateValue,
} from '../schema';
import { indexComposition } from '../state/scope';
import { validComponentId, validKey, validValue, type LocalState } from '../state';
import { MAX_KEYS_PER_FENCE } from '../state/keys';
import { tryEvaluateExpression } from '../binding';
import { isPlainRecord as record } from '../objects';
import { componentConstraintError, formFor, validPropValue, WRITABLE_PROPS, type SemanticForm } from './forms';
import { PROJECTION_VERSION, SEMANTIC_SCHEMA, SEMANTIC_VERSION, type ProjectionCode, type ProjectionResult, type ProjectionTrace } from './types';

class Reject extends Error {
  constructor(
    readonly code: ProjectionCode,
    readonly path: string,
    message: string,
  ) {
    super(message);
    this.name = 'ProjectionReject';
  }
}


interface Context {
  trace: ProjectionTrace[];
  ids: Set<string>;
  count: number;
  rootState: Record<string, StateValue>;
}

function rootLocal(state: Record<string, StateValue>): LocalState {
  return {
    has: key => Object.hasOwn(state, key),
    get: key => (Object.hasOwn(state, key) ? state[key] : undefined),
    set: () => false,
    snapshot: () => ({ ...state }),
  };
}

function projectState(value: unknown): Record<string, StateValue> | undefined {
  if (value === undefined) return undefined;
  if (!record(value)) throw new Reject('invalid-state', 'state', 'state must be an object');
  const out: Record<string, StateValue> = {};
  let count = 0;
  for (const [key, entry] of Object.entries(value)) {
    if (!validKey(key) || !validValue(entry) || ++count > MAX_KEYS_PER_FENCE) {
      throw new Reject('invalid-state', `state.${key}`, 'invalid state entry');
    }
    out[key] = Array.isArray(entry) ? [...entry] : entry;
  }
  return out;
}

function projectProps(value: unknown, form: SemanticForm, path: string): Record<string, unknown> {
  const entry = lookup(form.component)!;
  const definitions = entry.props as Record<string, unknown>;
  const raw = value === undefined ? {} : value;
  if (!record(raw)) throw new Reject('invalid-prop', `${path}.props`, 'props must be an object');
  const props: Record<string, unknown> = {};
  for (const [name, propValue] of Object.entries(raw)) {
    if (!Object.hasOwn(definitions, name)) {
      throw new Reject('invalid-prop', `${path}.props.${name}`, `'${name}' is not a prop of ${entry.type}`);
    }
    if (!validPropValue(definitions[name], propValue)) {
      throw new Reject('invalid-prop', `${path}.props.${name}`, `invalid value for '${name}'`);
    }
    props[name] = propValue;
  }
  return props;
}

interface BoundProps {
  bind: Record<string, unknown>;
  values: Record<string, StateValue>;
}

function projectBind(
  value: unknown,
  form: SemanticForm,
  props: Record<string, unknown>,
  path: string,
  rootState: Record<string, StateValue>,
): BoundProps | undefined {
  if (value === undefined) return undefined;
  if (!record(value)) throw new Reject('invalid-binding', `${path}.bind`, 'bind must be an object');
  const entry = lookup(form.component)!;
  const definitions = entry.props as Record<string, unknown>;
  const local = rootLocal(rootState);
  const bind: Record<string, unknown> = {};
  const values: Record<string, StateValue> = {};
  for (const [prop, binding] of Object.entries(value)) {
    if (!Object.hasOwn(entry.props, prop) || prop === 'action') {
      throw new Reject('invalid-binding', `${path}.bind.${prop}`, `'${prop}' cannot be bound on ${entry.type}`);
    }
    if (Object.hasOwn(props, prop)) {
      throw new Reject('invalid-binding', `${path}.bind.${prop}`, 'prop has both a literal and a binding');
    }
    if (!record(binding) || Object.keys(binding).length !== 1) {
      throw new Reject('invalid-binding', `${path}.bind.${prop}`, 'binding must have exactly one source');
    }
    if (Object.hasOwn(binding, 'state')) {
      if (typeof binding.state !== 'string' || !Object.hasOwn(rootState, binding.state)) {
        throw new Reject('invalid-binding', `${path}.bind.${prop}`, 'state binding must reference a declared state key');
      }
      if (!validPropValue(definitions[prop], rootState[binding.state])) {
        throw new Reject('invalid-binding', `${path}.bind.${prop}`, 'state value does not match prop kind');
      }
      bind[prop] = { state: binding.state };
      values[prop] = rootState[binding.state];
    } else if (Object.hasOwn(binding, 'expression')) {
      if (WRITABLE_PROPS[entry.type] === prop) {
        throw new Reject('invalid-binding', `${path}.bind.${prop}`, 'writable prop cannot use a read-only expression');
      }
      const result = tryEvaluateExpression(binding.expression, local);
      if (!result.ok) throw new Reject('invalid-binding', `${path}.bind.${prop}`, 'invalid expression');
      const a = result.value;
      if (!validPropValue(definitions[prop], a)) {
        throw new Reject('invalid-binding', `${path}.bind.${prop}`, 'expression result does not match prop kind');
      }
      bind[prop] = { expression: binding.expression };
      values[prop] = a;
    } else {
      throw new Reject('invalid-binding', `${path}.bind.${prop}`, 'unknown binding source');
    }
  }
  return { bind, values };
}

function projectChildren(
  value: unknown,
  form: SemanticForm,
  path: string,
  depth: number,
  ancestors: ComponentType[],
  context: Context,
): CompositionNode[] {
  if (value === undefined) return [];
  if (!form.children) throw new Reject('invalid-children', `${path}.children`, `${form.component} does not accept children`);
  if (!Array.isArray(value)) throw new Reject('invalid-children', `${path}.children`, 'children must be an array');
  const rule = NESTING_RULES[form.component];
  if (value.length > rule.maxChildren) throw new Reject('tree-limit', `${path}.children`, `too many children for ${form.component}`);
  return value.map((child, index) => projectNode(child, `${path}.children[${index}]`, depth + 1, form.component, ancestors, context));
}

function projectNode(
  raw: unknown,
  path: string,
  depth: number,
  parent: ComponentType | null,
  ancestors: ComponentType[],
  context: Context,
): CompositionNode {
  if (!record(raw)) throw new Reject('invalid-node', path, 'node must be an object');
  if (depth > COMPOSITION_LIMITS.maxDepth) throw new Reject('tree-limit', path, 'depth limit exceeded');
  if (++context.count > COMPOSITION_LIMITS.maxNodes) throw new Reject('tree-limit', path, 'node limit exceeded');
  const form = formFor(raw.kind);
  if (!form) throw new Reject('unknown-kind', path, `unknown semantic kind '${String(raw.kind)}'`);
  for (const field of Object.keys(raw)) {
    if (!['kind', 'id', 'props', 'bind', 'children'].includes(field)) throw new Reject('invalid-node', path, `unknown node field '${field}'`);
  }
  const entry = lookup(form.component)!;
  const rule = NESTING_RULES[form.component];
  if (!rule.allowedParents.includes(parent)) throw new Reject('invalid-children', path, `${form.component} is not allowed under ${parent ?? 'root'}`);
  if (parent !== null && !NESTING_RULES[parent].allowedChildren.includes(form.component)) {
    throw new Reject('invalid-children', path, `${form.component} is not an allowed child of ${parent}`);
  }
  if (!rule.recursive && ancestors.includes(form.component)) throw new Reject('invalid-children', path, `recursive ${form.component} is not allowed`);
  if (entry.actions.length > 0 && ancestors.some(ancestor => !NESTING_RULES[ancestor].interactiveNesting)) {
    throw new Reject('invalid-children', path, `interactive ${form.component} is not allowed inside a non-interactive ancestor`);
  }
  let id: string | undefined;
  if (raw.id !== undefined) {
    if (!validComponentId(raw.id) || context.ids.has(raw.id)) throw new Reject('duplicate-id', path, 'invalid or duplicate id');
    id = raw.id;
    context.ids.add(id);
  }
  const props = projectProps(raw.props, form, path);
  const bound = projectBind(raw.bind, form, props, path, context.rootState);
  const resolved: Record<string, unknown> = { ...props, ...(bound?.values ?? {}) };
  for (const required of REQUIRED_PROPS[entry.type]) {
    if (!Object.hasOwn(resolved, required)) throw new Reject('invalid-prop', `${path}.props`, `missing required prop '${required}'`);
  }
  const problem = componentConstraintError(entry.type, resolved, context.rootState);
  if (problem) throw new Reject('invalid-prop', `${path}.props`, problem);
  context.trace.push({ path, semantic: form.kind, component: form.component });
  const children = projectChildren(raw.children, form, path, depth, [...ancestors, form.component], context);
  return {
    type: form.component,
    ...(id !== undefined ? { id } : {}),
    ...(Object.keys(props).length > 0 ? { props } : {}),
    ...(bound ? { bind: bound.bind as CompositionNode['bind'] } : {}),
    ...(children.length > 0 ? { children } : {}),
  };
}

/** 投影入口：纯函数，无 fetch、无存储、无宿主回调。 */
export function projectModelOutput(fragment: string): ProjectionResult {
  const source = { fragment, length: fragment.length, hash: fingerprint(fragment) };
  try {
    if (typeof fragment !== 'string') throw new Reject('not-json', '$', 'model output must be text');
    let value: unknown;
    try {
      value = JSON.parse(fragment);
    } catch {
      throw new Reject('not-json', '$', 'model output is not JSON');
    }
    if (!record(value)) throw new Reject('not-envelope', '$', 'semantic envelope must be an object');
    for (const field of Object.keys(value)) {
      if (!['semantic', 'version', 'state', 'root'].includes(field)) throw new Reject('not-envelope', '$', `unknown envelope field '${field}'`);
    }
    if (value.semantic !== SEMANTIC_SCHEMA) throw new Reject('not-envelope', '$', `expected semantic '${SEMANTIC_SCHEMA}'`);
    if (value.version !== SEMANTIC_VERSION) throw new Reject('bad-version', '$', `expected version ${SEMANTIC_VERSION}`);
    const state = projectState(value.state);
    const context: Context = { trace: [], ids: new Set(), count: 0, rootState: state ?? {} };
    const root = projectNode(value.root, 'root', 1, null, [], context);
    const spec: CompositionSpec = { schema: 'wanshi-composition', version: 1, ...(state ? { state } : {}), root };
    try {
      indexComposition(spec);
    } catch (error) {
      throw new Reject('index-rejected', '$', error instanceof Error ? error.message : 'composition index rejected');
    }
    return { ok: true, spec, source, version: PROJECTION_VERSION, trace: context.trace };
  } catch (error) {
    if (error instanceof Reject) return { ok: false, code: error.code, reason: error.message, path: error.path, source };
    return { ok: false, code: 'invalid-node', reason: error instanceof Error ? error.message : 'invalid projection', path: '$', source };
  }
}
