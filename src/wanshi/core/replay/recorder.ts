// Module36-P1：录制器——请求原文 + 模型原始响应的唯一证据采集入口。
// 交互修复与回放系统共享这一个入口；不允许交互系统再建独立的请求录制器。
// 回放幂等声明（项目 AGENTS.md 要求）：录制只写独立的回放键 wanshi.replay-recording.v1，
// 绝不写游戏存档键；同一 generationId 只在 finishGeneration 落盘一次（reqId 每次尝试都新，
// 重跑同一轮会产生新的 generationId，不覆盖旧证据）；回放适配器只读夹具、只产流式事件，
// 不写任何存储——同一夹具回放 N 次，产出的事件序列逐个相同，正式存档零污染。
// 设计约束：
//  - 默认关闭（策略 enabled=false；浏览器里只有 REPLAY_RECORDING_ENABLED_KEY='1' 才开）。
//  - 录制失败绝不中断游戏：所有存储操作 try/catch，只记 storeError，不抛错。
//  - 不记凭证：请求体按构造不含 Authorization（Bearer 在请求头里）；再加一道防御性脱敏。
//  - 只做“录”，不做“回放”：回放见 replayAdapter.ts。
import { APP_VERSION } from '../../text/appVersion';
import { CORE_CONTRACT_VERSION } from '../../text/coreContract';
import { REPLAY_RECORDING_ENABLED_KEY, REPLAY_RECORDING_KEY } from '../../text/storageKeys';
import type { StorageLike } from '../kernel/adapters/browserEventStore';
import type { StreamEvent } from '../kernel/stream';
import {
  DEFAULT_RECORDING_POLICY,
  RECORDING_LAYER_R0,
  type GenerationMeta,
  type RecordedGeneration,
  type RecordedRequest,
  type RecordingPolicy,
} from './types';

export const MAX_RECORDED_FRAMES = 5000;
export const MAX_RECORDED_EVENTS = 5000;

/** 防御性脱敏：请求体按构造不含密钥；万一模型原样回显了凭证形文本，也替掉再存。 */
const SECRET_PATTERNS: Array<{ re: RegExp; replacement: string }> = [
  { re: /Bearer\s+[A-Za-z0-9._\-~+/=]{8,}/g, replacement: 'Bearer [REDACTED]' },
  {
    re: /("(?:api[_-]?key|access[_-]?token|authorization)"\s*:\s*")[^"]*(")/gi,
    replacement: '$1[REDACTED]$2',
  },
];

export function scrubSecrets(text: string): { text: string; redactions: number } {
  let out = text;
  let redactions = 0;
  for (const { re, replacement } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    const matches = out.match(re);
    if (matches) redactions += matches.length;
    out = out.replace(re, replacement);
  }
  return { text: out, redactions };
}

function resolveStore(provided?: StorageLike | null): StorageLike {
  if (provided) return provided;
  try {
    const ls = (globalThis as { localStorage?: StorageLike }).localStorage;
    if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') return ls;
  } catch { /* 无 localStorage 环境时落内存 */ }
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: (key) => { map.delete(key); },
  };
}

function buildRecordedRequest(requestRaw: string, appVersion: string, protocolVersion: string): RecordedRequest | null {
  try {
    const body = JSON.parse(requestRaw) as Record<string, unknown>;
    const parameters = body.parameters && typeof body.parameters === 'object'
      ? (body.parameters as Record<string, unknown>)
      : body;
    return {
      model: typeof body.model === 'string' ? body.model : null,
      messages: 'messages' in body ? body.messages : null,
      tools: 'tools' in body ? body.tools : null,
      responseFormat: 'response_format' in body ? body.response_format : null,
      parameters: {
        temperature: 'temperature' in parameters ? parameters.temperature : null,
        toolChoice: 'tool_choice' in parameters ? parameters.tool_choice : null,
        stream: 'stream' in parameters ? parameters.stream : null,
        streamOptions: 'stream_options' in parameters ? parameters.stream_options : null,
        reasoningEffort: 'reasoning_effort' in parameters ? parameters.reasoning_effort : null,
        maxTokens: 'max_tokens' in parameters ? parameters.max_tokens : null,
      },
      appVersion,
      protocolVersion,
    };
  } catch {
    return null;
  }
}

interface ActiveGeneration {
  meta: GenerationMeta;
  requestRaw: string;
  request: RecordedRequest | null;
  sendAttempts: number;
  r0Frames: string[];
  r0Truncated: boolean;
  r0Dropped: number;
  r1Events: StreamEvent[];
  r1Truncated: boolean;
  r1Dropped: number;
  redactions: number;
  startedAt: string;
}

export interface RecorderHealth {
  enabled: boolean;
  active: boolean;
  storedCount: number;
  /** REPORT-267：环形裁剪/配额降级累计丢弃的 generation 数，
   * storedCount+trimmedCount=曾落盘全量；旧档无计数按 0 不猜。 */
  trimmedCount: number;
  storeError: string | null;
}

