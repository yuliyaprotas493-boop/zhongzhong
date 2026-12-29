import { safeClone } from './safeClone';
// 从 v59 移植：工具定义与执行（read_story / read_components / read_plot / tj_upsert_ladder / tj_upsert_entry / tj_upsert_status / tj_upsert_task）
// 批 A（v1.3.57）后：20 个工具的定义已迁进 kernel/toolRegistry.ts（注册表）；本文件只留执行层——
// 执行守卫（TOOL_GUARDS / guardTool，只否决、不许可）、分发（execTool）、写前草稿（stageWrite），
// 以及对外 API（getTurnTools / getTools / searchTools / isToolAllowedInPhase）与旧形状的 re-export。
// 守卫只否决、不许可（项目 house rule：执行层拦才算拦——提示词藏工具、schema 省字段都不是执行）。
import { isEventShape, EVENT_KINDS } from './eventLog';
import { createToolPipeline, createToolRunContext, type ToolPipeline, type ToolRunContext } from './kernel/toolPipeline';
import type { HookBus } from './kernel/hooks';
import { getGenre, type GenreId } from '../text/genres';
import type { GameEvent, GameState, StableId } from '../types';
import { noteTimelineTransition, queueHistoryDraft, recordUnverifiedTimeSpan, takePendingHistory } from './history/pending';
import {
  toolRegistry, genreScopeKey, searchToolsInRegistry, readImageCfg, validateToolOutput, ToolOutputError,
  TOOL_DEFINITIONS, TOOL_STAGE_PHASES, TOOL_SEARCH_NAME, createToolsJson, toLegacyDefinition,
  GAME_TOOL_REGISTRATIONS,
  openingDraw, identityDraw, imageApiReady, hasPendingTurnImages, carryTurnImages, ensureProtagonistImage,
  type ToolDefinition, type ToolRegistration, type ImageConfig,
} from './kernel/toolRegistry';

export {
  TOOL_DEFINITIONS, TOOL_STAGE_PHASES, TOOL_SEARCH_NAME, createToolsJson,
  openingDraw, identityDraw, imageApiReady, hasPendingTurnImages, carryTurnImages, ensureProtagonistImage,
};
export type { ToolDefinition };

export type ToolGuardDenial = Readonly<{
  name: string;
  code: 'UNKNOWN_TOOL' | 'INVALID_ARGS' | 'IMAGE_API_UNCONFIGURED' | 'APPROVAL_UNAVAILABLE' | 'UNREGISTERED_WRITE_TOOL' | 'INTENT_FORBIDDEN';
  reason: string;
}>;

type ToolGuard = (args: Record<string, unknown>, imageConfig: ImageConfig | null) => Omit<ToolGuardDenial, 'name'> | undefined;

const TOOL_GUARDS: ReadonlyMap<string, ToolGuard> = new Map<string, ToolGuard>([
  ['tj_generate_image', (args, imageConfig) => {
    if (typeof args.name !== 'string' || !args.name.trim()) return { code: 'INVALID_ARGS', reason: 'name 必须是非空条目名。' };
    if (!imageConfig) return { code: 'IMAGE_API_UNCONFIGURED', reason: '画图接口未配置（与文字接口独立）。请在设置里填好画图接口地址、密钥与主要模型后重试。' };
    // A saved image profile is not permission: direct model calls can bypass the advertised tool list.
    if (!imageApiReady()) return { code: 'IMAGE_API_UNCONFIGURED', reason: '自动生图未启用，未受理生图请求。' };
  }],
  ['tj_upsert_entry', args => {
    if (typeof args.name !== 'string' || !args.name.trim() || ['待定', '无'].includes(args.name.trim())) return { code: 'INVALID_ARGS', reason: '条目名不能是“待定”/“无”/空，等定下来再注册。' };
    if (typeof args.desc === 'string' && args.desc.includes('待玩家确认')) return { code: 'INVALID_ARGS', reason: '介绍含“待玩家确认”，等定下来再注册。' };
  }],
  ['ev_record', args => {
    if (typeof args.kind !== 'string' || !(EVENT_KINDS as readonly string[]).includes(args.kind.trim())) {
      return { code: 'INVALID_ARGS', reason: '事件未记录：kind 必须是：' + EVENT_KINDS.join('/') };
    }
    if (typeof args.summary !== 'string' || !args.summary.trim()) return { code: 'INVALID_ARGS', reason: '事件未记录：summary 必须是非空事实简述。' };
  }],
  ['ev_close', args => {
    if (typeof args.id !== 'string' || !args.id.trim()) return { code: 'INVALID_ARGS', reason: '缺少事件 id，未操作' };
  }],
  ['ev_revise', args => {
    if (typeof args.id !== 'string' || !args.id.trim()) return { code: 'INVALID_ARGS', reason: '缺少事件 id，未操作' };
    if (args.action !== '作废' && args.action !== '修订') return { code: 'INVALID_ARGS', reason: 'action 必须是：作废/修订。' };
    if (args.action === '作废' && (typeof args.reason !== 'string' || !args.reason.trim())) return { code: 'INVALID_ARGS', reason: '作废必须给出原因（保留追溯），未操作' };
    if (args.action === '修订' && (typeof args.summary !== 'string' || !args.summary.trim())) return { code: 'INVALID_ARGS', reason: '修订必须给出更正后的一句话事实简述，未操作' };
  }],
]);

