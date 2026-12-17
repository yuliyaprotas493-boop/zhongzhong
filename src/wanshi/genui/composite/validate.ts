import { component as lookup } from '../fieldPolicy';
// C15 · L2 复合规格校验：模板只许用已注册 L1 原语，参数只许出现在 prop 值上。
// 组合失败时整体拒绝，绝不返回半棵树。
import {
  COMPOSITION_LIMITS,
  NESTING_RULES,
  REQUIRED_PROPS,
  type ComponentType,
  type CompositionNode,
} from '../schema';
import { isPlainRecord as record } from '../objects';
import { validComponentId, validKey } from '../state';
import { validPropValue, componentConstraintError } from '../projection/forms';
import type { CompositeDefinition, ParamRef, ParamSpec, ParamType, ParamValue } from './types';

const PARAM_TYPES: readonly ParamType[] = ['string', 'number', 'boolean', 'string[]', 'option[]'];
const PARAM_FIELDS = ['name', 'type', 'required', 'default', 'values', 'min', 'max', 'minLength', 'maxLength', 'maxItems'];

export function isParamRef(value: unknown): value is ParamRef {
  return record(value) && Object.keys(value).length === 1 && typeof value.$param === 'string';
}

function paramValueError(spec: ParamSpec, value: unknown): string | undefined {
  const where = `param '${spec.name}'`;
  if (spec.type === 'string') {
    if (typeof value !== 'string') return `${where} must be a string`;
    if (spec.values && !spec.values.includes(value)) return `${where} must be one of ${spec.values.join(', ')}`;
    if (spec.minLength !== undefined && value.length < spec.minLength) return `${where} is shorter than ${spec.minLength}`;
    if (spec.maxLength !== undefined && value.length > spec.maxLength) return `${where} is longer than ${spec.maxLength}`;
    return undefined;
  }
  if (spec.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return `${where} must be a finite number`;
    if (spec.min !== undefined && value < spec.min) return `${where} is below ${spec.min}`;
    if (spec.max !== undefined && value > spec.max) return `${where} is above ${spec.max}`;
    return undefined;
  }
  if (spec.type === 'boolean') return typeof value === 'boolean' ? undefined : `${where} must be a boolean`;
  if (spec.type === 'string[]') {
    if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) return `${where} must be a string array`;
    if (spec.maxItems !== undefined && value.length > spec.maxItems) return `${where} has more than ${spec.maxItems} items`;
    return undefined;
  }
  if (!Array.isArray(value)) return `${where} must be an option array`;
  if (spec.maxItems !== undefined && value.length > spec.maxItems) return `${where} has more than ${spec.maxItems} items`;
  const seen = new Set<string>();
  for (const option of value) {
    if (!record(option) || Object.keys(option).some(key => !['value', 'label', 'disabled'].includes(key))) return `${where} has a malformed option`;
    if (typeof option.value !== 'string' || !option.value.trim() || typeof option.label !== 'string' || !option.label.trim()) return `${where} has an empty option value or label`;
    if (option.disabled !== undefined && typeof option.disabled !== 'boolean') return `${where} has a non-boolean option disabled`;
    if (seen.has(option.value)) return `${where} repeats option '${option.value}'`;
    seen.add(option.value);
  }
  return undefined;
}

function paramFitsProp(spec: ParamSpec, kind: unknown): boolean {
  if (Array.isArray(kind)) {
    if (spec.type === 'string') return spec.values === undefined || spec.values.every(value => kind.includes(value));
    return spec.type === 'number' && kind.every(value => typeof value === 'number');
  }
  switch (kind) {
    case 'string':
      return spec.type === 'string';
    case 'number':
      return spec.type === 'number';
    case 'boolean':
      return spec.type === 'boolean';
    case 'string|number':
      return spec.type === 'string' || spec.type === 'number';
    case 'string[]':
      return spec.type === 'string[]';
    case 'Option[]':
      return spec.type === 'option[]';
    default:
      // Action / Column[] / DataRow[] / Series[] 需要结构化参数，本轮不支持。
      return false;
  }
}

