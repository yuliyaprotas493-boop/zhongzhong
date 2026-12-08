// Agent 内核批 G（v1.3.63）：流式事件分层。
// 移植自 OpenAI Codex（Apache-2.0）：codex-rs/codex-api/src/sse/responses.rs 的
// ResponseEvent（OutputItemDone / Completed）与 core/src/client.rs 的 end_turn 判定。
// 只借“事件分层”的形：文本 delta / 工具参数 delta / 完成是同一种事件的不同变体，
// 收成统一内部事件枚举再分发给 UI；工具调用项一完成（OutputItemDone）就可以先执行，
// 不必等整轮流结束。“边流边调注册”不借——注册工具仍等正文写完再调（绽 2026-12-01 定）。
// 本文件是核心层纯逻辑，不碰浏览器 API。

/**
 * 统一内部流式事件（Codex ResponseEvent 的 TS 版）：
 * - text-delta：正文增量（OutputTextDelta）；
 * - reasoning-delta：思考增量（reasoning_content）；
 * - tool-arg-delta：工具参数增量（ToolCallInputDelta），按序号拼；
 * - tool-call-done：某个工具调用项已拼完（OutputItemDone），可先执行；
 * - completed：流已结束（Completed），endTurn 是模型“说完了”的信号，只作提示。
 */
export type StreamEvent =
  | { kind: 'text-delta'; text: string }
  | { kind: 'reasoning-delta'; text: string }
  | { kind: 'tool-arg-delta'; index: number; id?: string; name?: string; args?: string }
  | { kind: 'tool-call-done'; index: number; id?: string; name: string; args: string }
  | { kind: 'completed'; endTurn: boolean; finishReason: string | null };

export interface StreamEventHandlers {
  onTextDelta?(text: string): void;
  onReasoningDelta?(text: string): void;
  onToolArgDelta?(delta: { index: number; id?: string; name?: string; args?: string }): void;
  onToolCallDone?(call: { index: number; id?: string; name: string; args: string }): void;
  onCompleted?(info: { endTurn: boolean; finishReason: string | null }): void;
}

/** 统一分发：一个入口，按 kind 路由到各 handler；没配的 handler 静默跳过。 */
export function createStreamDispatcher(handlers: StreamEventHandlers): { emit(ev: StreamEvent): void } {
  return {
    emit(ev: StreamEvent): void {
      switch (ev.kind) {
        case 'text-delta': handlers.onTextDelta?.(ev.text); break;
        case 'reasoning-delta': handlers.onReasoningDelta?.(ev.text); break;
        case 'tool-arg-delta': handlers.onToolArgDelta?.(ev); break;
        case 'tool-call-done': handlers.onToolCallDone?.(ev); break;
        case 'completed': handlers.onCompleted?.(ev); break;
      }
    },
  };
}

/**
 * 工具调用累积器：把逐片拼的工具参数攒成完整调用。
 * 调用项完成只认“参数已拼完”，不认模型说没说完：
 * - 新序号开始 → 之前序号的调用已拼完，产出 tool-call-done；
 * - 流结束时 finish() 刷出剩余调用（按序号）。
 * 无名字的调用不产出（与旧 tcMap 的 filter(t => t.name) 同口径）。
 */
export class ToolCallAccumulator {
  private readonly calls = new Map<number, { id?: string; name: string; args: string }>();
  private readonly done = new Set<number>();

  /** 喂一片工具参数 delta；返回本次因此完成的调用（新序号开始时，前面的调用完成）。 */
  add(delta: { index: number; id?: string; name?: string; args?: string }): StreamEvent[] {
    const out: StreamEvent[] = [];
    // 新序号开始 → 之前所有未完成的调用都已拼完（按序号连续发参数片）。
    for (const [idx, call] of [...this.calls].sort((a, b) => a[0] - b[0])) {
      if (idx < delta.index && !this.done.has(idx) && call.name) {
        this.done.add(idx);
        out.push({ kind: 'tool-call-done', index: idx, id: call.id, name: call.name, args: call.args });
      }
    }
    const cur = this.calls.get(delta.index) ?? { name: '', args: '' };
    if (delta.id) cur.id = delta.id;
    if (delta.name) cur.name += delta.name;
    if (delta.args) cur.args += delta.args;
    this.calls.set(delta.index, cur);
    return out;
  }

  /** 流结束时刷出所有未完成的调用（按序号）。 */
  finish(): StreamEvent[] {
    const out: StreamEvent[] = [];
    for (const [idx, call] of [...this.calls].sort((a, b) => a[0] - b[0])) {
      if (!this.done.has(idx) && call.name) {
        this.done.add(idx);
        out.push({ kind: 'tool-call-done', index: idx, id: call.id, name: call.name, args: call.args });
      }
    }
    return out;
  }

  /** 已攒的调用（按序号），供流后批量核对。 */
  get completedCalls(): { index: number; id?: string; name: string; args: string }[] {
    return [...this.calls].sort((a, b) => a[0] - b[0])
      .filter(([, c]) => c.name)
      .map(([index, c]) => ({ index, id: c.id, name: c.name, args: c.args }));
  }
}

/**
 * 收尾双重判定（Codex Completed.end_turn 的教训）：
 * “模型说没说完”是提示信号，不是唯一依据；收尾只看两样——
 * 本轮有没有最终答案（正文），有没有待执行工具。
 * - 有待执行工具 → 先跑工具，不管模型说没说完；
 * - 没有待执行工具、有最终答案 → 收尾；
 * - 两样都没有 → 报错（接口未返回正文）。
 * endTurn 只进判定入参作信号记录，不参与判定本身。
 */
export function decideEndTurn(input: { endTurn: boolean; hasFinalAnswer: boolean; hasPendingTools: boolean }): 'end' | 'run-tools' | 'error-no-answer' {
  if (input.hasPendingTools) return 'run-tools';
  if (input.hasFinalAnswer) return 'end';
  return 'error-no-answer';
}
