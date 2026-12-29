import { outsideWidgets } from '../protocol/widgetFence';
import { storyMemories } from './storyDetails';
import { loopRecall } from './loopRecall';
import { safeClone } from './safeClone';
import type { z } from 'zod';
import { timelineCommand as command } from './timelineWire';
import { appendEvent, repeatOccurrenceDiscriminator } from './eventLog';
import { noteTimelineTransition } from './history/pending';
import { mergeTimelineMemory, validTrimmedMemory } from './timelineMemory';
import type { GameState } from '../types';
import type { SettlementCommand } from './settlement';

// REPORT-254：检查点只保存最近 12 条决定，超出的此前静默
// 丢弃，回返后模型当只有这 12 条。未列计数随快照落档
// （decisionsOmitted），只报数不报被裁内容；恰 12 条
// 不产生新字段，旧档缺省合法（规模不可知，不猜）。
export const CHECKPOINT_DECISIONS_CAP = 12;
const snapshot = (st: GameState) => structured({ stats: st.stats, character: st.character, dash: st.dash, chronicle: st.chronicle,
  ledger: st.ledger, gameTime: st.gameTime, tujian: st.tujian,
  decisions: st.decisions.slice(-CHECKPOINT_DECISIONS_CAP),
  ...(st.decisions.length > CHECKPOINT_DECISIONS_CAP
    ? { decisionsOmitted: st.decisions.length - CHECKPOINT_DECISIONS_CAP } : {}) });
const structured = <T>(value: T): T => JSON.parse(JSON.stringify(value));
export interface Timeline {
  checkpoint: ReturnType<typeof snapshot>;
  checkpointTurn: number;
  boundary: number;
  iteration: number;
  memory: string[];
  /** REPORT-253：继承事实超帽 24 累计裁剪条数，只报数不报内容；旧档缺省合法。 */
  trimmedMemory?: number;
}

// 玩法决定时间线模式（v1.3.117 世界和玩法分开选）：无限流/快穿/时间循环是玩法，
// 时间线转换协议只在这三个玩法下生效；世界（题材）不再决定时间线模式。
export function timelineMode(mechanismId: string | undefined) {
  return mechanismId === 'time-loop' || mechanismId === 'infinite' || mechanismId === 'transmigration' ? mechanismId : undefined;
}

export function timelineInstructions(mechanismId: string | undefined) {
  if (!timelineMode(mechanismId)) return '';
  if (mechanismId === 'time-loop') return '本日按24小时制排序。00时是当日的开始，早于清晨，日终是次日00时。区分本日、前一自然日、同一天的另一轮；时间比较必须兼顾日期和时分。不要把已过去的时刻说成未来，不以计算错误制造悬念。前文若有互斥说法，保留原始记录，把未证实的解释降为猜测，不随意改动数字。已有检查点时禁止再设 anchor。正常调查无需[界]。仅在本日结束或死亡时，正文写到回返瞬间，所有记录之后的绝对最后一行写 [界] {"move":"restart","reason":"实际触发原因","memory":["主角记得的具体事实"]}。只留下一轮能用上的新发现、关系变化和约定原话，至多8条，可以更少。直接记事实，不逐条写“主角记得”，不填日期、单位、空栏或重复摘录。若时间或缺失本身是破案关键，保留准确差异。约定仅主角记得，不是原有关系。禁止虚构。不要同时输出新人物或其他结算。不写[终]，不列选项，下一幕才回到同日醒来时刻。未建立检查点的旧档先用末行 [界] {"move":"anchor","reason":"清晨"}。';
  return `# 世界转换协议\n要留可回返的局部检查点，在一幕末独立写 [界] {"move":"anchor","reason":"进入时刻与允许回返的条件"}。正文交代条件，程序保存当时状态。到达条件后，正文先写目前局面的结束，在末行写 [界] {"move":"restart","reason":"已到达的回返条件","memory":["允许继承的事实"]}。跨界写 next，新界另设 anchor。无限流才可附 sealed（行囊内获准封存的物品名）与 ties（行囊人物中的行政登记互保或债务对象姓名），重开会扣一枚重试签。依题材规则写继承记录，其他物件与关系还原或留在原界。局部转换无 [终]，也无旧界选项。生命的正式终局走 [终]。`;
}

