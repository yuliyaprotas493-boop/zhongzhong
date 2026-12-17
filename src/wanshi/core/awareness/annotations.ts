/**
 * 推断标注落盘（2026-12-15）：事实门此前只数 inferenceLabelled，
 * 标注本身不进状态——下一轮快照只能按 origin 猜信任级，工具写
 * 入更无 callId/参数出处。本模块把两类出处写成同一张账：
 *  - model-block：模型新事件/卷宗/角色键，trust=Hypothesis，
 *    带原文行号（定位不到缺省，不猜）；
 *  - tool-call：成功写工具，带 callId 与脱敏限额后的参数 JSON。
 * 标注只证明主张出处，永不把 Hypothesis 升级为事实。
 * 回放幂等：id 确定性（attempt+来源+目标+callId），append 去重；
 * 同一候选重试保存、自动重试重跑同一工具都不翻倍。
 */
import type { GameState, InferenceAnnotation } from '../../types';

export const MAX_INFERENCE_ANNOTATIONS = 500;
export const MAX_ANNOTATION_PROPOSITION_CHARS = 240;
export const MAX_TOOL_ARGS_CHARS = 4000;

const SECRET_KEY = /(?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|password|passwd|secret|credential|private[_-]?key)/i;
const SECRET_TEXT: Array<{ re: RegExp; replacement: string }> = [
  { re: /Bearer\s+[A-Za-z0-9._\-~+/=]{8,}/g, replacement: 'Bearer [REDACTED]' },
  { re: /\bsk-[A-Za-z0-9_-]{8,}\b/g, replacement: '[REDACTED]' },
  {
    re: /((?:api[_-]?key|access[_-]?token|authorization|password|secret)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi,
    replacement: '$1[REDACTED]',
  },
];

export function scrubAnnotationText(text: string): { text: string; redactions: number } {
  let out = text;
  let redactions = 0;
  for (const { re, replacement } of SECRET_TEXT) {
    re.lastIndex = 0;
    const matches = out.match(re);
    if (matches) redactions += matches.length;
    out = out.replace(re, replacement);
  }
  return { text: out, redactions };
}

function sanitizeValue(value: unknown, seen: WeakSet<object>, depth: number): { value: unknown; redactions: number } {
  if (typeof value === 'string') {
    const scrubbed = scrubAnnotationText(value);
    return { value: scrubbed.text, redactions: scrubbed.redactions };
  }
  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return { value: typeof value === 'number' && !Number.isFinite(value) ? String(value) : value, redactions: 0 };
  }
  if (typeof value === 'bigint') return { value: value.toString(), redactions: 0 };
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    return { value: undefined, redactions: 0 };
  }
  if (depth > 8) return { value: '[过深已省略]', redactions: 0 };
  if (seen.has(value as object)) return { value: '[循环引用已省略]', redactions: 0 };
  seen.add(value as object);
  let redactions = 0;
  let out: unknown;
  if (Array.isArray(value)) {
    out = value.slice(0, 100).map(item => {
      const clean = sanitizeValue(item, seen, depth + 1);
      redactions += clean.redactions;
      return clean.value ?? null;
    });
    if (value.length > 100) (out as unknown[]).push(`[另有${value.length - 100}项未列]`);
  } else {
    const record: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
      if (SECRET_KEY.test(key)) {
        record[key] = '[REDACTED]';
        redactions++;
        continue;
      }
      const clean = sanitizeValue(item, seen, depth + 1);
      redactions += clean.redactions;
      if (clean.value !== undefined) record[key] = clean.value;
    }
    out = record;
  }
  seen.delete(value as object);
  return { value: out, redactions };
}

/** 工具参数 → 脱敏限额 JSON。截断明说未列字数，不静默。 */
export function sanitizeToolArgs(args: unknown): {
  toolArgs: string; toolArgsOmittedChars?: number; redactions: number;
} {
  let parsed = args;
  if (typeof args === 'string') {
    try { parsed = JSON.parse(args); } catch { parsed = args; }
  }
  const clean = sanitizeValue(parsed, new WeakSet(), 0);
  let json: string;
  try { json = JSON.stringify(clean.value ?? null); }
  catch { json = '"[参数不可序列化]"'; }
  if (json.length <= MAX_TOOL_ARGS_CHARS) {
    return { toolArgs: json, redactions: clean.redactions };
  }
  return {
    toolArgs: json.slice(0, MAX_TOOL_ARGS_CHARS),
    toolArgsOmittedChars: json.length - MAX_TOOL_ARGS_CHARS,
    redactions: clean.redactions,
  };
}