export function validateDefinition(value: unknown): string[] {
  const errors: string[] = [];
  if (!record(value)) return ['definition must be an object'];
  for (const field of Object.keys(value)) {
    if (!['name', 'version', 'description', 'params', 'template'].includes(field)) errors.push(`unknown definition field '${field}'`);
  }
  if (typeof value.name !== 'string' || !validKey(value.name)) errors.push('name must be a valid identifier');
  if (typeof value.version !== 'number' || !Number.isSafeInteger(value.version) || value.version < 1) errors.push('version must be a positive integer');
  if (value.description !== undefined && typeof value.description !== 'string') errors.push('description must be a string');
  if (!Array.isArray(value.params)) errors.push('params must be an array');

  const params = new Map<string, ParamSpec>();
  if (Array.isArray(value.params)) {
    for (const [index, param] of value.params.entries()) {
      if (!record(param)) {
        errors.push(`params[${index}] must be an object`);
        continue;
      }
      for (const field of Object.keys(param)) if (!PARAM_FIELDS.includes(field)) errors.push(`params[${index}] has unknown field '${field}'`);
      if (typeof param.name !== 'string' || !validKey(param.name)) {
        errors.push(`params[${index}] name must be a valid identifier`);
        continue;
      }
      if (params.has(param.name)) errors.push(`duplicate param '${param.name}'`);
      if (typeof param.type !== 'string' || !(PARAM_TYPES as readonly string[]).includes(param.type)) {
        errors.push(`param '${param.name}' has unknown type`);
        continue;
      }
      if (param.required !== undefined && typeof param.required !== 'boolean') errors.push(`param '${param.name}' required must be boolean`);
      const spec: ParamSpec = {
        name: param.name,
        type: param.type as ParamType,
        ...(param.required !== undefined ? { required: param.required as boolean } : {}),
        ...(param.values !== undefined ? { values: param.values as readonly string[] } : {}),
        ...(param.min !== undefined ? { min: param.min as number } : {}),
        ...(param.max !== undefined ? { max: param.max as number } : {}),
        ...(param.minLength !== undefined ? { minLength: param.minLength as number } : {}),
        ...(param.maxLength !== undefined ? { maxLength: param.maxLength as number } : {}),
        ...(param.maxItems !== undefined ? { maxItems: param.maxItems as number } : {}),
        ...(Object.hasOwn(param, 'default') ? { default: param.default as ParamValue } : {}),
      };
      if (spec.values !== undefined) {
        if (spec.type !== 'string') errors.push(`param '${spec.name}' values only apply to string params`);
        else if (!Array.isArray(spec.values) || spec.values.length === 0 || !spec.values.every(item => typeof item === 'string')) errors.push(`param '${spec.name}' values must be a non-empty string array`);
        else if (new Set(spec.values).size !== spec.values.length) errors.push(`param '${spec.name}' values must be unique`);
      }
      if (spec.min !== undefined || spec.max !== undefined) {
        if (spec.type !== 'number') errors.push(`param '${spec.name}' min/max only apply to number params`);
        else {
          if (spec.min !== undefined && (typeof spec.min !== 'number' || !Number.isFinite(spec.min))) errors.push(`param '${spec.name}' min must be finite`);
          if (spec.max !== undefined && (typeof spec.max !== 'number' || !Number.isFinite(spec.max))) errors.push(`param '${spec.name}' max must be finite`);
          if (typeof spec.min === 'number' && typeof spec.max === 'number' && spec.min > spec.max) errors.push(`param '${spec.name}' min must not exceed max`);
        }
      }
      if (spec.minLength !== undefined || spec.maxLength !== undefined) {
        if (spec.type !== 'string') errors.push(`param '${spec.name}' minLength/maxLength only apply to string params`);
        else if (typeof spec.minLength !== 'number' || typeof spec.maxLength !== 'number' || spec.minLength > spec.maxLength) errors.push(`param '${spec.name}' minLength/maxLength are invalid`);
      }
      if (spec.maxItems !== undefined && (typeof spec.maxItems !== 'number' || spec.maxItems < 0)) errors.push(`param '${spec.name}' maxItems must be a non-negative number`);
      if (Object.hasOwn(spec, 'default')) {
        const problem = paramValueError(spec, spec.default);
        if (problem) errors.push(`default ${problem}`);
      }
      params.set(spec.name, spec);
    }
  }

  if (!record(value.template)) errors.push('template must be an object');
  else {
    const used = new Set<string>();
    checkTree(value.template, errors, { params, used });
    for (const name of params.keys()) if (!used.has(name)) errors.push(`param '${name}' is declared but never used`);
  }
  return errors;
}