/** 静态游戏注册表里的工具名（26 项注册，模块载入时进全局层）。 */
const STATIC_GAME_TOOL_NAMES = new Set(GAME_TOOL_REGISTRATIONS.map(r => r.name));

/** 是否静态游戏注册的原注册：名字在静态表里，且全局层里就是这一份注册对象
 *（作用域影子、运行时新注册都不是这一份）。 */
function isStaticGameTool(reg: ToolRegistration): boolean {
  return STATIC_GAME_TOOL_NAMES.has(reg.name) && toolRegistry.view(undefined).get(reg.name) === reg;
}

export function guardTool(name: string, args: unknown, imageConfig: ImageConfig | null, genre: GenreId): ToolGuardDenial | undefined {
  // U05-FAST 守卫段：模型工具调用不许冒充玩家意图。意图只能经 IntentRouter 由真实用户激活提交；
  // 工具名冒充 submitIntent/创角/人生轮意图，或参数结构化夹带 submitIntent，一律执行层否决。
  // 只查工具名与结构化键，不查自由文本字段内容，避免误伤正文提到这些词的合法登记。
  const fields0 = args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : undefined;
  if (/submit.?intent/i.test(name) || name === '落笔定命' || name === '确认行动'
    || (fields0 && (Object.hasOwn(fields0, 'submitIntent') || fields0.action === 'submitIntent'))) {
    return { name, code: 'INTENT_FORBIDDEN', reason: '玩家意图只能由玩家真实操作经意图路由提交，模型工具不得冒充。' };
  }
  const reg = toolRegistry.get(name, genreScopeKey(genre));
  if (!reg) return { name, code: 'UNKNOWN_TOOL', reason: '未知工具：请核对工具名称。' };
  // W-C1-W2C-A 管线硬化：未登记写工具默认禁用——动态注册的新写工具在登记 + 接管前禁写，
  // 明确报错，不静默。只读工具不受影响（tool_search 动态加载的读工具照常走）。
  if (reg.writes && !isStaticGameTool(reg)) {
    return { name, code: 'UNREGISTERED_WRITE_TOOL', reason: `工具 ${name} 是未登记的写工具，未接管前禁写：请先登记并接管再调用。` };
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return { name, code: 'INVALID_ARGS', reason: '工具参数必须是 JSON 对象。' };
  }
  const fields = args as Record<string, unknown>;
  const denial = TOOL_GUARDS.get(name)?.(fields, imageConfig);
  if (denial) return { name, ...denial };

  const { required, properties } = reg.spec.parameters as {
    required?: readonly string[];
    properties?: Record<string, { type?: string }>;
  };
  for (const key of required ?? []) {
    const type = properties?.[key]?.type;
    const value = fields[key];
    if (!Object.hasOwn(fields, key) || (type === 'string' && typeof value !== 'string')
      || (type === 'number' && (typeof value !== 'number' || !Number.isFinite(value)))) {
      return { name, code: 'INVALID_ARGS', reason: `缺少必要参数或类型不正确：${key}。` };
    }
  }
}

