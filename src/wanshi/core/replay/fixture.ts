// Module36-P1：夹具——把一次录制组装成任务书 §5 的样本结构（纯函数，无 IO）。
import type { StoredCompositionReceipt } from '../../genui/isolation/replay';
import type { AblationConfig } from '../ablationConfig';
import type { RecordedGeneration } from './types';

export interface FixtureEnvironment {
  appVersion: string;
  protocolVersion: string;
  model: string;
  recordingLayerR0: string;
  /** 本轮实际生效的实验预设（AblationConfig 原样）与 E13 判定——真实样本复核 E13 结论的依据。 */
  ablation: AblationConfig | null;
  isE13: boolean;
}

export interface FixtureInitialState {
  genre: string;
  mechanism: string | null;
  phase: string;
  messageCount: number;
  hasCharacter: boolean;
}

/** 任务书 §5 的夹具结构。source 必须诚实：'mock' 是 mock 模型服务驱动的证明样本，'field' 是真机现场抓的。 */
export interface ReplayFixture {
  fixtureVersion: 1;
  fixtureId: string;
  source: 'mock' | 'field';
  createdAt: string;
  environment: FixtureEnvironment;
  initialState: FixtureInitialState;
  generation: RecordedGeneration;
  /** 回放解析结果（replayStream 的 blocks + composition）。null 表示尚未解析。 */
  parsedResult: { blocks: unknown; composition: unknown } | null;
  /**
   * 现场实际结果：真实跑这一轮时观察到的东西（raw 全文、finishReason、当时界面上到底出了什么）。
   * 与 parsedResult 分开——parsedResult 是“离线重算应该得到什么”，observedResult 是“当时实际发生了什么”。
   */
  observedResult: { rawText: string; finishReason: string | null; note: string } | null;
  assertions: Array<{ id: string; description: string; expected: string }>;
  /** GenUI 回执（已提交表单的房间状态快照），与响应回放分层组合；无已提交选择时为空数组。 */
  receipts: StoredCompositionReceipt[];
}

export function buildFixture(input: {
  fixtureId: string;
  source: 'mock' | 'field';
  generation: RecordedGeneration;
  initialState: FixtureInitialState;
  parsedResult?: ReplayFixture['parsedResult'];
  observedResult?: ReplayFixture['observedResult'];
  assertions?: ReplayFixture['assertions'];
  receipts?: StoredCompositionReceipt[];
}): ReplayFixture {
  return {
    fixtureVersion: 1,
    fixtureId: input.fixtureId,
    source: input.source,
    createdAt: new Date().toISOString(),
    environment: {
      appVersion: input.generation.request?.appVersion ?? 'unknown',
      protocolVersion: input.generation.request?.protocolVersion ?? 'unknown',
      model: input.generation.model,
      recordingLayerR0: input.generation.r0Layer,
      ablation: input.generation.ablation,
      isE13: input.generation.isE13,
    },
    initialState: input.initialState,
    generation: input.generation,
    parsedResult: input.parsedResult ?? null,
    observedResult: input.observedResult ?? null,
    assertions: input.assertions ?? [],
    receipts: input.receipts ?? [],
  };
}

