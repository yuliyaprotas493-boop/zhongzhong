// 内核第二步第四批：上下文组装入口。
// engine.ts 每次发请求前只调这里一次，直接发它返回的 messages 与 tools。
// 组装本身复用已有的 budgetRequest（预算裁剪算法不动），命名段与 required/tiers
// 同源——段只是给同一份输入贴名、定序，供计量与压缩认领；不另起第二份输入。
import { budgetRequest, measureText, type ContextSize, type HistoryExcerpt, type ToolRound } from '../requestBudget';
import type { PromptSection } from '../prompt';
import { measureRequest, type MeterBreakdown } from './meter';

export interface AssembleContextInput {
  /** 命名段（requestContext 的 required + tiers，按组装顺序；与 context 同源）。 */
  sections: PromptSection[];
  /** 供 budgetRequest 做预算裁剪的同一份输入。 */
  context: {
    priorityCount?: number;
    omittedHistoryBefore?: number;
    historyExcerpt?: HistoryExcerpt;
    required: Record<string, string>;
    tiers: { key: string; heading: string; lines: string[]; max?: number;
      reserveTail?: number; reserveExtra?: number;
      tailRecount?: (rejected: string[]) => string[];
      fallback?: { ifKeyNotInjected: string; lines: string[];
        reserveTail?: number; reserveExtra?: number;
        tailRecount?: (rejected: string[]) => string[] } }[];
  };
  /** 请求元数据（model/stream/tools/temperature 等；原样进 body）。 */
  base: Record<string, unknown>;
  /** 选入的历史（toApiMessages 之后，末尾是当前玩家输入）。 */
  history: object[];
  /** 本轮已发生的工具往返。 */
  rounds: ToolRound[];
  /** 本轮字数档。 */
  limit: number;
  /** 本次组装是否经过压缩重组（第二步；第一步恒为 false）。 */
  compacted?: boolean;
}

export interface AssembledContext {
  /** 实际发出的消息数组（body.messages）。 */
  messages: object[];
  /** 发给模型的工具 schema（body.tools；无工具模式为 undefined）。 */
  tools: unknown[] | undefined;
  /** 分项计量（见 kernel/meter.ts）。 */
  breakdown: MeterBreakdown;
  /** 完整请求体（engine 直接 JSON.stringify 发走）。 */
  body: Record<string, unknown>;
  /** 实际发出的 system 文本（供 accountPromptRequest 与诊断）。 */
  systemText: string;
  /** 实际注入的分段文本（供 accountPromptRequest）。 */
  injected: Record<string, string>;
  /** 被预算裁掉的行（供 accountPromptRequest）。 */
  rejected: Record<string, string[]>;
  /** budgetRequest 的分项大小（沿用，写进 metrics.requests[].context）。 */
  sectionSizes: Record<string, ContextSize>;
  /** 实际请求总大小。 */
  total: ContextSize;
  /** 未裁剪的总量（全部段落 + 全部历史 + 全部工具往返；压缩触发口径）。 */
  unfittedTotal: ContextSize;
  /** 本次组装是否经过压缩重组。 */
  compacted: boolean;
}

/** 未裁剪的总量：全部命名段 + 全部历史 + 全部工具往返，一字不裁地量一遍。 */
const unfittedGenui = new WeakMap<ContextSize, string>();

/** Only the original measured size can attest which expression section it includes. */
export function measuredUnfittedGenui(size: ContextSize): string | undefined { return unfittedGenui.get(size); }

type UnfittedInput = Pick<AssembleContextInput, 'sections' | 'base' | 'history' | 'rounds'>;
// The one synchronous pre-turn measurement can be reused only for its own
// source references. Weak identity tags retain no old history/receipt objects.
// This is a same-stack immutable-input contract, not a general mutable cache.
const sourceIds = new WeakMap<object, symbol>();
function sourceId(object: object): symbol {
  let id = sourceIds.get(object);
  if (!id) { id = Symbol(); sourceIds.set(object, id); }
  return id;
}
function probeIdentity(input: UnfittedInput) {
  return [sourceId(input.sections), sourceId(input.base), sourceId(input.history), sourceId(input.rounds), input.sections.length, input.history.length, input.rounds.length] as const;
}
const immediateProbes = new WeakMap<ContextSize, { identity: ReturnType<typeof probeIdentity>; size: ContextSize }>();
function takeImmediateProbe(input: UnfittedInput, size?: ContextSize): ContextSize | undefined {
  if (!size) return undefined;
  const probe = immediateProbes.get(size);
  immediateProbes.delete(size);
  if (!probe) return undefined;
  const identity = probeIdentity(input);
  if (probe.identity.some((value, i) => value !== identity[i])) return undefined;
  if (size.chars !== probe.size.chars || size.bytes !== probe.size.bytes || size.imageBytes !== probe.size.imageBytes || size.estimatedTokens !== probe.size.estimatedTokens) return undefined;
  return size;
}
export function measureUnfitted(input: UnfittedInput, immediate = false): ContextSize {
  const systemText = input.sections.map(section => section.text).filter(Boolean).join('\n\n');
  const messages = [
    { role: 'system', content: systemText },
    ...input.history,
    ...input.rounds.flatMap(round => [round.call, ...round.replies, ...(round.deferred ?? [])]),
  ];
  const size = measureText({ ...input.base, messages }, true);
  const sections = input.sections.filter(section => section.name === 'genui');
  if (sections.length === 1 && sections[0].text) unfittedGenui.set(size, sections[0].text);
  if (immediate) immediateProbes.set(size, { identity: probeIdentity(input), size: { ...size } });
  return size;
}

/** 组装一次请求：预算裁剪走 budgetRequest（算法不动），计量走 meter。 */
export function assembleContext(input: AssembleContextInput, immediateProbe?: ContextSize): AssembledContext {
  const { body, sections, total, injected, rejected, systemText } = budgetRequest(
    input.base,
    input.context,
    input.history,
    input.rounds,
    input.limit,
  );
  const unfittedTotal = takeImmediateProbe(input, immediateProbe) ?? measureUnfitted(input);
  const tools = (body as { tools?: unknown[] }).tools;
  const breakdown = measureRequest({ sectionSizes: sections, total, unfittedTotal, tools });
  const messages = (body as { messages: object[] }).messages;
  return {
    messages, tools, breakdown,
    body: body as Record<string, unknown>,
    systemText, injected, rejected,
    sectionSizes: sections, total, unfittedTotal,
    compacted: input.compacted ?? false,
  };
}