type WriteSlice = 'events' | 'tujian' | 'both' | 'inspirations' | 'cultivation' | 'plan' | 'opening';

/**
 * W-C1-W2C-A 管线硬化：草稿深隔离——草稿里的每一片状态都与已提交对象彻底脱钩，
 * 处理函数在草稿里怎么改都碰不到已提交对象；只有回执校验通过、commit() 跑完，
 * 变化才落到传入的 state 上。回执不合约/处理函数报错时 commit() 不跑，草稿随用随弃。
 * （旧版只浅拷一层：图鉴条目、灵感条目、事件嵌套字段仍与原对象共享，处理函数里
 * ensureInspirations / markInspirationUsed 一类原地改写会漏进已提交对象。）
 */
function stageWrite(state: GameState, writes: WriteSlice) {
  const draft = { ...state };
  const originalRegistry = writes === 'tujian' || writes === 'both' ? state.tujian : undefined;
  if (originalRegistry && typeof originalRegistry === 'object') {
    const { ladders, entries, status, tasks, schema } = originalRegistry;
    draft.tujian = {
      ...originalRegistry,
      ...(schema ? { schema: safeClone(schema) } : {}),
      ladders: ladders && Object.fromEntries(Object.entries(ladders).map(([key, ladder]) => [key, Array.isArray(ladder) ? ladder.map(g => safeClone(g)) : ladder])),
      entries: entries && Object.fromEntries(Object.entries(entries).map(([key, entry]) => [key, safeClone(entry)])),
      status: status && Object.fromEntries(Object.entries(status).map(([key, value]) => [key, safeClone(value)])),
      tasks: tasks && Object.fromEntries(Object.entries(tasks).map(([key, value]) => [key, safeClone(value)])),
    };
  }
  // v1.3.67：修行页登记（tj_upsert_state）写 stats/cultivation，草稿里各深拷一份，
  // 回执不合约时不提交；lifespan 一类嵌套字段也不共享。
  const originalStats = writes === 'cultivation' ? state.stats : undefined;
  if (originalStats && typeof originalStats === 'object') draft.stats = safeClone(originalStats);
  const originalCultivation = writes === 'cultivation' ? state.cultivation : undefined;
  if (originalCultivation && typeof originalCultivation === 'object') {
    draft.cultivation = safeClone(originalCultivation);
  }
  const stagedRegistry = draft.tujian;
  const originalInsp = writes === 'inspirations' ? state.inspirations : undefined;
  if (originalInsp && typeof originalInsp === 'object') {
    draft.inspirations = {
      ...originalInsp,
      entries: originalInsp.entries
        ? Object.fromEntries(Object.entries(originalInsp.entries).map(([key, entry]) => [key, safeClone(entry)]))
        : {},
    };
  }
  const stagedInsp = draft.inspirations;
  const originalLog = writes === 'events' || writes === 'both' ? state.eventLog : undefined;
  const originals = new Map<GameEvent, GameEvent>();
  if (originalLog && Array.isArray(originalLog.events)) {
    draft.eventLog = { ...originalLog, events: originalLog.events.filter(isEventShape).map(event => {
      const staged = safeClone(event);
      originals.set(staged, event);
      return staged;
    }) };
  }
  // v1.3.76 打算工具：handler 只做整表替换（给 draft.modelPlan 赋新数组，不原地改），
  // 回执合规时提交；草稿里先深拷一份，防 handler 原地改旧数组漏出去。
  const originalPlan = writes === 'plan' ? state.modelPlan : undefined;
  if (originalPlan !== undefined) draft.modelPlan = safeClone(originalPlan);
  // 开局底牌（opening_draw）：本局抽牌 + 最近记录都在顶层数组里，浅拷会共享数组、
  // push 直接改已提交对象；草稿里各拷一份，commit 时才换过去。
  const originalDraws = writes === 'opening' ? state.openingDraws : undefined;
  if (originalDraws !== undefined) draft.openingDraws = [...originalDraws];
  const originalRecent = writes === 'opening' ? state.openingRecent : undefined;
  if (originalRecent !== undefined) draft.openingRecent = [...originalRecent];
  return {
    draft,
    commit() {
      if ((writes === 'tujian' || writes === 'both') && draft.tujian) {
        if (originalRegistry && draft.tujian === stagedRegistry) Object.assign(originalRegistry, draft.tujian);
        else state.tujian = draft.tujian;
      }
      if (writes === 'inspirations' && draft.inspirations) {
        if (originalInsp && draft.inspirations === stagedInsp) Object.assign(originalInsp, draft.inspirations);
        else state.inspirations = draft.inspirations;
      }
      if (writes === 'cultivation') {
        if (draft.stats) state.stats = draft.stats;
        if (draft.cultivation !== undefined) state.cultivation = draft.cultivation;
      }
      // v1.3.76 打算工具：handler 只做整表替换（给 draft.modelPlan 赋新数组，不原地改），
      // 回执合规时提交；浅拷 draft 已够隔离。
      if (writes === 'plan') {
        if (draft.modelPlan !== undefined) state.modelPlan = draft.modelPlan;
      }
      if (writes === 'opening') {
        if (draft.openingDraws !== undefined) state.openingDraws = draft.openingDraws;
        if (draft.openingRecent !== undefined) state.openingRecent = draft.openingRecent;
      }
      if ((writes === 'events' || writes === 'both') && draft.eventLog !== originalLog && draft.eventLog) {
        const events = draft.eventLog.events.map(staged => {
          const original = originals.get(staged);
          if (!original) return staged;
          for (const key of Object.keys(original)) {
            if (!Object.hasOwn(staged, key)) Reflect.deleteProperty(original, key);
          }
          return Object.assign(original, staged);
        });
        if (originalLog && Array.isArray(originalLog.events)) originalLog.events = events;
        else state.eventLog = { ...draft.eventLog, events };
      }
      // W-C1-W2C-A：ev_record 的 history.append 草案——处理函数在草稿对象名下攒的待办
      // （queueHistoryDraft 以 state 对象为键），commit 时转到 live state 名下，回合保存
      // 的 flush 才能经提交门以 history.append 提交；不转就随草稿一起丢了。
      // 只在 commit 里转：回执不合约/处理函数报错时 commit 不跑，待办随草稿丢弃，不留半条。
      if (writes === 'events' || writes === 'both') transferDraftPendingHistory(draft, state);
    },
  };
}

