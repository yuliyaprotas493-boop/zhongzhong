// GenUI 内核 · 提交聚合
// 结构复用 DSH GenUI v0.13.0 `src/client/submission-registry.ts`：
// 成员表、已答/总数、隐藏字段排除；成员类型换成本仓一期表单（单选/多选/下拉/输入/滑块）。
// 本地判卷（quiz）一期不做（审计第 18 行：只保留单选组的本地校验语义）。
import type { GenuiSpec } from './types';
import { collectHiddenKeys, type ConditionState } from './conditions';

export type SubmissionMemberKind = 'choice' | 'multi' | 'field' | 'slider';

export interface SubmissionMember {
  kind: SubmissionMemberKind;
  key: string;
  fieldKind: string;
  title: string;
  options?: string[];
}

export interface SubmissionRegistry {
  members: ReadonlyMap<string, SubmissionMember>;
}

export interface SubmitInteractionState {
  values: Readonly<Record<string, string | number | undefined>>;
}

export interface ResolvedSubmitState {
  scope: SubmissionMember[];
  answered: number;
  total: number;
  hidden: ReadonlySet<string>;
  hasOutOfScopePayload: boolean;
}

function memberOf(node: { type?: unknown; kind?: unknown; title?: unknown; options?: unknown }): SubmissionMember | null {
  if (node.type !== 'form') return null;
  const title = typeof node.title === 'string' ? node.title.trim() : '';
  if (!title) return null;
  const kind = typeof node.kind === 'string' ? node.kind : '';
  const options = Array.isArray(node.options) ? node.options.filter((entry): entry is string => typeof entry === 'string') : undefined;
  switch (kind) {
    case 'schoice':
    case 'dropdown':
      return { kind: 'choice', key: title, fieldKind: kind, title, ...(options ? { options } : {}) };
    case 'mchoice':
      return { kind: 'multi', key: title, fieldKind: kind, title, ...(options ? { options } : {}) };
    case 'sliderpick':
      return { kind: 'slider', key: title, fieldKind: kind, title };
    case 'inputline':
      return { kind: 'field', key: title, fieldKind: kind, title };
    default:
      return null;
  }
}

/**
 * 从规格建立提交成员表。
 * 同名字段只登记一次（后面的重复成员进诊断），与旧协议“一个字段一个表单”一致。
 */
export function analyzeSubmissionRegistry(spec: GenuiSpec): { registry: SubmissionRegistry; diagnostics: string[] } {
  const members = new Map<string, SubmissionMember>();
  const diagnostics: string[] = [];
  spec.items.forEach((node, index) => {
    const member = memberOf(node);
    if (member === null) return;
    if (members.has(member.key)) {
      diagnostics.push(`items[${index}] conflicts with an earlier member: submission key '${member.key}' is already used`);
      return;
    }
    members.set(member.key, member);
  });
  return { registry: { members }, diagnostics };
}

export function isSubmissionMemberAnswered(member: SubmissionMember, state: SubmitInteractionState): boolean {
  const value = state.values[member.key];
  if (member.kind === 'multi') return Array.isArray(value) && value.length > 0;
  if (member.kind === 'slider') return value !== undefined && String(value).trim() !== '';
  if (value === undefined) return false;
  return String(value).trim() !== '';
}

/** 计算提交进度；隐藏字段不参与、不阻塞。 */
export function resolveSubmitState({ registry, groups, state, conditions }: {
  registry: SubmissionRegistry;
  groups?: readonly string[];
  state: SubmitInteractionState;
  conditions?: ConditionState;
}): ResolvedSubmitState {
  const hidden = conditions ? collectHiddenKeys([], conditions) : new Set<string>();
  const hasUnknownMember = groups?.some(key => !registry.members.has(key)) ?? false;
  const all = [...registry.members.values()].filter(member => !hidden.has(member.key));
  const scope = groups === undefined ? all : groups.flatMap(key => {
    const member = registry.members.get(key);
    return member === undefined || hidden.has(member.key) ? [] : [member];
  });
  const answered = scope.filter(member => isSubmissionMemberAnswered(member, state)).length;
  const total = groups?.length ?? all.length;
  const scopeKeys = new Set(scope.map(member => member.key));
  const hasOutOfScopePayload = Object.entries(state.values).some(([key, value]) => !scopeKeys.has(key) && value !== undefined && String(value).trim() !== '');
  return {
    scope,
    answered,
    total,
    hidden,
    hasOutOfScopePayload,
  };
}