const capProposition = (text: string): {
  proposition: string; propositionOmittedChars?: number; redactions: number;
} => {
  const scrubbed = scrubAnnotationText(text.replace(/\s+/gu, ' ').trim());
  if (scrubbed.text.length <= MAX_ANNOTATION_PROPOSITION_CHARS) {
    return { proposition: scrubbed.text, redactions: scrubbed.redactions };
  }
  return {
    proposition: scrubbed.text.slice(0, MAX_ANNOTATION_PROPOSITION_CHARS),
    propositionOmittedChars: scrubbed.text.length - MAX_ANNOTATION_PROPOSITION_CHARS,
    redactions: scrubbed.redactions,
  };
};

const annotationId = (parts: readonly string[]): string =>
  `ann:${parts.map(part => encodeURIComponent(part)).join(':')}`;

/** 原文行号定位：任一针在该行出现即命中；都找不到返回 undefined。 */
export function findRawLine(raw: string | undefined, needles: readonly string[]): number | undefined {
  if (!raw) return undefined;
  const wanted = needles.map(n => n.replace(/\s+/gu, '')).filter(n => n.length >= 2);
  if (!wanted.length) return undefined;
  const lines = raw.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\s+/gu, '');
    if (wanted.some(needle => line.includes(needle))) return i + 1;
  }
  return undefined;
}

export interface ModelAnnotationInput {
  target: string;
  proposition: string;
  attemptId: string;
  raw?: string;
  /** 精确协议行模式（块标记+键/册名）；不拿摘要全文搜行防误配。 */
  linePatterns?: readonly RegExp[];
  /** 已知出处工具（如 ev_record 记的事件）：标注带 callId，行号可缺。 */
  callId?: string;
  toolName?: string;
}

export function makeModelAnnotation(input: ModelAnnotationInput): InferenceAnnotation {
  const capped = capProposition(input.proposition);
  const line = input.raw && input.linePatterns?.length
    ? (() => {
        const lines = input.raw.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (input.linePatterns!.some(re => re.test(lines[i]))) return i + 1;
        }
        return undefined;
      })()
    : undefined;
  return {
    id: annotationId([input.attemptId, 'model-block', input.target]),
    trust: 'Hypothesis',
    sourceKind: 'model-block',
    target: input.target,
    proposition: capped.proposition,
    ...(capped.propositionOmittedChars ? { propositionOmittedChars: capped.propositionOmittedChars } : {}),
    attemptId: input.attemptId,
    ...(line !== undefined ? { line } : {}),
    ...(input.callId ? { callId: input.callId } : {}),
    ...(input.toolName ? { toolName: input.toolName } : {}),
    ...(capped.redactions ? { redactions: capped.redactions } : {}),
  };
}

export interface ToolAnnotationInput {
  callId: string;
  toolName: string;
  args: unknown;
  attemptId: string;
  /** 程序确定性调用（opening_draw 程序补抽）为 Supported Inference；
   *  模型调用只是模型主张，仍是 Hypothesis。 */
  trust?: InferenceAnnotation['trust'];
}

export function makeToolAnnotation(input: ToolAnnotationInput): InferenceAnnotation {
  const clean = sanitizeToolArgs(input.args);
  const capped = capProposition(`工具 ${input.toolName} 参数 ${clean.toolArgs}`);
  const redactions = clean.redactions + capped.redactions;
  return {
    id: annotationId([input.attemptId, 'tool-call', input.callId]),
    trust: input.trust ?? 'Hypothesis',
    sourceKind: 'tool-call',
    target: `tool:${input.toolName}`,
    proposition: capped.proposition,
    ...(capped.propositionOmittedChars ? { propositionOmittedChars: capped.propositionOmittedChars } : {}),
    attemptId: input.attemptId,
    callId: input.callId,
    toolName: input.toolName,
    toolArgs: clean.toolArgs,
    ...(clean.toolArgsOmittedChars ? { toolArgsOmittedChars: clean.toolArgsOmittedChars } : {}),
    ...(redactions ? { redactions } : {}),
  };
}