/**
 * 把草稿对象名下攒的历史待办转到 live state 名下（与 settlement.ts 的
 * transferPendingHistory 同口径：草案按原文重建输入再排队，eventId 会重新 mint——
 * 批内没有 history.append 命令引用它，flush 是唯一提交方，不会双写；跨度与转界
 * 记录原样转记）。只在 stageWrite.commit() 里调用。
 */
function transferDraftPendingHistory(source: GameState, target: GameState): void {
  const taken = takePendingHistory(source);
  if (!taken) return;
  for (const item of taken.drafts) {
    const draft = item.draft;
    const participants = draft.participants;
    const list = participants && participants.known ? participants.value : [];
    const entities = list.filter(p => p.role === 'mentioned' && p.rawName).map(p => p.rawName as string);
    const personIds = list
      .filter(p => p.role === 'person' && p.entityId.known === true)
      .map(p => (p.entityId as { known: true; value: StableId }).value);
    const sourceRef = (draft.sourceRefs ?? [])[0];
    queueHistoryDraft(target, {
      legacyId: item.legacyId,
      kind: draft.kind,
      summary: draft.fact.summary,
      source: sourceRef?.trust === 'host' ? 'auto' : 'ai',
      ...(entities.length ? { entities } : {}),
      ...(personIds.length ? { personIds } : {}),
      turn: draft.turn ?? 0,
      at: draft.at ?? Date.now(),
      ...(item.revisesLegacyId ? { revisesLegacyId: item.revisesLegacyId } : {}),
      ...(draft.status === 'closed' || draft.status === 'void'
        ? { status: draft.status, lifecycleOperator: draft.lifecycle?.operator, lifecycleReason: draft.lifecycle?.reason }
        : {}),
    });
  }
  for (const span of taken.spans) recordUnverifiedTimeSpan(target, span);
  for (const note of taken.notes) noteTimelineTransition(target, note.move, note.turn);
}

