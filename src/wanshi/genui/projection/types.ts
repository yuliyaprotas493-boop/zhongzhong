// C15 · 语义投影的结果契约：每个结果都带来源（原始片段、长度、指纹）与版本。
import type { ComponentType, CompositionSpec } from '../schema';

export const SEMANTIC_SCHEMA = 'wanshi-semantic' as const;
export const SEMANTIC_VERSION = 1 as const;
export const PROJECTION_VERSION = 1 as const;

export interface ProjectionSource {
  fragment: string;
  length: number;
  hash: string;
}

export interface ProjectionTrace {
  path: string;
  semantic: string;
  component: ComponentType;
}

export type ProjectionCode =
  | 'not-json'
  | 'not-envelope'
  | 'bad-version'
  | 'unknown-kind'
  | 'invalid-node'
  | 'invalid-prop'
  | 'invalid-state'
  | 'invalid-binding'
  | 'invalid-action'
  | 'invalid-children'
  | 'tree-limit'
  | 'duplicate-id'
  | 'index-rejected';

export type ProjectionResult =
  | { ok: true; spec: CompositionSpec; source: ProjectionSource; version: number; trace: ProjectionTrace[] }
  | { ok: false; code: ProjectionCode; reason: string; path: string; source: ProjectionSource };