/**
 * 追加标注进候选状态（与候选同批落盘）：按 id 去重，容量帽
 * 淘汰最旧并累计 omitted（只作诊断）。message 身份在此盖章，
 * 删消息后标注保留出处、messageId 悬空即历史出处，不复活内容。
 */
export function appendInferenceAnnotations(
  state: GameState,
  annotations: readonly InferenceAnnotation[],
  message?: { id?: string; turnId?: string; round?: number },
): number {
  if (!annotations.length) return 0;
  const existing = Array.isArray(state.inferenceAnnotations)
    ? state.inferenceAnnotations : [];
  const seen = new Set(existing.map(a => a.id));
  let added = 0;
  for (const annotation of annotations) {
    if (seen.has(annotation.id)) continue;
    seen.add(annotation.id);
    existing.push({
      ...annotation,
      ...(message?.id ? { messageId: message.id } : {}),
      ...(message?.turnId ? { turnId: message.turnId } : {}),
      ...(message?.round !== undefined ? { round: message.round } : {}),
    });
    added++;
  }
  if (!added) return 0;
  if (existing.length > MAX_INFERENCE_ANNOTATIONS) {
    const evicted = existing.length - MAX_INFERENCE_ANNOTATIONS;
    existing.splice(0, evicted);
    state.inferenceAnnotationsOmitted =
      (state.inferenceAnnotationsOmitted ?? 0) + evicted;
  }
  state.inferenceAnnotations = existing;
  return added;
}

/** 目标的已落盘信任级（同目标多条取最新）；无标注返回 undefined。 */
export function annotationTrustFor(
  state: GameState, target: string,
): InferenceAnnotation['trust'] | undefined {
  const list = state.inferenceAnnotations;
  if (!Array.isArray(list)) return undefined;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i]?.target === target) return list[i].trust;
  }
  return undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const shortString = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined;
const nonNegInt = (value: unknown): number | undefined =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : undefined;

/**
 * 读档清洗：形状合法才保留，未知字段剥离，超长截断并计未列，
 * 参数再脱敏一遍（导入文件可能夹带凭证形文本）。坏条目返回
 * null 由调用方隔离留痕，不静默丢。
 */
export function normalizeInferenceAnnotation(raw: unknown): InferenceAnnotation | null {
  if (!isRecord(raw)) return null;
  const id = shortString(raw.id, 500);
  const target = shortString(raw.target, 300);
  const attemptId = shortString(raw.attemptId, 200);
  if (!id || !target || !attemptId) return null;
  if (raw.trust !== 'Hypothesis' && raw.trust !== 'Supported Inference') return null;
  if (raw.sourceKind !== 'model-block' && raw.sourceKind !== 'tool-call') return null;
  if (typeof raw.proposition !== 'string') return null;
  const capped = capProposition(raw.proposition);
  const out: InferenceAnnotation = {
    id,
    trust: raw.trust,
    sourceKind: raw.sourceKind,
    target,
    proposition: capped.proposition,
    attemptId,
  };
  const omitted = nonNegInt(raw.propositionOmittedChars);
  const totalOmitted = (omitted ?? 0) + (capped.propositionOmittedChars ?? 0);
  if (totalOmitted > 0) out.propositionOmittedChars = totalOmitted;
  const messageId = shortString(raw.messageId, 200);
  if (messageId) out.messageId = messageId;
  const turnId = shortString(raw.turnId, 200);
  if (turnId) out.turnId = turnId;
  const round = nonNegInt(raw.round);
  if (round !== undefined) out.round = round;
  const line = nonNegInt(raw.line);
  if (line !== undefined && line > 0) out.line = line;
  const callId = shortString(raw.callId, 300);
  if (callId) out.callId = callId;
  const toolName = shortString(raw.toolName, 100);
  if (toolName) out.toolName = toolName;
  let redactions = capped.redactions;
  if (typeof raw.toolArgs === 'string') {
    const clean = sanitizeToolArgs(raw.toolArgs);
    out.toolArgs = clean.toolArgs;
    const argsOmitted = (nonNegInt(raw.toolArgsOmittedChars) ?? 0)
      + (clean.toolArgsOmittedChars ?? 0);
    if (argsOmitted > 0) out.toolArgsOmittedChars = argsOmitted;
    redactions += clean.redactions;
  }
  redactions += nonNegInt(raw.redactions) ?? 0;
  if (redactions > 0) out.redactions = redactions;
  return out;
}