/**
 * 批 B（v1.3.58）：处理函数本体（管线的 execute 段，dispatch）。
 * 前置检查（题材、清单、PreToolUse、守卫）已在管线 pre 段做完，这里只做：
 * 草稿 → 处理函数 → 回执契约校验 → commit，未过不写入。
 * 回执契约从 TOOL_DEFINITIONS（注册表的旧形状投影）读，读写同一口径——测试会临时改写
 * 这份投影的 output_schema 来模拟回执不合约；从注册表直接读就绕过了那层改写。
 * 抛错直接往上抛（engine 的 catch 会把它变成“工具参数解析失败”，与原来一致）。
 * invalidOutput：写工具回执不合约、读工具返回非字符串/空串/格式不符，都为 true。
 */
/** W-C1-W2C-A：处理函数本体改为模块私有，只留 execTool 一个入口——直接调它会绕过
 * 管线 pre 段的守卫（清单核对、PreToolUse、未登记写工具禁写），后门封死。
 * outcomes：处理函数经 ctx.recordRandomOutcome 交出的随机抽取结果（目前只有
 * opening_draw），供调用方拿槽身份拼 random.commit 批、经提交门落盘；工具层本身
 * 不提交（提交要 slotId/baseRevision，工具层没有），只负责把结果带出来。 */
function runToolBody(st: GameState, name: string, args: unknown, loadedNames?: Set<string>, toolCtx?: ToolRunContext): { receipt: string; invalidOutput: boolean; committed: boolean; deferredContexts: readonly string[]; concludesTurn: boolean; outcomes: readonly unknown[] } {
  const genre = getGenre(st.genre).id;
  const a = args as Record<string, unknown>;
  const reg = toolRegistry.get(name, genreScopeKey(genre));
  // v1.3.93 第 11 项：本次执行的运行上下文——本地始终记一份（调用方读这里）；管线传进来时
  // 同时镜像一份进管线的上下文（管线读那份，同一份话）。
  // defer 的话失败结果上也保留（DSH 口径），conclude 只在成功结果上认（失败不收尾）。
  const local = createToolRunContext();
  const localOutcomes: unknown[] = [];
  const handlerCtx = {
    name,
    loadedNames,
    deferContext: (text: string) => {
      local.ctx.deferContext(text);
      toolCtx?.deferContext(text);
    },
    concludeTurn: () => {
      local.ctx.concludeTurn();
      toolCtx?.concludeTurn();
    },
    recordRandomOutcome: (outcome: unknown) => {
      localOutcomes.push(outcome);
    },
  };
  const done = (receipt: string, invalidOutput: boolean, success: boolean, committed = false): { receipt: string; invalidOutput: boolean; committed: boolean; deferredContexts: readonly string[]; concludesTurn: boolean; outcomes: readonly unknown[] } => ({
    receipt,
    invalidOutput,
    committed,
    deferredContexts: [...local.deferredContexts],
    concludesTurn: success && local.isConcluded(),
    // 抽取结果只在成功时交出：回执不合约/处理函数报错时不交，调用方拿不到没落袋的抽取去提交。
    outcomes: success ? [...localOutcomes] : [],
  });
  if (!reg) return done('未知工具：' + name, false, false); // 守卫已拦过未知工具，这里到不了；防御性兜底
  // schema 在处理函数之后读：测试会在处理函数里改写 TOOL_DEFINITIONS 投影来模拟不合约。
  // 写工具：草稿 → 处理函数 → 回执契约校验 → commit，未过不写入（原 WRITE_TOOLS 的路径）。
  if (reg.writes) {
    const schema = TOOL_DEFINITIONS.find(definition => definition.name === name)?.output_schema;
    const { draft, commit } = stageWrite(st, reg.writes);
    const result = reg.handler(draft, a, handlerCtx);
    if (typeof result === 'string') {
      return done('工具执行失败：返回值不符合输出契约，未写入状态。', true, false);
    }
    if (typeof result?.error === 'string') return done(result.error, false, false);
    const receipt = result?.receipt;
    // 没声明契约的写工具按旧口径直接打回（旧检查里 schema?.type !== 'string' 即失败）。
    if (schema === undefined) {
      return done('工具执行失败：返回值不符合输出契约，未写入状态。', true, false);
    }
    try {
      validateToolOutput(name, schema?.type === 'string' ? schema : { type: 'string' }, receipt);
    } catch (error) {
      if (error instanceof ToolOutputError) {
        return done('工具执行失败：返回值不符合输出契约，未写入状态。', true, false);
      }
      throw error;
    }
    commit();
    return done(receipt as string, false, true, true);
  }
  // 读工具：校验通过后才 render（无声明时恒等）；违规回执带清单，脏数据不进模型。
  const out = reg.handler(st, a, handlerCtx);
  const schema = TOOL_DEFINITIONS.find(definition => definition.name === name)?.output_schema;
  try {
    validateToolOutput(name, schema, out);
  } catch (error) {
    if (error instanceof ToolOutputError) {
      return done(
        `工具执行失败：返回值不符合输出契约（${name}）：${error.violations.join('；')}`,
        true,
        false,
      );
    }
    throw error;
  }
  const value = out as string;
  const receipt = reg.outputRender ? reg.outputRender(a, value) : value;
  return done(receipt, false, true);
}