export function timelineContext(st: GameState) {
  const t = st.timeline;
  if (!t) return '';
  const trimmed = validTrimmedMemory(t.trimmedMemory);
  // REPORT-254：只在检查点可用时报未保存决定数；next 后旧
  // 快照不可用，不拿旧计数冒充新界。坏计数按 0 不猜。
  const decisionsOmitted = t.checkpointTurn >= 0
    ? validTrimmedMemory((t.checkpoint as { decisionsOmitted?: unknown }).decisionsOmitted) : 0;
  // The first scene is a reset anchor, not an example to imitate every turn.
  const waking = t.boundary > 0 && st.mechanism === 'time-loop' && !st.messages.slice(t.boundary+1)
    .some(m=>m.role==='assistant' && !m.planning && !m.silent && m.turnKind!=='meta');
  const opening = waking ? '\n' + loopRecall(st) : '';
  return `# 当前续接范围\n轮次 ${t.iteration}。${t.checkpointTurn < 0 ? '正在等待新界的检查点。' : '本界有局部检查点。'}只以本界状态与允许跨界的事实推进。主角的回忆不代表本界人物知情。${opening}\n继承事实：${storyMemories(t.memory,st.character?.姓名).join('｜') || '无'}${trimmed ? `（另有${trimmed}条较早继承事实已超上限裁剪未列，勿当不存在）` : ''}${decisionsOmitted ? `\n检查点另有${decisionsOmitted}条较早决定未保存，勿当不存在。` : ''}`;
}

// 原世界事件留在存档备查，主持与检索只读取当前界事件。
// REPORT-252：视图须保 trimmedEvents 裁剪计数（只报数不报
// 内容），否则时间线模式注入/检索的裁剪明说失效；
// 无裁剪不带新字段。
export function currentWorld(st: GameState): GameState {
  const boundary = st.timeline?.boundary;
  if (!boundary || !st.eventLog) return st;
  return { ...st, eventLog: { events: st.eventLog.events.filter(event => event.turn > boundary
    || (event.turn === boundary && event.source === 'auto' && event.summary.startsWith('局部世界转换：'))),
    ...(st.eventLog.trimmedEvents !== undefined ? { trimmedEvents: st.eventLog.trimmedEvents } : {}) } };
}

/**
 * W2b：仍直接改传入的 state（引擎新路传隔离工作克隆、旧路传 live state），
 * 另返回本轮的批内命令。无 batchId 时不做 before 快照、不派生命令，行为与
 * 今天完全一致（只多返回 {commands: []}）。有 batchId 时：anchor 派生一条
 * branch.anchor（带检查点快照）；next/restart 派生一条 branch.transition，
 * 其 reset 是逐字段 {expectedPrior, next} 差量——规划里不出现整对象覆盖，
 * 世界事件本身不进批（走 appendEvent → flush 草案）。
 */
