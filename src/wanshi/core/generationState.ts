/**
 * FIS-04：生成状态映射模块
 *
 * 职责：将引擎底层事件（onStatus/onPhase/onPlanChange/sessionLog）映射为
 * 玩家可感知的生成状态，驱动 UI 展示与操作语义。
 *
 * 设计原则：
 * - 状态由真实运行时事件驱动，不虚构进度
 * - 暂停/停止/发送/继续语义独立不混淆
 * - 未提交内容与已确定历史明确区分
 * - 失败保留原输入可重试
 */

import type { PlanSnapshot } from './kernel/plan';

/**
 * 玩家可感知的生成状态（八种）
 */
export type GenerationState =
  | { kind: 'idle' } // 空闲，可发送新输入
  | { kind: 'preparing'; phase: 'read' | 'think' | 'write' } // 准备请求（可取消草稿）
  | { kind: 'waiting-model' } // 等待模型响应（可查图鉴/读历史）
  | { kind: 'generating-prose'; canPause: boolean; canStop: boolean } // 生成正文（可读/暂停/停止）
  | { kind: 'calling-tools'; tool: string; index: number; total: number } // 调用工具（显示进度）
  | { kind: 'settling'; step: string } // 结算状态（显示真实步骤）
  | { kind: 'saving' } // 保存中（onDone 未 resolve）
  | { kind: 'failed'; reason: string; retryable: boolean; originalInput: string } // 失败（可重试）
  | { kind: 'network-interrupted'; receivedContent: string; originalInput: string }; // 网络中断

/**
 * 暂停能力（区分展示暂停与请求暂停）
 */
export type PauseCapability =
  | { kind: 'not-paused'; canPause: boolean; reason?: string } // 未暂停（可暂停/供应商不支持）
  | { kind: 'paused'; canResume: boolean }; // 已暂停（可继续）

/**
 * 停止能力（整轮停止 vs 只停工具）
 */
export type StopCapability =
  | { kind: 'can-stop-all' } // 可整轮停止
  | { kind: 'can-stop-tools'; alreadyStopped: boolean } // 可只停工具（工具在途）
  | { kind: 'cannot-stop' }; // 不可停止

/**
 * 未提交标记（停止后显示但未正式提交的内容）
 */
export interface UncommittedMark {
  messageIndex: number; // 未提交消息在 messages 中的位置
  label: string; // 标记文案（如「未定稿」）
}

/**
 * 生成控制器接口（供 UI 调用）
 */
export interface GenerationController {
  /** 当前生成状态 */
  readonly state: GenerationState;
  /** 暂停能力 */
  readonly pauseCapability: PauseCapability;
  /** 停止能力 */
  readonly stopCapability: StopCapability;
  /** 未提交标记 */
  readonly uncommittedMarks: readonly UncommittedMark[];

  /** 暂停（供应商支持时有效） */
  pause(): void;
  /** 继续（已暂停时有效） */
  resume(): void;
  /** 停止整轮 */
  stopAll(): void;
  /** 只停工具（工具在途时有效） */
  stopToolsOnly(): boolean;
}

/**
 * 引擎状态快照（映射输入）
 */
export interface EngineSnapshot {
  streaming: boolean;
  paused: boolean;
  transport: 'running' | 'paused' | 'idle';
  phase: 'read' | 'think' | 'write' | null;
  plan: PlanSnapshot | null;
  toolsInFlight: boolean;
  saving: boolean; // turnCompletion 存在
  lastError: { text: string; retryable: boolean; input: string } | null;
}

/**
 * 状态映射器：引擎快照 → 生成状态
 */
export function mapGenerationState(snapshot: EngineSnapshot): GenerationState {
  // 保存中优先（onDone 未 resolve）
  if (snapshot.saving) {
    return { kind: 'saving' };
  }

  // 失败状态
  if (snapshot.lastError) {
    return {
      kind: 'failed',
      reason: snapshot.lastError.text,
      retryable: snapshot.lastError.retryable,
      originalInput: snapshot.lastError.input,
    };
  }

  // 空闲
  if (!snapshot.streaming) {
    return { kind: 'idle' };
  }

  // 生成中：按 phase + plan 细分
  const { phase, plan } = snapshot;

  // 准备阶段（read/think/write 但无 plan 或 plan 未开始采样）
  if (phase && (!plan || plan.items.every(item => item.status === 'pending'))) {
    return { kind: 'preparing', phase };
  }

  // 等待模型（请求已发、尚未收到响应）
  const inProgress = plan?.items.find(item => item.status === 'in_progress');
  if (inProgress?.id === 'prose' && phase === 'write') {
    // prose 进行中 + write 阶段 = 等待首 token
    return { kind: 'waiting-model' };
  }

  // 调用工具（plan 中有工具项 in_progress 或最近完成的是工具）
  const allToolItems = plan?.items.filter(item => item.id.startsWith('tool:')) ?? [];
  if (allToolItems.length > 0 && snapshot.toolsInFlight) {
    const currentTool = allToolItems.find(item => item.status === 'in_progress');
    if (currentTool) {
      const toolName = currentTool.id.replace('tool:', '');
      const completed = allToolItems.filter(item => item.status === 'complete').length;
      return {
        kind: 'calling-tools',
        tool: toolName,
        index: completed + 1,
        total: allToolItems.length,
      };
    }
  }

  // 结算状态（save 项 in_progress）
  const saveItem = plan?.items.find(item => item.id === 'save');
  if (saveItem?.status === 'in_progress') {
    return { kind: 'settling', step: '结算状态' };
  }

  // 生成正文（默认：streaming + 非上述特殊状态）
  return {
    kind: 'generating-prose',
    canPause: true, // 供应商能力检测留给调用方
    canStop: true,
  };
}

/**
 * 暂停能力映射
 */
export function mapPauseCapability(
  snapshot: EngineSnapshot,
  providerSupportsPause: boolean,
): PauseCapability {
  if (!snapshot.streaming) {
    return { kind: 'not-paused', canPause: false };
  }

  if (snapshot.paused) {
    return { kind: 'paused', canResume: true };
  }

  if (!providerSupportsPause) {
    return {
      kind: 'not-paused',
      canPause: false,
      reason: '当前接口不支持暂停',
    };
  }

  return { kind: 'not-paused', canPause: true };
}

/**
 * 停止能力映射
 */
export function mapStopCapability(snapshot: EngineSnapshot): StopCapability {
  if (!snapshot.streaming) {
    return { kind: 'cannot-stop' };
  }

  // 工具在途时可选择只停工具
  if (snapshot.toolsInFlight) {
    return { kind: 'can-stop-tools', alreadyStopped: false };
  }

  return { kind: 'can-stop-all' };
}

/**
 * 创建生成控制器
 */
export function createGenerationController(
  getSnapshot: () => EngineSnapshot,
  engine: {
    pause(): void;
    resume(): void;
    stop(): void;
    stopTools(): boolean;
  },
  providerSupportsPause: boolean,
): GenerationController {
  return {
    get state() {
      return mapGenerationState(getSnapshot());
    },
    get pauseCapability() {
      return mapPauseCapability(getSnapshot(), providerSupportsPause);
    },
    get stopCapability() {
      return mapStopCapability(getSnapshot());
    },
    get uncommittedMarks() {
      // 未提交标记由 UI 层根据 runningTurn 状态维护
      // 此处返回空数组，实际实现在 App.vue
      return [];
    },
    pause() {
      engine.pause();
    },
    resume() {
      engine.resume();
    },
    stopAll() {
      engine.stop();
    },
    stopToolsOnly() {
      return engine.stopTools();
    },
  };
}