/** 批 B（v1.3.58）：给本游戏接好线的管线（守卫 + 处理函数已注入；bus 不传时新建一个）。 */
export function createGameToolPipeline(bus?: HookBus): ToolPipeline {
  return createToolPipeline({ ...(bus !== undefined ? { bus } : {}), guard: guardTool, autoLoad: (name, genre, phase) => canAutoLoadTool(name, genre, phase), dispatch: ({ state, name, args, loadedNames, toolCtx }) => runToolBody(state, name, args, loadedNames, toolCtx) });
}

/**
 * v1.3.68：直接调用的自动加载判定（管线 pre 段用）：注册表里有、本阶段允许才放行当圈执行；
 * 未注册（含 hidden 机制工具）报 unknown，本阶段不提供报 phase-denied。题材过滤不在这里——
 * 非修仙题材的工具在管线 genre 检查那一步已经拦过（本局题材不提供此工具）。
 */
export function canAutoLoadTool(name: string, genre: GenreId, phase: GameState['phase'] | undefined): 'ok' | 'unknown' | 'phase-denied' {
  const reg = toolRegistry.definitions(genreScopeKey(genre)).find(d => d.name === name);
  if (!reg || reg.exposure === 'hidden') return 'unknown';
  if (!isToolAllowedInPhase(name, phase)) return 'phase-denied';
  return 'ok';
}

export function execTool(st: GameState, name: string, args: unknown = {}, loadedNames?: Set<string>, onDenial?: (denial: ToolGuardDenial) => void, onInvalidOutput?: () => void, allowedNames?: ReadonlySet<string>): string {
  // 批 B（v1.3.58）：execTool 改成管线包装——pre（题材/清单/PreToolUse/守卫）→
  // execute（runToolBody）→ post（PostToolUse + 回执截断）。回调语义与原来一致：
  // onDenial 只在清单/守卫/PreToolUse 否决时调，onInvalidOutput 在题材不提供、
  // 写工具回执不合约、读工具契约违规时调。
  const out = createGameToolPipeline().run({ state: st, name, args, loadedNames, allowedNames });
  if (out.denied) onDenial?.(out.denied);
  if (out.invalidOutput) onInvalidOutput?.();
  return out.receipt;
}

/**
 * v1.3.130 决定04：读工具的完整 schema 在所有具备工具调用能力的生成轮均提供。
 * 读工具只读、无副作用，首轮即预加载（seed 进 Engine.loadedToolNames），模型第一圈就能按完整用法调；
 * 题材/阶段过滤仍由 resolve() 做（非仙侠局拿不到 read_story/read_plot）。
 */
export const READ_TOOL_NAMES = ['read_story', 'read_plot', 'read_components', 'read_world_logic', 'read_skill', 'read_history'] as const;