export class ReplayRecorder {
  private policy: RecordingPolicy;
  private store: StorageLike;
  private active: ActiveGeneration | null = null;
  private storeError: string | null = null;
  private trimmedMemory = 0;

  constructor(policy: RecordingPolicy = DEFAULT_RECORDING_POLICY, store?: StorageLike | null) {
    this.policy = { ...policy, phases: [...policy.phases] };
    this.store = resolveStore(store);
  }

  configure(policy: Partial<RecordingPolicy>): void {
    this.policy = { ...this.policy, ...policy, phases: [...(policy.phases ?? this.policy.phases)] };
  }

  /** 生效开关：编程式 policy.enabled，或浏览器 localStorage 显式开关键。 */
  isEnabled(): boolean {
    if (this.policy.enabled) return true;
    try {
      return this.store.getItem(REPLAY_RECORDING_ENABLED_KEY) === '1';
    } catch {
      return false;
    }
  }

  isEnabledForPhase(phase: string): boolean {
    return this.isEnabled() && this.policy.phases.includes(phase);
  }

  health(): RecorderHealth {
    const env = this.readEnvelope();
    return { enabled: this.isEnabled(), active: this.active !== null,
      storedCount: env.fixtures.length,
      trimmedCount: Math.max(env.trimmed, this.trimmedMemory),
      storeError: this.storeError };
  }