// 复用规则，不复用校验结果。模板允许参数，成品不允许；保留两阶段诊断顺序与措辞。
function checkTree(root: unknown, errors: string[], template?: { params: Map<string, ParamSpec>; used: Set<string> }): void {
  const ids = new Set<string>();
  const seen = new WeakSet<object>();
  let count = 0;
  function checkFields(node: object, path: string): void {
    for (const field of Object.keys(node)) {
      if (!['type', 'id', 'props', 'children'].includes(field)) errors.push(`${path} has unsupported field '${field}'`);
    }
  }
  function visit(node: unknown, parent: ComponentType | null, ancestors: ComponentType[], path: string, depth: number): void {
    if (!record(node)) {
      errors.push(`${path} must be an object`);
      return;
    }
    if (seen.has(node)) {
      errors.push(`${path} is cyclic or reused`);
      return;
    }
    seen.add(node);
    if (depth > COMPOSITION_LIMITS.maxDepth) {
      errors.push(`${path} exceeds ${template ? 'depth limit' : 'tree limits'}`);
      return;
    }
    if (++count > COMPOSITION_LIMITS.maxNodes) {
      errors.push(`${path} exceeds ${template ? 'node limit' : 'tree limits'}`);
      return;
    }
    if (template) checkFields(node, path);
    const entry = typeof node.type === 'string' && lookup(node.type);
    if (!entry) {
      errors.push(`${path} has unknown component type`);
      return;
    }
    const type = entry.type;
    const rule = NESTING_RULES[type];
    if (!rule.allowedParents.includes(parent) || (parent !== null && !NESTING_RULES[parent].allowedChildren.includes(type))) errors.push(`${path} has invalid nesting`);
    if (!rule.recursive && ancestors.includes(type)) errors.push(`${path} has recursive nesting`);
    if (template && entry.actions.length > 0 && ancestors.some(ancestor => !NESTING_RULES[ancestor].interactiveNesting)) errors.push(`${path} nests an interactive component illegally`);
    if (!template) checkFields(node, path);
    if (node.id !== undefined) {
      if (typeof node.id !== 'string' || !validComponentId(node.id) || ids.has(node.id)) errors.push(`${path} has an invalid or duplicate id`);
      else ids.add(node.id);
    }
    const props = node.props === undefined ? {} : node.props;
    if (!record(props)) errors.push(`${path}.props must be an object`);
    else {
      const definitions = entry.props as Record<string, unknown>;
      let hasRef = false;
      for (const [name, value] of Object.entries(props)) {
        if (!Object.hasOwn(definitions, name)) {
          errors.push(`${path}.props.${name} is not a prop of ${type}`);
          continue;
        }
        if (isParamRef(value)) {
          if (!template) {
            errors.push(`${path}.props.${name} is an unresolved param`);
            continue;
          }
          hasRef = true;
          const spec = template.params.get(value.$param);
          if (!spec) errors.push(`${path}.props.${name} references unknown param '${value.$param}'`);
          else {
            template.used.add(spec.name);
            if (!paramFitsProp(spec, definitions[name])) errors.push(`${path}.props.${name} cannot take param '${spec.name}' (${spec.type})`);
          }
        } else if (!validPropValue(definitions[name], value)) {
          errors.push(`${path}.props.${name} has an invalid ${template ? 'literal' : 'value'}`);
        }
      }
      for (const required of REQUIRED_PROPS[type]) {
        if (!Object.hasOwn(props, required)) errors.push(`${path}.props is missing required '${required}'`);
      }
      if (!hasRef) {
        const problem = componentConstraintError(type, props);
        if (problem) errors.push(`${path}.props ${problem}`);
      }
    }
    if (node.children !== undefined) {
      if (!entry.children) errors.push(`${path} does not accept children`);
      else if (!Array.isArray(node.children)) errors.push(`${path}.children must be an array`);
      else if (node.children.length > rule.maxChildren) errors.push(`${path} has too many children`);
      else node.children.forEach((child, index) => visit(child, type, [...ancestors, type], `${path}.children[${index}]`, depth + 1));
    }
  }
  visit(root, null, [], template ? 'template' : 'root', 1);
}

export interface ParamResolution {
  ok: boolean;
  values: Record<string, ParamValue>;
  errors: string[];
}

/** 参数解析：不猜、不补、不做类型转换；缺必填就是拒绝。 */
export function resolveParams(definition: CompositeDefinition, params: unknown): ParamResolution {
  const errors: string[] = [];
  const input = params === undefined ? {} : params;
  if (!record(input)) return { ok: false, values: {}, errors: ['params must be an object'] };
  const declared = new Map(definition.params.map(spec => [spec.name, spec]));
  for (const key of Object.keys(input)) if (!declared.has(key)) errors.push(`unknown param '${key}'`);
  const values: Record<string, ParamValue> = {};
  for (const spec of definition.params) {
    const provided = Object.hasOwn(input, spec.name) ? input[spec.name] : spec.default;
    if (provided === undefined) {
      if (spec.required) errors.push(`missing required param '${spec.name}'`);
      continue;
    }
    const problem = paramValueError(spec, provided);
    if (problem) errors.push(problem);
    else values[spec.name] = provided as ParamValue;
  }
  return { ok: errors.length === 0, values, errors };
}

function cloneValue(value: unknown, seen: WeakSet<object>): unknown {
  if (Array.isArray(value)) {
    if (seen.has(value)) throw new Error('cyclic param value');
    seen.add(value);
    return value.map(item => cloneValue(item, seen));
  }
  if (record(value)) {
    if (seen.has(value)) throw new Error('cyclic param value');
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = cloneValue(item, seen);
    return out;
  }
  return value;
}

/** 深替换占位；可选参数缺席时整条 prop 省略，必填 prop 缺失由最终 L1 校验拒绝。 */
export function substitute(node: CompositionNode, values: Record<string, ParamValue>): CompositionNode {
  const props: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(node.props ?? {})) {
    if (isParamRef(value)) {
      if (Object.hasOwn(values, value.$param)) props[name] = cloneValue(values[value.$param], new WeakSet());
    } else {
      props[name] = cloneValue(value, new WeakSet());
    }
  }
  return {
    type: node.type,
    ...(node.id !== undefined ? { id: node.id } : {}),
    ...(Object.keys(props).length > 0 ? { props } : {}),
    ...(node.children ? { children: node.children.map(child => substitute(child, values)) } : {}),
  };
}

/** 替换后的最终树再走一遍 L1 结构校验；任何一处失败都整体拒绝。 */
export function validateL1Tree(root: unknown): string[] {
  const errors: string[] = [];
  checkTree(root, errors);
  return errors;
}
