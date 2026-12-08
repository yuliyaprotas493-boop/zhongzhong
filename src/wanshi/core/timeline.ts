import { z } from 'zod';
import { appendEvent } from './eventLog';
import type { GameState } from '../types';

const text = z.string().trim().min(1).max(240);
const command = z.object({
  move: z.enum(['anchor', 'restart', 'next']),
  reason: text,
  memory: z.array(text).max(8).default([]),
  sealed: text.optional(),
  ties: z.array(text).max(8).default([]),
});

const snapshot = (st: GameState) => structured({ stats: st.stats, character: st.character, dash: st.dash, chronicle: st.chronicle,
  ledger: st.ledger, gameTime: st.gameTime, tujian: st.tujian, decisions: st.decisions.slice(-12) });
const structured = <T>(value: T): T => JSON.parse(JSON.stringify(value));
export interface Timeline {
  checkpoint: ReturnType<typeof snapshot>;
  checkpointTurn: number;
  boundary: number;
  iteration: number;
  memory: string[];
}

// 玩法决定时间线模式（v1.3.117 世界和玩法分开选）：无限流/快穿/时间循环是玩法，
// 时间线转换协议只在这三个玩法下生效；世界（题材）不再决定时间线模式。
export function timelineMode(mechanismId: string | undefined) {
  return mechanismId === 'time-loop' || mechanismId === 'infinite' || mechanismId === 'transmigration' ? mechanismId : undefined;
}

export function timelineInstructions(mechanismId: string | undefined) {
  if (!timelineMode(mechanismId)) return '';
  return `# 世界转换协议\n要留可回返的局部检查点，在一幕末独立写 [界] {"move":"anchor","reason":"进入时刻与允许回返的条件"}。正文交代条件，程序保存当时状态。到达条件后，正文先写目前局面的结束，在末行写 [界] {"move":"restart","reason":"已到达的回返条件","memory":["允许继承的事实"]}。跨界写 next，新界另设 anchor。无限流才可附 sealed（行囊内获准封存的物品名）与 ties（行囊人物中的行政登记互保或债务对象姓名），重开会扣一枚重试签。依题材规则写继承记录，其他物件与关系还原或留在原界。局部转换无 [终]，也无旧界选项。生命的正式终局走 [终]。`;
}

export function timelineContext(st: GameState) {
  const t = st.timeline;
  if (!t) return '';
  return `# 当前续接范围\n轮次 ${t.iteration}。${t.checkpointTurn < 0 ? '正在等待新界的检查点。' : '本界有局部检查点。'}只以本界状态与允许跨界的事实推进。主角的回忆不代表本界人物知情。\n继承事实：${t.memory.join('｜') || '无'}`;
}

// 原世界事件留在存档备查，主持与检索只读取当前界事件。
export function currentWorld(st: GameState): GameState {
  const boundary = st.timeline?.boundary;
  if (!boundary || !st.eventLog) return st;
  return { ...st, eventLog: { events: st.eventLog.events.filter(event => event.turn > boundary
    || (event.turn === boundary && event.source === 'auto' && event.summary.startsWith('局部世界转换：'))) } };
}

export function commitTimeline(st: GameState, raw: string, turn: number) {
  const mode = timelineMode(st.mechanism);
  const lines = raw.split('\n').map(line => line.trim()).filter(Boolean);
  const markers = lines.filter(line => line.startsWith('[界]'));
  if (!markers.length) return;
  if (!mode || markers.length !== 1 || lines.at(-1) !== markers[0] || lines.some(line => line.startsWith('[终]'))) {
    throw Error('局部世界转换与回合协议不一致，本轮未保存。');
  }
  let action: z.infer<typeof command>;
  try { action = command.parse(JSON.parse(markers[0].slice(3))); }
  catch { throw Error('局部世界转换格式不完整，本轮未保存。'); }
  const previous = st.timeline;
  if (action.move === 'anchor') {
    if (previous && previous.checkpointTurn >= 0) throw Error('当前世界已有检查点。');
    st.timeline = { checkpoint: snapshot(st), checkpointTurn: turn, boundary: previous?.boundary ?? 0,
      iteration: previous?.iteration ?? 1, memory: previous?.memory ?? [] };
    return;
  }
  if (lines.some(line => /^\[(?:选|输入|议|按钮|定)\]/u.test(line))) throw Error('新界行动须在转换后另开一幕。');
  if (!previous || previous.checkpointTurn < 0 || (mode === 'time-loop' && action.move === 'next')) throw Error('当前世界没有可用的转换检查点。');
  const carried = mode === 'infinite' && action.sealed ? st.dash.items.find(item => item.name === action.sealed && item.qty > 0) : undefined;
  if (action.sealed && !carried) throw Error('封存物不在行囊内。');
  const ties = mode === 'infinite' ? st.dash.people.filter(person => action.ties.includes(person.name)) : [];
  const ticket = mode === 'infinite' ? st.dash.items.find(item => item.name === '重试签' && item.qty > 0) : undefined;
  if (mode === 'infinite' && action.move === 'restart' && !ticket) throw Error('没有重试签，不能重开副本。');
  const base = structured(previous.checkpoint);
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
    boundary: turn, iteration: previous.iteration + 1, memory: [...new Set([...previous.memory, ...action.memory])].slice(-24) };
  appendEvent(st, { kind: 'world', turn, source: 'auto', importance: 3, summary: `局部世界转换：${action.reason}` });
}
