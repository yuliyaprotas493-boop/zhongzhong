// 批 B（v1.3.58）：执行管线——pre → execute → post 三段（DSH
// packages/core/tools/src/pipeline.ts 的同步移植；Codex orchestrator
// “先批、再选沙箱、再执行”的决策形状）。
//
// pre：本圈清单核对（v1.3.68：清单里没有的，注册表里有且本阶段允许就自动加载、当圈执行，
//   不用先搜；未注册的、本阶段不提供的仍打回）→ PreToolUse 瀑布（allow/deny/cancel/ask）→ 守卫（只在 allow
//   时求值；否决走 post-result，仍过 PostToolUse，不是 final-result）。
// execute：环绕分派（指标 + 超时按现有单圈预算走，不另设；不自动重试——
//   失败的工具把错误回执交给模型，由模型下一圈自行决定，不在本层悄悄重调）。
// post：PostToolUse 瀑布（accept / block，二选一替换内容）；内置回执截断
//   （超大回执只取预览 + 指针，不整段塞进预算）。
// result：只观察、冻结；观察者抛错被 containment 吃掉，不炸整轮。
//
// ask 只借形状：本游戏没有审批服务，ask 一律降级为 deny（APPROVAL_UNAVAILABLE）。
// OS 沙箱本身不搬；“升级重试要重新批”的形状在本层体现为：工具失败后想换更大权限
// 重试，不自动重试，等模型下一圈再调（那一圈重新过 pre）。
//
// 同步版：本游戏的工具处理函数全是同步的，管线保持同步，engine.ts 不用改成 await。
// 守卫与处理函数由调用方注入（tools.ts 的 guardTool / runToolBody），
// 管线本身不 import tools.ts（避免循环依赖）；注册表只读。

import { createHookBus, type HookBus, type PostToolDecision, type ToolCallIdentity, type ToolCallOutcome } from './hooks';
import { RepeatToolReminder } from './repeatToolReminder';
import { toolRegistry, genreScopeKey, genreTools, readImageCfg, type ImageConfig } from './toolRegistry';
import { getGenre, isXianxia, type GenreId } from '../../text/genres';
import { BUDGET_LIMITS } from '../requestBudget';
import { EVENT_INJECT_MAX_CHARS } from '../eventLog';
import type { GameState } from '../../types';
import type { ToolGuardDenial } from '../tools';

/** 回执截断阈值：沿用现有字数档口径——最小一档 35k。单条回执超过整轮最小预算，
// 必然是病态回执（最长的合法回执是“导演合同参考手册”约 2 万字），才截断。 */
export const TOOL_RECEIPT_TRUNCATE_AT = BUDGET_LIMITS['35k'];
/** 截断后留给模型的预览长度：沿用现有单条注入上限（EVENT_INJECT_MAX_CHARS）。 */
export const TOOL_RECEIPT_PREVIEW_CHARS = EVENT_INJECT_MAX_CHARS;

export interface ToolExecutionInput {
  readonly state: GameState;
  readonly name: string;
  readonly args: unknown;
  readonly callId?: string;
  readonly loadedNames?: Set<string>;
  readonly allowedNames?: ReadonlySet<string>;
}

export interface PipelineToolResult {
  /** 给模型的回执文本（可能被 PostToolUse 替换、被截断）。 */
  readonly receipt: string;
  /** 守卫或 PreToolUse 否决（终局；PostToolUse 可以替换回执文本，但清不掉它）。 */
  readonly denied?: ToolGuardDenial;
  /** 输出契约失败（写工具回执不合约、读工具返回不合约、题材不提供此工具）。 */
  readonly invalidOutput: boolean;
  /** 写工具草稿已 commit 进状态（handler 业务打回/cancel/denied 为 false）；
   * 工具参数落盘只认这个标记，不靠 denied/invalid 反推。 */
  readonly committed: boolean;
  /** PreToolUse 决策为 cancel（调用被取消，未执行；本游戏暂无监听器返回 cancel）。 */
  readonly cancelled: boolean;
  /** PostToolUse 拦下（结果改成纠错 feedback；已提交的状态不受影响）。 */
  readonly blocked: boolean;
  /** 回执被截断（预览 + 指针进了预算；工具实际返回值与已提交的状态不变）。 */
  readonly truncated: boolean;
  /** 执行耗时毫秒（execute 段，不含 pre/post）。 */
  readonly ms: number;
  /** v1.3.93 第 6 项：重复调用提醒（只提醒不否决，挂在结果后面的附加上下文）。 */
  readonly reminder?: string;
  /** v1.3.93 第 11 项：工具体 deferContext 留下的话（调用顺序，只在结果之后追加）。 */
  readonly deferredContexts: readonly string[];
  /** v1.3.93 第 11 项：成功结果 concludeTurn，本轮到此为止（失败结果上不生效）。 */
  readonly concludesTurn: boolean;
  /** W-C1-W2C-A：处理函数交出的随机抽取结果（目前只有 opening_draw 的 RandomOutcome），
   * 供调用方拼 random.commit 批；工具层只带出、不提交。 */
  readonly outcomes?: readonly unknown[];
}

