// C15 · L2 复合组件契约：由已注册 L1 原语组合，不新增渲染逻辑。
import type { CompositionNode, CompositionSpec } from '../schema';

export type ParamType = 'string' | 'number' | 'boolean' | 'string[]' | 'option[]';

export interface OptionValue {
  value: string;
  label: string;
  disabled?: boolean;
}

export type ParamValue = string | number | boolean | string[] | OptionValue[];

export interface ParamSpec {
  name: string;
  type: ParamType;
  required?: boolean;
  default?: ParamValue;
  /** string 参数的枚举白名单。 */
  values?: readonly string[];
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  maxItems?: number;
}

/** 模板里的参数占位：{"$param":"name"}。 */
export interface ParamRef {
  $param: string;
}

export interface CompositeDefinition {
  name: string;
  version: number;
  description?: string;
  params: ParamSpec[];
  template: CompositionNode;
}

export type CompositeResult =
  | { ok: true; spec: CompositionSpec; composite: string; version: number; path: string[] }
  | { ok: false; errors: string[]; path: string[] };

export type RegistryResult =
  | { ok: true; definition: CompositeDefinition }
  | { ok: false; errors: string[] };