export function commitTimeline(st: GameState, raw: string, turn: number, opts: { batchId?: string; startIndex?: number; opening?: boolean; prior?: Readonly<Partial<Record<keyof GameState, unknown>>> } = {}): { commands: SettlementCommand[] } {
  // Streaming may already have changed fields. The transaction compares against the pre-turn baseline.
  const mode = timelineMode(st.mechanism);
  const lines = outsideWidgets(raw).split('\n').map(line => line.trim()).filter(Boolean);
  const markers = lines.filter(line => line.startsWith('[界]'));
  // The host owns the first checkpoint; never infer a reset from prose.
  let action: z.infer<typeof command>;
  if (!markers.length) {
    if (!opts.opening || mode !== 'time-loop' || st.timeline || lines.some(l => l.startsWith('[终]'))) return { commands: [] };
    action = { move: 'anchor', reason: '首次醒来', memory: [], ties: [] };
  } else {
    if (!mode || markers.length !== 1 || lines.at(-1) !== markers[0] || lines.some(line => line.startsWith('[终]'))) {
      throw Error('局部世界转换与回合协议不一致，本轮未保存。');
    }
    try { action = command.parse(JSON.parse(markers[0].slice(3))); }
    catch { throw Error('局部世界转换格式不完整，本轮未保存。'); }
  }
  const before = opts.batchId && action.move !== 'anchor' ? (opts.prior ?? safeClone(st)) : null;
  const previous = st.timeline;
  if (action.move === 'anchor') {
    if (previous && previous.checkpointTurn >= 0) throw Error('当前世界已有检查点。');
    const keptTrimmed = validTrimmedMemory(previous?.trimmedMemory);
    st.timeline = { checkpoint: snapshot(st), checkpointTurn: turn, boundary: previous?.boundary ?? 0,
      iteration: previous?.iteration ?? 1, memory: previous?.memory ?? [],
      ...(keptTrimmed ? { trimmedMemory: keptTrimmed } : {}) };
    if (!opts.batchId) return { commands: [] };
    const tl = st.timeline;
    return { commands: [{ kind: 'branch.anchor', commandId: `${opts.batchId}#${opts.startIndex ?? 0}`,
      businessKey: `timeline:T${turn}:anchor`,
      payload: { move: 'anchor', reason: action.reason, checkpointTurn: turn, boundary: tl.boundary,
        iteration: tl.iteration, memory: tl.memory, checkpoint: tl.checkpoint,
        ...(tl.trimmedMemory ? { trimmedMemory: tl.trimmedMemory } : {}) } }] };
  }
  if (lines.some(line => /^\[(?:输入|议|按钮|定)\]/u.test(line))) throw Error('新界行动须在转换后另开一幕。');
  if (!previous || previous.checkpointTurn < 0 || (mode === 'time-loop' && action.move === 'next')) throw Error('当前世界没有可用的转换检查点。');
  const carried = mode === 'infinite' && action.sealed ? st.dash.items.find(item => item.name === action.sealed && item.qty > 0) : undefined;
  if (action.sealed && !carried) throw Error('封存物不在行囊内。');
  const ties = mode === 'infinite' ? st.dash.people.filter(person => action.ties.includes(person.name)) : [];
  const ticket = mode === 'infinite' ? st.dash.items.find(item => item.name === '重试签' && item.qty > 0) : undefined;
  if (mode === 'infinite' && action.move === 'restart' && !ticket) throw Error('没有重试签，不能重开副本。');
  const base = structured(previous.checkpoint);
  // REPORT-254：decisionsOmitted 是快照元数据，不是 GameState
  // 字段；回返赋值前剥掉，计数仍留在 timeline.checkpoint。
  delete base.decisionsOmitted;
  if (action.move === 'next') {
    base.dash = { items: [], people: [] };
    base.chronicle = {};
    base.ledger = undefined;
    base.gameTime = undefined;
    base.tujian = undefined;
    base.decisions = [];
    base.character = Object.fromEntries(Object.entries(st.character).filter(([name]) => name === '姓名'));
  }
  if (carried) base.dash.items = [...base.dash.items.filter(item => item.name !== carried.name), carried];
  if (ticket) {
    const remaining = ticket.qty - Number(action.move === 'restart');
    base.dash.items = base.dash.items.filter(item => item.name !== ticket.name);
    if (remaining > 0) base.dash.items.push({ ...ticket, qty: remaining });
  }
  for (const tie of ties) base.dash.people = [...base.dash.people.filter(person => person.name !== tie.name), tie];
  Object.assign(st, base, { ledger: base.ledger, gameTime: base.gameTime, tujian: base.tujian, lastDeltas: undefined });
  st.timeline = { checkpoint: previous.checkpoint, checkpointTurn: action.move === 'next' ? -1 : previous.checkpointTurn,
    boundary: turn, iteration: previous.iteration + 1,
    ...mergeTimelineMemory(previous.memory, action.memory, previous.trimmedMemory) };
  // 同幕同理由第二次转界（restart 后再 restart/next）是第二次真实发生：
  // repeat 区分符异键落新条；首条默认键不变，currentWorld 边界过滤照常认。
  const transitionSummary = `局部世界转换：${action.reason}`;
  const transitionOccurrence = repeatOccurrenceDiscriminator(st, turn, 'world', transitionSummary, `timeline:${action.move}`);
  appendEvent(st, { kind: 'world', turn, source: 'auto', importance: 3, summary: transitionSummary,
    ...(transitionOccurrence ? { occurrence: transitionOccurrence } : {}) });
  // C10 接线：转界不继承已提交世界时钟——新界分支（iteration+1）基线未知，
  // 无可信转换依据不复制读数；restart 携带的 gameTime 只是旧记录值，不当已验证基线。
  noteTimelineTransition(st, action.move, turn);
  if (!before || !opts.batchId) return { commands: [] };
  const tl = st.timeline;
  const reset: Record<string, { expectedPrior: unknown; next: unknown }> = {};
  for (const field of ['stats', 'character', 'dash', 'chronicle', 'ledger', 'gameTime', 'tujian', 'decisions', 'lastDeltas'] as const) {
    if (JSON.stringify((before as unknown as Record<string, unknown>)[field]) !== JSON.stringify((st as unknown as Record<string, unknown>)[field])) {
      reset[field] = { expectedPrior: (before as unknown as Record<string, unknown>)[field], next: (st as unknown as Record<string, unknown>)[field] };
    }
  }
  return { commands: [{ kind: 'branch.transition', commandId: `${opts.batchId}#${opts.startIndex ?? 0}`,
    businessKey: `timeline:T${turn}:${action.move}`,
    payload: { move: action.move, reason: action.reason, memory: action.memory,
      checkpointTurn: tl.checkpointTurn, boundary: tl.boundary, iteration: tl.iteration, reset } }] };
}