/** DSH ToolRunContext 的同步版：工具体执行时手里的上下文（v1.3.93，第 11 项）。
deferContext 把一句话随本次结果带到下一请求；concludeTurn 让成功结果到此为止。
失败结果上 concludeTurn 不生效（管线只在成功时认）；defer 的话失败结果上也保留
（DSH：additionalContexts 在失败结果上同样存在）。 */
export interface ToolRunContext {
  deferContext(text: string): void;
  concludeTurn(): void;
}

/** 建一次执行的运行上下文：deferredContexts 是活数组（执行完直接读），
isConcluded 读收尾标记。 */
export function createToolRunContext(): { ctx: ToolRunContext; deferredContexts: string[]; isConcluded: () => boolean } {
  const deferredContexts: string[] = [];
  let concluded = false;
  return {
    ctx: {
      deferContext(text: string): void {
        if (typeof text === 'string' && text.trim()) deferredContexts.push(text);
      },
      concludeTurn(): void {
        concluded = true;
      },
    },
    deferredContexts,
    isConcluded: () => concluded,
  };
}

/** 守卫函数（tools.ts 的 guardTool）：只否决、不许可；返回 undefined 即放行。 */
export type ToolGuardFn = (name: string, args: unknown, imageConfig: ImageConfig | null, genre: GenreId) => ToolGuardDenial | undefined;

/** 处理函数（tools.ts 的 runToolBody）：草稿 → 处理函数 → 回执契约校验 → commit。
// 抛错直接往上抛（engine 的 catch 会把它变成“工具参数解析失败”，与原来一致）。
// toolCtx 是本次执行的运行上下文（v1.3.93，第 11 项）：处理函数经它调 deferContext /
// concludeTurn；管线执行完直接从 toolCtx 读（DSH：标记与附加上下文都挂在执行上，
// 不走返回值）。runToolBody 直接调时也返回同一份（见 tools.ts 的 done），供直接调用方读。 */
export type ToolDispatcher = (input: {
  readonly state: GameState;
  readonly name: string;
  readonly args: unknown;
  readonly loadedNames?: Set<string>;
  readonly toolCtx: ToolRunContext;
}) => { receipt: string; invalidOutput: boolean; committed?: boolean; outcomes?: readonly unknown[] };

/** v1.3.68 自动加载判定：ok＝注册表里有且本阶段允许（当圈执行）；unknown＝未注册
// （含 hidden 机制工具）；phase-denied＝注册了但本阶段不提供。由调用方注入（tools.ts）。 */
export type AutoLoadDecision = 'ok' | 'unknown' | 'phase-denied';
export type AutoLoadFn = (name: string, genre: GenreId, phase: GameState['phase']) => AutoLoadDecision;

export interface ToolPipeline {
  readonly bus: HookBus;
  run(input: ToolExecutionInput): PipelineToolResult;
  /** v1.3.93 第 6 项：用户插话 / 新一轮尝试开始，重复链清掉（DSH agent/pre-step 口径）。 */
  resetRepeatReminder(): void;
}

function denialReceipt(denial: ToolGuardDenial): string {
  return `${denial.reason}\n${JSON.stringify(denial)}`;
}

