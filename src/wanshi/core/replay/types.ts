// Module36-P1：录制—回放的类型定义（纯类型 + 常量，不碰浏览器 API、不调模型）。
import type { StreamEvent } from '../kernel/stream';
import type { AblationConfig } from '../ablationConfig';

/**
 * 录制策略——“仅录创角轮”是策略数据，不是创角专用模块：
 * 改 phases 就能录别的轮次（交易、记忆压缩、普通剧情），录制器本身不认识任何业务。
 */
export interface RecordingPolicy {
  /** 总开关。默认 false；浏览器里由 REPLAY_RECORDING_ENABLED_KEY='1' 显式开启，测试里由 configureReplayRecording 开。 */
  enabled: boolean;
  /** 只录这些阶段的轮次。默认 ['character']（创角）。 */
  phases: readonly string[];
  /** 环形存储最多保留的 generation 数。默认 5。 */
  maxFixtures: number;
}

export const DEFAULT_RECORDING_POLICY: RecordingPolicy = {
  enabled: false,
  phases: ['character'],
  maxFixtures: 5,
};

/** R0 录制层声明：录在“解码后的 SSE 逻辑数据帧”这一层（多行 JSON 合并为单行），未到原始字节层。 */
export const RECORDING_LAYER_R0 = 'sse-data-line' as const;

export interface GenerationMeta {
  /** 每次尝试一个新 reqId（engine.ts secureToken('R')），重试不复用。 */
  requestId: string;
  /** 与 requestId 相同：一次尝试即一轮的身份。 */
  turnId: string;
  /** `${requestId}:round-${round}`：一次尝试内每一圈（每一次模型请求）一个 generation。 */
  generationId: string;
  /** GameState.phase：'character' 即创角轮。 */
  phase: string;
  /** 实际请求的模型名。 */
  model: string;
  /**
   * 本轮实际生效的实验预设（AblationConfig 原样，即 TurnOptions.ablation 或 ABLATION_DEFAULT）。
   * 真实样本必须含它——E13 结论的复核就靠它（isE13 为真时本轮走 E13 早返分支）。
   */
  ablation: AblationConfig | null;
  /** isE13Ablation(ablation)：本轮是否走 E13 预设（minimal + settlement + noTools 等全条件判定）。 */
  isE13: boolean;
}

/** 一次实际发送的请求（任务书 §2 的字段清单）。 */
export interface RecordedRequest {
  model: string | null;
  /** body.messages 原样（实际发送的消息数组）。 */
  messages: unknown;
  /** body.tools 原样；无工具调用时为 null。 */
  tools: unknown;
  /** body.response_format；本项目当前不发该字段时记 null（明确记“未指定”，不是缺失）。 */
  responseFormat: unknown;
  parameters: {
    temperature: unknown;
    toolChoice: unknown;
    stream: unknown;
    streamOptions: unknown;
    reasoningEffort: unknown;
    maxTokens: unknown;
  };
  appVersion: string;
  protocolVersion: string;
}

/**
 * 一次 generation 的完整录制（请求 + R0/R1/R2）。
 * 引擎侧只产这个；夹具（manifest / parsed-result / observed-result / assertions）由 fixture.ts 组装。
 */
export interface RecordedGeneration {
  fixtureVersion: 1;
  generationId: string;
  requestId: string;
  turnId: string;
  phase: string;
  model: string;
  /** 本轮实际生效的实验预设（AblationConfig 原样）与 E13 判定。 */
  ablation: AblationConfig | null;
  isE13: boolean;
  /** 最终发送的请求体原文（payloadBody 的 JSON 字符串，一字不改；400 重发时取最后一次发送的）。 */
  requestRaw: string;
  /** 解析后的结构化请求；原文解析失败时为 null（原文仍在 requestRaw 里）。 */
  request: RecordedRequest | null;
  /** 同一 generation 内记录到的发送次数（400 重发改 stream_options 会再记一次）。 */
  sendAttempts: number;
  /** R0：收到的 SSE `data:` 逻辑帧（按收到顺序，含 `[DONE]`；多行 JSON 合并）。 */
  r0Frames: string[];
  r0Layer: typeof RECORDING_LAYER_R0;
  /** R0 帧数超上限被截断时为 true（P1 上限 5000 帧，正常一轮只有几十帧）。 */
  r0Truncated: boolean;
  /** REPORT-267：R0 超帽丢弃帧数（>0 才带；shown+丢弃=收到全量）。 */
  r0Dropped?: number;
  /** R1：分发过的统一内部流式事件（按分发顺序，与下游实际消费的事件逐个相同）。 */
  r1Events: StreamEvent[];
  /** R1 事件数超上限被截断时为 true（P1 上限 5000）。 */
  r1Truncated: boolean;
  /** REPORT-267：R1 超帽丢弃事件数（>0 才带）。 */
  r1Dropped?: number;
  /** R2：累积正文（onTextDelta 拼出的 raw 全文，解析前）。 */
  rawText: string;
  finishReason: string | null;
  /** 封存结局：ok=流读完封存；其余为失败封存（故障样本照样落盘，不再系统性丢失）。旧样本无此字段按 ok 读。 */
  outcome?: 'ok' | 'http-error' | 'length' | 'filtered' | 'aborted' | 'error';
  /** 脱敏替换次数（>0 说明原文里出现过凭证形文本，已替换为 [REDACTED]，见 recorder.scrubSecrets）。 */
  redactions: number;
  recordedAt: string;
}
