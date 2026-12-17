// 思考诊断（v1.3.81，临时诊断）：把模型每轮的思考内容（reasoning_content 全文）存下来，
// 查它为什么想五六分钟。独立键，只存最近 3 轮；诊断默认开启，不加开关；
// 以后绽说撤掉时再删。写失败只记 error，不影响游戏。
// v1.3.94 第 9 项：每条诊断另带一份轮计时画像（turnTiming.ts），
// 导演日志页的思考诊断区直接看时间花在哪一段。
import type { TurnTimingProfile } from '../turnTiming';
import { trimEntriesToByteCap, truncateMiddle } from '../../storageResilience';

export const REASONING_DIAG_KEY = 'wanshi.reasoning-diag.v1';
export const REASONING_DIAG_KEEP = 3;
/** 诊断总字节帽：思考全文再长也不能把 localStorage 配额吃光挤掉存档。 */
export const REASONING_DIAG_BYTE_CAP = 256 * 1024;
export const REASONING_DIAG_TEXT_CAP = 60_000;

export interface ReasoningDiagRecord {
  /** 轮次序号（单调递增，跨重载接着数）。 */
  seq: number;
  /** 本轮开始 / 结束时间（ISO）。 */
  startedAt: string;
  endedAt: string;
  /** 本轮耗时毫秒。 */
  durationMs: number;
  /** 思考字数（与思考全文的长度一致）。 */
  reasoningChars: number;
  /** 思考全文（reasoning_content 原样拼接）。 */
  reasoningText: string;
  /** 该轮正文是否产出。 */
  proseProduced: boolean;
  /** 该轮工具调用数。 */
  toolCalls: number;
  /** v1.3.94 第 9 项：轮计时画像（旧记录没有，读出来就是 undefined）。 */
  timing?: TurnTimingProfile;
}

function isRecord(value: unknown): value is ReasoningDiagRecord {
  if (!value || typeof value !== 'object') return false;
  const r = value as Record<string, unknown>;
  return typeof r.seq === 'number'
    && typeof r.startedAt === 'string'
    && typeof r.endedAt === 'string'
    && typeof r.durationMs === 'number'
    && typeof r.reasoningChars === 'number'
    && typeof r.reasoningText === 'string'
    && typeof r.proseProduced === 'boolean'
    && typeof r.toolCalls === 'number'
    // v1.3.94 第 9 项：画像可选；有就必须是对象且带总数（旧记录没有也照常读）。
    && (r.timing === undefined || (typeof r.timing === 'object' && r.timing !== null
      && typeof (r.timing as { totalMs?: unknown }).totalMs === 'number'));
}

/** 读最近 3 轮的诊断记录（按时间先后）；键不存在或内容坏了都按空处理。 */
export function readReasoningDiag(): ReasoningDiagRecord[] {
  try {
    const raw = localStorage.getItem(REASONING_DIAG_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isRecord);
  } catch (err) {
    console.error('[reasoning-diag] 诊断记录读失败，已按空处理：', err);
    return [];
  }
}

/**
 * 记一轮诊断：序号接着上一条数，写满只留最近 3 轮。
 * 写失败返回 null（只记 error，不影响游戏）。
 */
export function appendReasoningDiag(input: Omit<ReasoningDiagRecord, 'seq'>): ReasoningDiagRecord | null {
  try {
    const records = readReasoningDiag();
    const seq = (records.length ? records[records.length - 1].seq : 0) + 1;
    const record: ReasoningDiagRecord = { ...input, seq, reasoningText: truncateMiddle(input.reasoningText, REASONING_DIAG_TEXT_CAP) };
    records.push(record);
    const { kept } = trimEntriesToByteCap(records.slice(-REASONING_DIAG_KEEP), REASONING_DIAG_BYTE_CAP);
    localStorage.setItem(REASONING_DIAG_KEY, JSON.stringify(kept));
    return record;
  } catch (err) {
    console.error('[reasoning-diag] 诊断记录写失败，已跳过：', err);
    return null;
  }
}
