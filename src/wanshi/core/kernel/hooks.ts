// 批 B（v1.3.58）：Hook 层——显式检查点（DSH tools/pre-execute / tools/post-execute /
// tools/result 与 Codex orchestrator“先批、再选沙箱、再执行”的同步移植）。
// 检查点：PreToolUse / PostToolUse / Stop / PreCompact / PostCompact。
// PreToolUse 的决策是闭合的四种（DSH PreToolDecision）：allow / deny / cancel / ask。
// ask 只有 allowed-once 才继续；本游戏没有审批服务，ask 一律降级为 deny
//（APPROVAL_UNAVAILABLE），与 DSH serviceAsk“没有 ApprovalService 就降级为 deny”一致。
// 权限弹框不做。监听器抛错被 containment 吃掉（记一条 console.warn），不炸整轮。
// 注册即 effect：on* 返回取消订阅函数（DSH：register() 返回 disposer）。
// 单调否决：PreToolUse 里第一个非 undefined 的决策即定局，后面的监听器翻不回来；
// 守卫（TOOL_GUARDS）只在决策为 allow 时才求值，求值后的否决是终局——
// PostToolUse 可以替换否决的回执文本，但清不掉 denied 标记（否决本身不可逆）。
// PreCompact / PostCompact 本批只定检查点，不发事件，批 E（压缩记账）接线。

import type { ToolGuardDenial } from '../tools';

export type PreToolDecision =
  | { kind: 'allow' }
  | { kind: 'deny'; reason: string; info?: { name: string; code: ToolGuardDenial['code'] } }
  | { kind: 'cancel' }
  | { kind: 'ask'; reason?: string };

export type PostToolDecision =
  | { kind: 'accept'; content?: string }
  | { kind: 'block'; feedback: string; info?: { name: string; code: string } };

export interface ToolCallIdentity {
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly callId?: string;
  readonly genre?: string;
  readonly phase?: string;
}

export interface ToolCallOutcome {
  readonly receipt: string;
  readonly denied?: ToolGuardDenial;
  readonly invalidOutput: boolean;
}

export type PreToolUseListener = (call: ToolCallIdentity) => PreToolDecision | undefined;
export type PostToolUseListener = (call: ToolCallIdentity, outcome: ToolCallOutcome) => PostToolDecision | undefined;
export type StopListener = (info: { reason: string; saved: boolean }) => void;
export type CompactListener = (info: { phase: 'before' | 'after' }) => void;

export type Unsubscribe = () => void;

function contain(listenerName: string, fn: () => void): void {
  try {
    fn();
  } catch (err: unknown) {
    console.warn(`[hooks] ${listenerName} 监听器抛错，已吃掉：`, err);
  }
}

export class HookBus {
  private readonly preToolUseListeners: PreToolUseListener[] = [];
  private readonly postToolUseListeners: PostToolUseListener[] = [];
  private readonly stopListeners: StopListener[] = [];
  private readonly preCompactListeners: CompactListener[] = [];
  private readonly postCompactListeners: CompactListener[] = [];

  onPreToolUse(listener: PreToolUseListener): Unsubscribe {
    this.preToolUseListeners.push(listener);
    return () => {
      const i = this.preToolUseListeners.indexOf(listener);
      if (i >= 0) this.preToolUseListeners.splice(i, 1);
    };
  }

  onPostToolUse(listener: PostToolUseListener): Unsubscribe {
    this.postToolUseListeners.push(listener);
    return () => {
      const i = this.postToolUseListeners.indexOf(listener);
      if (i >= 0) this.postToolUseListeners.splice(i, 1);
    };
  }

  onStop(listener: StopListener): Unsubscribe {
    this.stopListeners.push(listener);
    return () => {
      const i = this.stopListeners.indexOf(listener);
      if (i >= 0) this.stopListeners.splice(i, 1);
    };
  }

  onPreCompact(listener: CompactListener): Unsubscribe {
    this.preCompactListeners.push(listener);
    return () => {
      const i = this.preCompactListeners.indexOf(listener);
      if (i >= 0) this.preCompactListeners.splice(i, 1);
    };
  }

  onPostCompact(listener: CompactListener): Unsubscribe {
    this.postCompactListeners.push(listener);
    return () => {
      const i = this.postCompactListeners.indexOf(listener);
      if (i >= 0) this.postCompactListeners.splice(i, 1);
    };
  }

  /** PreToolUse 瀑布：第一个非 undefined 的决策即定局；全放行则 allow。 */
  runPreToolUse(call: ToolCallIdentity): PreToolDecision {
    for (const listener of [...this.preToolUseListeners]) {
      let decision: PreToolDecision | undefined;
      try {
        decision = listener(call);
      } catch (err: unknown) {
        console.warn('[hooks] PreToolUse 监听器抛错，已吃掉：', err);
        continue;
      }
      if (decision !== undefined) return decision;
    }
    return { kind: 'allow' };
  }

  /** PostToolUse 瀑布：第一个非 undefined 的决策即定局；全放行则 accept（不替换）。 */
  runPostToolUse(call: ToolCallIdentity, outcome: ToolCallOutcome): PostToolDecision {
    for (const listener of [...this.postToolUseListeners]) {
      let decision: PostToolDecision | undefined;
      try {
        decision = listener(call, outcome);
      } catch (err: unknown) {
        console.warn('[hooks] PostToolUse 监听器抛错，已吃掉：', err);
        continue;
      }
      if (decision !== undefined) return decision;
    }
    return { kind: 'accept' };
  }

  emitStop(info: { reason: string; saved: boolean }): void {
    for (const listener of [...this.stopListeners]) contain('Stop', () => listener(info));
  }

  emitPreCompact(info: { phase: 'before' | 'after' }): void {
    for (const listener of [...this.preCompactListeners]) contain('PreCompact', () => listener(info));
  }

  emitPostCompact(info: { phase: 'before' | 'after' }): void {
    for (const listener of [...this.postCompactListeners]) contain('PostCompact', () => listener(info));
  }
}

export function createHookBus(): HookBus {
  return new HookBus();
}