function truncateReceipt(receipt: string): { text: string; truncated: boolean } {
  if (receipt.length <= TOOL_RECEIPT_TRUNCATE_AT) return { text: receipt, truncated: false };
  const preview = receipt.slice(0, TOOL_RECEIPT_PREVIEW_CHARS);
  return {
    text: preview + `\n…（回执共 ${receipt.length} 字，已截断，只取前 ${TOOL_RECEIPT_PREVIEW_CHARS} 字；写入的状态已按完整回执结算）`,
    truncated: true,
  };
}

export function createToolPipeline(opts: {
  bus?: HookBus;
  guard: ToolGuardFn;
  dispatch: ToolDispatcher;
  autoLoad?: AutoLoadFn;
  /** v1.3.93 第 6 项：重复提醒跟踪器（不传时管线自建一个；引擎传自己的以便每轮重置）。 */
  repeatReminder?: RepeatToolReminder;
}): ToolPipeline {
  const bus = opts.bus ?? createHookBus();
  const { guard, dispatch, autoLoad } = opts;
  const repeatReminder = opts.repeatReminder ?? new RepeatToolReminder();

  /** v1.3.93 第 6 项：外层观察（DSH tools/post-execute 口径）——每一次模型直接调用都计一次，
  否决过的也计（hammer 被否决的调用正是最值得提醒的循环）；只返回提醒文本，从不拦调用。 */
  function run(input: ToolExecutionInput): PipelineToolResult {
    const result = runInner(input);
    const reminder = repeatReminder.observe(input.name, input.args);
    return reminder === null ? result : Object.freeze({ ...result, reminder });
  }

  function resetRepeatReminder(): void {
    repeatReminder.reset();
  }

  function runInner(input: ToolExecutionInput): PipelineToolResult {
    const { state, name, args } = input;
    const genre = getGenre(state.genre).id;
    const call: ToolCallIdentity = {
      name,
      args: (args && typeof args === 'object' && !Array.isArray(args)) ? args as Readonly<Record<string, unknown>> : {},
      ...(input.callId !== undefined ? { callId: input.callId } : {}),
      genre,
      phase: state.phase,
    };
    const finish = (outcome: ToolCallOutcome & { cancelled?: boolean; blocked?: boolean }): PipelineToolResult => {
      // result 段：只观察、冻结。PostToolUse 的决策已在 post 段算完，这里不再改结果。
      return Object.freeze({
        receipt: outcome.receipt,
        ...(outcome.denied !== undefined ? { denied: outcome.denied } : {}),
        invalidOutput: outcome.invalidOutput,
        committed: false,
        cancelled: outcome.cancelled ?? false,
        blocked: outcome.blocked ?? false,
        truncated: false,
        ms: 0,
        deferredContexts: [],
        concludesTurn: false,
      });
    };

    // —— pre 段：题材检查（执行器层面的拒绝，final-result，不进 post） ——
    if (!isXianxia(genre) && !genreTools.has(name)) {
      return finish({ receipt: '本局题材不提供此工具。', invalidOutput: true });
    }
    // —— pre 段：本圈清单核对（Stage 2 第一批：只执行本圈发给模型的工具） ——
    // v1.3.68：不用先搜，直接调——名字不在本圈清单里时，系统自动加载：注册表里有、
    // 本阶段允许，就写进 loadedNames（后续圈次请求里带上）、当圈直接执行；未注册的、
    // 本阶段不提供的，仍打回（阶段权限照旧）。
    if (input.allowedNames && !input.allowedNames.has(name)) {
      const decision = autoLoad?.(name, genre, state.phase);
      if (decision === 'ok') {
        input.loadedNames?.add(name);
      } else {
        const reason = decision === 'phase-denied'
          ? '本阶段不提供此工具：' + name + '。'
          : '未知工具：' + name + '，请核对工具名称。';
        const denial: ToolGuardDenial = { name, code: 'UNKNOWN_TOOL', reason };
        return post({ receipt: denialReceipt(denial), denied: denial, invalidOutput: false });
      }
    }
    // —— pre 段：PreToolUse 瀑布 ——
    const decision = bus.runPreToolUse(call);
    if (decision.kind === 'deny') {
      const denial: ToolGuardDenial = { name, code: decision.info?.code ?? 'INVALID_ARGS', reason: decision.reason };
      return post({ receipt: denialReceipt(denial), denied: denial, invalidOutput: false });
    }
    if (decision.kind === 'cancel') {
      // cancel 也走 post-result（DSH prepare 的做法），不直接 final。
      return post({ receipt: '工具调用已取消。', invalidOutput: false, cancelled: true });
    }
    if (decision.kind === 'ask') {
      // 没有审批服务，降级为 deny（DSH serviceAsk 的做法），不搭服务、不弹框。
      const denial: ToolGuardDenial = { name, code: 'APPROVAL_UNAVAILABLE', reason: `工具 "${name}" 需要审批，但没有可用的审批通道。` };
      return post({ receipt: denialReceipt(denial), denied: denial, invalidOutput: false });
    }
    // —— pre 段：守卫（只在决策为 allow 时求值；否决走 post-result） ——
    const imageConfig = name === 'tj_generate_image' ? readImageCfg() : null;
    const guardDenial = guard(name, args, imageConfig, genre);
    if (guardDenial) {
      return post({ receipt: denialReceipt(guardDenial), denied: guardDenial, invalidOutput: false });
    }

    // —— execute 段：环绕分派（指标；超时按现有单圈预算走，不另设；不自动重试） ——
    // v1.3.93 第 11 项：本次执行的运行上下文经 dispatch 传给处理函数，执行完直接从它读：
    // defer 的话按调用顺序带走，conclude 只在成功结果上认（DSH：concludesTurn 只存在于
    // 成功结果上，失败结果上永不出现）。
    const executeStarted = performance.now();
    const runCtx = createToolRunContext();
    const dispatched = dispatch({ state, name, args, loadedNames: input.loadedNames, toolCtx: runCtx.ctx });
    const ms = performance.now() - executeStarted;
    const deferredContexts: readonly string[] = [...runCtx.deferredContexts];
    const concludesTurn = runCtx.isConcluded() && !dispatched.invalidOutput;
    const executed: ToolCallOutcome & { cancelled?: boolean; blocked?: boolean; committed?: boolean; deferredContexts: readonly string[]; concludesTurn: boolean; outcomes?: readonly unknown[] } = {
      receipt: dispatched.receipt, invalidOutput: dispatched.invalidOutput, committed: dispatched.committed ?? false, deferredContexts, concludesTurn,
      ...(dispatched.outcomes !== undefined ? { outcomes: dispatched.outcomes } : {}),
    };
    const posted = post(executed);
    return Object.freeze({ ...posted, ms });

    // —— post 段：PostToolUse 瀑布 + 内置回执截断 ——
    function post(outcome: ToolCallOutcome & { cancelled?: boolean; blocked?: boolean; committed?: boolean; deferredContexts?: readonly string[]; concludesTurn?: boolean; outcomes?: readonly unknown[] }): PipelineToolResult {
      const postDecision: PostToolDecision = bus.runPostToolUse(call, outcome);
      let receipt = outcome.receipt;
      let blocked = false;
      let truncated = false;
      if (postDecision.kind === 'block') {
        // 拦下：结果改成纠错 feedback；已提交的状态不受影响（post 只改模型可见的文本）。
        receipt = postDecision.feedback;
        blocked = true;
      } else if (postDecision.content !== undefined) {
        // accept 替换内容：只替换模型可见的回执文本；已提交的状态永不重写。
        receipt = postDecision.content;
      }
      if (!blocked) {
        const cut = truncateReceipt(receipt);
        receipt = cut.text;
        truncated = cut.truncated;
      }
      return Object.freeze({
        receipt,
        ...(outcome.denied !== undefined ? { denied: outcome.denied } : {}),
        invalidOutput: outcome.invalidOutput,
        committed: outcome.committed ?? false,
        cancelled: outcome.cancelled ?? false,
        blocked,
        truncated,
        ms: 0,
        deferredContexts: outcome.deferredContexts ?? [],
        concludesTurn: outcome.concludesTurn ?? false,
        ...(outcome.outcomes !== undefined ? { outcomes: outcome.outcomes } : {}),
      });
    }
  }

  return { bus, run, resetRepeatReminder };
}