/**
 * Stage 2 第二批：阶段判断（getTurnTools 与 tool_search 共用）：工具名在阶段权限表里、且表里含该阶段才允许。
 * phase 不传时不做阶段过滤（仅测试/直接调用用；引擎永远传 st.phase）。
 * 阶段权限表由注册表派生（TOOL_STAGE_PHASES 从各注册的 phases 来）。
 */
export function isToolAllowedInPhase(name: string, phase: GameState['phase'] | undefined): boolean {
  if (phase === undefined) return true;
  const phases = TOOL_STAGE_PHASES[name];
  return Array.isArray(phases) && (phases as readonly string[]).includes(phase);
}

/**
 * Stage 2 第一批：本圈工具清单——同一批定义生成两样东西：发给模型的 schema（tools）
 * 与执行器按名核对的表（names）。两者来自同一次 resolve（步前冻结），不会错位。
 */
export function getTurnTools(loadedNames?: ReadonlySet<string>, genre: GenreId = 'xianxia', phase?: GameState['phase']) {
  const toolSet = toolRegistry.resolve({ scope: genreScopeKey(genre), phase, loadedNames });
  const definitions = toolSet.registrations().map(toLegacyDefinition);
  return { tools: createToolsJson(definitions), names: new Set(definitions.map(definition => definition.name)) };
}

export function getTools(loadedNames?: ReadonlySet<string>, genre: GenreId = 'xianxia', phase?: GameState['phase']) {
  return getTurnTools(loadedNames, genre, phase).tools;
}

/**
 * E11：只供给读工具（5 个），不给 tool_search。定义取注册表按题材 scope 的注册，
 * 按名过滤 + 阶段过滤，与 getTurnTools 同口径（同一批定义生成 schema 与执行核对表）。
 * 调用预算与退出条件不在这里——调用方在执行层强制（harness runOnce：预算 2 次，
 * 用完 tool_choice: 'none' 强制走无工具续写；提示词里写预算不算执行）。
 */
export function getReadOnlyTools(genre: GenreId = 'xianxia', phase?: GameState['phase']) {
  const definitions = toolRegistry.definitions(genreScopeKey(genre))
    .filter(d => (READ_TOOL_NAMES as readonly string[]).includes(d.name) && isToolAllowedInPhase(d.name, phase))
    .map(toLegacyDefinition);
  return { tools: createToolsJson(definitions), names: new Set(definitions.map(d => d.name)) };
}

/** v1.3.65 提示词缩小：紧凑清单的一行 { name, scope }。scope 是注册表上的一句权限范围
 *（只读/写到哪 + 关键约束），阶段由注册的 phases 派生；未填 scope 的按 writes/phases 兜底。
 * 清单只含 direct 工具（阶段与题材过滤后），顺序与注册表一致；不手写死名单。 */
export interface DirectToolScope { readonly name: string; readonly scope: string; }
export function directToolScopes(genre: GenreId = 'xianxia', phase?: GameState['phase']): DirectToolScope[] {
  const scope = genreScopeKey(genre);
  return [...toolRegistry.view(scope).values()]
    .filter(reg => reg.exposure === 'direct' && (phase === undefined || reg.phases.includes(phase)))
    .map(reg => ({ name: reg.name, scope: directToolScopeLine(reg) }));
}

function directToolScopeLine(reg: ToolRegistration): string {
  const hasChar = reg.phases.includes('character');
  const hasLife = reg.phases.includes('life');
  const phaseText = hasChar && hasLife ? '创角/人生' : hasChar ? '仅创角' : hasLife ? '仅人生' : '无阶段';
  return `${reg.scope ?? directToolScopeFallback(reg)}；${phaseText}`;
}

function directToolScopeFallback(reg: ToolRegistration): string {
  switch (reg.writes) {
    case 'events': return '写事件';
    case 'tujian': return '写图鉴';
    case 'both': return '写图鉴与事件';
    case 'inspirations': return '写灵感库';
    case 'cultivation': return '写修行页';
    case 'plan': return '写打算';
    case 'opening': return '抽底牌';
    default: return '只读，按需';
  }
}

export function searchTools(query: unknown, loadedNames: Set<string> | undefined, genre: GenreId, phase?: GameState['phase']): string {
  return searchToolsInRegistry(query, loadedNames, genre, phase);
}