  /** 读落盘信封：夹具 + 裁剪累计。坏计数只剥计数不丢夹具。 */
  private readEnvelope(): { fixtures: RecordedGeneration[]; trimmed: number } {
    try {
      const text = this.store.getItem(REPLAY_RECORDING_KEY);
      if (!text) return { fixtures: [], trimmed: 0 };
      const parsed = JSON.parse(text) as { version?: number; fixtures?: unknown; trimmedFixtures?: unknown };
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.fixtures)) return { fixtures: [], trimmed: 0 };
      const trimmed = typeof parsed.trimmedFixtures === 'number'
        && Number.isFinite(parsed.trimmedFixtures) && parsed.trimmedFixtures > 0
        ? Math.floor(parsed.trimmedFixtures) : 0;
      return {
        fixtures: parsed.fixtures.filter((f): f is RecordedGeneration => !!f && typeof f === 'object' && 'generationId' in f),
        trimmed,
      };
    } catch {
      return { fixtures: [], trimmed: 0 };
    }
  }

  /** 一轮模型请求开始：phase 不在策略里（或录制关着）时静默不录，返回 false。 */
  beginGeneration(meta: GenerationMeta): boolean {
    if (!this.isEnabledForPhase(meta.phase)) {
      this.active = null;
      return false;
    }
    this.active = {
      meta,
      requestRaw: '',
      request: null,
      sendAttempts: 0,
      r0Frames: [],
      r0Truncated: false,
      r0Dropped: 0,
      r1Events: [],
      r1Truncated: false,
      r1Dropped: 0,
      redactions: 0,
      startedAt: new Date().toISOString(),
    };
    return true;
  }

  /** 记录一次实际发送的请求体原文（JSON 字符串）。400 重发时再调一次，取最后一次的原文。 */
  recordRequest(requestRaw: string, appVersion: string = APP_VERSION, protocolVersion: string = CORE_CONTRACT_VERSION): void {
    if (!this.active) return;
    const scrubbed = scrubSecrets(requestRaw);
    this.active.requestRaw = scrubbed.text;
    this.active.redactions += scrubbed.redactions;
    this.active.request = buildRecordedRequest(scrubbed.text, appVersion, protocolVersion);
    this.active.sendAttempts += 1;
  }

  /** R0：解码后的 SSE 逻辑数据帧（多行 JSON 合并）。 */
  recordSseFrame(line: string): void {
    if (!this.active) return;
    if (this.active.r0Frames.length >= MAX_RECORDED_FRAMES) {
      this.active.r0Truncated = true;
      this.active.r0Dropped++;
      return;
    }
    const scrubbed = scrubSecrets(line);
    this.active.r0Frames.push(scrubbed.text);
    this.active.redactions += scrubbed.redactions;
  }

  /** R1：分发给下游的统一内部流式事件原样。 */
  recordStreamEvent(ev: StreamEvent): void {
    if (!this.active) return;
    if (this.active.r1Events.length >= MAX_RECORDED_EVENTS) {
      this.active.r1Truncated = true;
      this.active.r1Dropped++;
      return;
    }
    // R1 与请求/R0/原文同口径脱敏：模型回显凭证形文本不许明文落 localStorage。
    const copy = { ...ev } as Record<string, unknown>;
    for (const k of ['text', 'args']) {
      if (typeof copy[k] === 'string') {
        const s = scrubSecrets(copy[k] as string);
        copy[k] = s.text;
        this.active.redactions += s.redactions;
      }
    }
    this.active.r1Events.push(copy as StreamEvent);
  }

  /**
   * R2：轮次结束，封存并落盘。返回封存后的 generation；当前没有在录的 generation 时返回 null。
   * 落盘是环形存储：只留最近 policy.maxFixtures 份，写失败不抛错（只记 storeError，游戏照常）。
   */
  /** 失败封存：HTTP 报错/长度/过滤/中止也落盘，outcome 明标；没有在录的 generation 返回 null。 */
  failGeneration(input: { rawText: string; finishReason: string | null; outcome: NonNullable<RecordedGeneration['outcome']> }): RecordedGeneration | null {
    return this.finishGeneration(input);
  }

  finishGeneration(input: { rawText: string; finishReason: string | null; outcome?: RecordedGeneration['outcome'] }): RecordedGeneration | null {
    const active = this.active;
    this.active = null;
    if (!active) return null;
    const scrubbed = scrubSecrets(input.rawText);
    const generation: RecordedGeneration = {
      fixtureVersion: 1,
      generationId: active.meta.generationId,
      requestId: active.meta.requestId,
      turnId: active.meta.turnId,
      phase: active.meta.phase,
      model: active.meta.model,
      ablation: active.meta.ablation,
      isE13: active.meta.isE13,
      requestRaw: active.requestRaw,
      request: active.request,
      sendAttempts: active.sendAttempts,
      r0Frames: active.r0Frames,
      r0Layer: RECORDING_LAYER_R0,
      r0Truncated: active.r0Truncated,
      ...(active.r0Dropped > 0 ? { r0Dropped: active.r0Dropped } : {}),
      r1Events: active.r1Events,
      r1Truncated: active.r1Truncated,
      ...(active.r1Dropped > 0 ? { r1Dropped: active.r1Dropped } : {}),
      rawText: scrubbed.text,
      finishReason: input.finishReason,
      outcome: input.outcome ?? 'ok',
      redactions: active.redactions + scrubbed.redactions,
      recordedAt: active.startedAt,
    };
    this.appendToRing(generation);
    return generation;
  }

  /** 读出环形存储里的全部 generation（最近的在最后）。解析失败返回 []。 */
  listRecent(): RecordedGeneration[] {
    return this.readEnvelope().fixtures;
  }

  /** 清空环形存储（测试/现场抓取后清理用）。 */
  clear(): void {
    try {
      this.store.removeItem(REPLAY_RECORDING_KEY);
      this.trimmedMemory = 0;
    } catch {
      this.storeError = 'clear failed';
    }
  }

  private appendToRing(generation: RecordedGeneration): void {
    const env = this.readEnvelope();
    const fixtures = [...env.fixtures, generation];
    const kept = fixtures.slice(-this.policy.maxFixtures);
    // REPORT-267：裁剪累计落档，shown+trimmed=曾落盘全量；
    // 无裁剪不带字段，落盘形状与旧版逐字一致。
    const trimmedTotal = Math.max(env.trimmed, this.trimmedMemory) + (fixtures.length - kept.length);
    const envelope = (list: RecordedGeneration[], trimmed: number) => JSON.stringify({
      version: 1, fixtures: list, ...(trimmed > 0 ? { trimmedFixtures: trimmed } : {}),
    });
    try {
      this.store.setItem(REPLAY_RECORDING_KEY, envelope(kept, trimmedTotal));
      this.trimmedMemory = trimmedTotal;
    } catch {
      // 配额满时只留最新一份再试一次；降级丢弃的旧夹具同样计入
      // trimmed，不静默。还失败就记错不抛（录制绝不能拦游戏）。
      const degradedTrimmed = Math.max(env.trimmed, this.trimmedMemory) + env.fixtures.length;
      try {
        this.store.setItem(REPLAY_RECORDING_KEY, envelope([generation], degradedTrimmed));
        this.trimmedMemory = degradedTrimmed;
      } catch (error) {
        this.storeError = error instanceof Error ? error.message : String(error);
      }
    }
  }
}

let shared: ReplayRecorder | null = null;

/** 全局唯一录制器：引擎与交互修复都从这里取，绝不各建一套。 */
export function getReplayRecorder(): ReplayRecorder {
  if (!shared) shared = new ReplayRecorder();
  return shared;
}

/** 配置全局录制器（策略 / 存储）。测试用：传一个内存 StorageLike 即可隔离。 */
export function configureReplayRecording(policy?: Partial<RecordingPolicy>, store?: StorageLike | null): ReplayRecorder {
  if (store) {
    shared = new ReplayRecorder({ ...DEFAULT_RECORDING_POLICY, ...policy }, store);
    return shared;
  }
  if (!shared) shared = new ReplayRecorder(policy ? { ...DEFAULT_RECORDING_POLICY, ...policy } : undefined);
  else if (policy) shared.configure(policy);
  return shared;
}