/** 结构校验：只做字段存在性与类型检查，不重新解释业务语义。 */
export function validateFixture(value: unknown): { ok: true; fixture: ReplayFixture } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!value || typeof value !== 'object') return { ok: false, errors: ['fixture must be an object'] };
  const f = value as Record<string, unknown>;
  if (f.fixtureVersion !== 1) errors.push('fixtureVersion must be 1');
  if (typeof f.fixtureId !== 'string' || !f.fixtureId) errors.push('fixtureId must be a non-empty string');
  if (f.source !== 'mock' && f.source !== 'field') errors.push('source must be mock or field');
  if (typeof f.createdAt !== 'string' || !f.createdAt) errors.push('createdAt must be an ISO string');
  const g = f.generation as Record<string, unknown> | null;
  if (!g || typeof g !== 'object') errors.push('generation is required');
  else {
    if (typeof g.requestRaw !== 'string' || !g.requestRaw) errors.push('generation.requestRaw must be a non-empty string');
    if (!Array.isArray(g.r0Frames)) errors.push('generation.r0Frames must be an array');
    if (!Array.isArray(g.r1Events)) errors.push('generation.r1Events must be an array');
    if (typeof g.rawText !== 'string') errors.push('generation.rawText must be a string');
    if (typeof g.generationId !== 'string' || !g.generationId) errors.push('generation.generationId must be a non-empty string');
    if (g.r0Truncated === true || g.r1Truncated === true) errors.push('generation is truncated (incomplete sample)');
    if (g.outcome !== undefined && g.outcome !== 'ok') errors.push(`generation outcome is ${String(g.outcome)} (failed sample, not a complete response)`);
  }
  const env = f.environment as Record<string, unknown> | null;
  if (!env || typeof env !== 'object' || typeof env.model !== 'string') errors.push('environment.model is required');
  const init = f.initialState as Record<string, unknown> | null;
  if (!init || typeof init !== 'object' || typeof init.phase !== 'string') errors.push('initialState.phase is required');
  if (!Array.isArray(f.assertions)) errors.push('assertions must be an array');
  if (!Array.isArray(f.receipts)) errors.push('receipts must be an array');
  return errors.length ? { ok: false, errors } : { ok: true, fixture: value as ReplayFixture };
}

/**
 * 序列化成任务书 §5 的 8 文件布局（文件名 → 内容）。
 * stream-events.jsonl：每行一个事件，先 R0（layer r0，frame 原文），后 R1（layer r1，event 原样），各按收到顺序。
 */
export function serializeFixtureDir(fixture: ReplayFixture): Record<string, string> {
  const g = fixture.generation;
  const manifest = {
    fixtureVersion: fixture.fixtureVersion,
    fixtureId: fixture.fixtureId,
    source: fixture.source,
    createdAt: fixture.createdAt,
    environment: fixture.environment,
    layerNote: {
      r0: `录在 ${g.r0Layer} 层（解码后 SSE 行），非原始网络字节`,
      r1: 'dispatchStream 分发的统一内部流式事件原样',
      r2: '轮次结束时累积的 raw 全文（解析前）',
    },
    counts: { r0Frames: g.r0Frames.length, r1Events: g.r1Events.length, sendAttempts: g.sendAttempts, redactions: g.redactions },
  };
  const streamEvents = [
    ...g.r0Frames.map((frame) => JSON.stringify({ layer: 'r0', frame })),
    ...g.r1Events.map((event) => JSON.stringify({ layer: 'r1', event })),
  ].join('\n');
  return {
    'manifest.json': JSON.stringify(manifest, null, 2) + '\n',
    'initial-state.json': JSON.stringify(fixture.initialState, null, 2) + '\n',
    'request.json': JSON.stringify({
      generationId: g.generationId,
      requestId: g.requestId,
      turnId: g.turnId,
      phase: g.phase,
      model: g.model,
      request: g.request,
      requestRaw: g.requestRaw,
      sendAttempts: g.sendAttempts,
    }, null, 2) + '\n',
    'response-raw.txt': g.rawText,
    'stream-events.jsonl': streamEvents ? streamEvents + '\n' : '',
    'parsed-result.json': JSON.stringify(fixture.parsedResult, null, 2) + '\n',
    'observed-result.json': JSON.stringify(fixture.observedResult, null, 2) + '\n',
    'assertions.json': JSON.stringify(fixture.assertions, null, 2) + '\n',
  };
}

export function fixtureSummary(fixture: ReplayFixture): string {
  const g = fixture.generation;
  return `${fixture.fixtureId} [${fixture.source}] phase=${g.phase} model=${g.model} isE13=${g.isE13} ` +
    `r0=${g.r0Frames.length}帧 r1=${g.r1Events.length}事件 raw=${g.rawText.length}字 ` +
    `finish=${g.finishReason ?? 'null'} redactions=${g.redactions} sendAttempts=${g.sendAttempts}`;
}
