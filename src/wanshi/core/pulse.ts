// 剧情脉搏 · 引擎侧自动检查（雷总 11-23 令：百轮深查发现前紧后松、配角流程化、新人物断档）
// 与清账日互补：清账管账实相符，脉搏管剧情质量——主线是否停摆、配角心愿是否被推进、新面孔是否断档。
// 本模块为纯函数，只生成提醒注入上下文；推进仍由 AI 用既有工具（ev_record / tj_upsert_entry）完成。
// 条件自然解除：AI 推进剧情（记重要事件 / 推进心愿 / 引入新人物）后对应告警自动消失，不额外记状态。
import type { GameState } from '../types';
import { ensureTujian, type TujianRegistry } from './tujian';

/** 脉搏窗口：最近 24 条消息（≈12 幕）；只有硬钩子不等窗口积满 */
export const PULSE_WINDOW = 24;

/** 构建剧情脉搏上下文区；无告警返回 ''（对上下文零改动）。
    纯函数：只读状态不写状态，同请求内多轮工具调用反复构建结果一致。 */
export function buildPulseContext(st: GameState): string {
  const turn = st.messages ? st.messages.length : 0;
  const windowStart = turn - PULSE_WINDOW;
  const events = st.eventLog && Array.isArray(st.eventLog.events) ? st.eventLog.events.filter(e => e.status !== 'void') : [];
  const recent = events.filter(e => e.turn >= windowStart);
  if (turn < PULSE_WINDOW) return '';
  const sections: string[] = [];

  // ① 主线脉搏：窗口内没有任何重要事件（importance≥2）→ 剧情停摆告警
  const important = recent.filter(e => e.importance >= 2);
  if (!important.length) {
    sections.push('【主线脉搏】最近 ' + PULSE_WINDOW / 2 + ' 轮没有任何重要事件（重要性≥2）：例行公事不许凑轮次。开一个新的阶段方向——新目标、期限、代价三者齐备；或让一桩已埋的钩子当场引爆。');
  }

  // ② 人物脉搏：窗口内登记过心愿的人物，除心愿本身外没有别的新事件 → 心愿没被推进
  const reg: TujianRegistry = ensureTujian(st);
  const stale: string[] = [];
  for (const d of recent) {
    if (d.kind !== 'desire') continue;
    for (const n of d.entities || []) {
      if (stale.indexOf(n) >= 0) continue;
      const advanced = recent.some(e => e.kind !== 'desire' && (e.entities || []).indexOf(n) >= 0);
      if (!advanced) stale.push(n);
    }
  }
  if (stale.length) {
    sections.push('【人物脉搏】以下人物近期表达了个人心愿，但心愿之后没有新进展：安排一次推进——心愿受挫、迈出一步或主动放弃都行，不许让人物停在原地等差事：\n' + stale.map(x => '· ' + x).join('\n'));
  }

  // ③ 新面孔脉搏：窗口内图鉴没有新注册人物、事件流水也没有新实体 → 提醒引入新人物
  const newEntries = Object.values(reg.entries).filter(e => !e.archived && e.kind === '人物' && (e.createdTurn || 0) >= windowStart);
  const known = new Set<string>();
  for (const e of Object.values(reg.entries)) { known.add(e.name); for (const a of e.aliases || []) known.add(a); }
  for (const k of Object.keys(reg.status || {})) known.add(k);
  for (const k of Object.keys(reg.tasks || {})) known.add(k);
  const freshNames = new Set<string>();
  for (const ev of recent) for (const n of ev.entities || []) if (!known.has(n) && n.length >= 2) freshNames.add(n);
  if (!newEntries.length && !freshNames.size) {
    sections.push('【新面孔脉搏】最近 ' + PULSE_WINDOW / 2 + ' 轮没有新人物登场：世界不该只有旧面孔。引入一名新的具名人物——带来新消息、新麻烦或新机会；还会再登场的用 tj_upsert_entry 入册。');
  }

  // ④ 琐事脉搏：窗口内事件不少但几乎全是琐事（importance=1）→ 提醒跳时间（雷总 11-23 令：百轮全是琐事，100 章还在炼气一层）
  const trivial = recent.filter(e => e.importance < 2);
  if (important.length && recent.length >= 8 && trivial.length / recent.length >= 0.75) {
    sections.push('【琐事脉搏】最近 ' + PULSE_WINDOW / 2 + ' 轮的事件几乎全是琐事（重要性=1 占 ' + Math.round((trivial.length / recent.length) * 100) + '%）：剧情在原地打转。用时间跳跃把日常压成一两句过渡，直接推进到下一个有戏的节点；或开新方向、引爆旧钩子。不许把一日拆成数轮写。');
  }

  // ⑤ 收获脉搏：窗口内主角没有任何看得见的收获（得物/要事/关系进展涉及主角）→ 提醒给回报（雷总 11-23 令：百轮无收获，玩家无成就感）
  const hero = st.character && typeof st.character['姓名'] === 'string' ? (st.character['姓名'] as string) : null;
  if (hero) {
    const gainKinds = ['item_transfer', 'quest', 'world', 'relationship'];
    const gains = recent.filter(e => e.importance >= 2 && gainKinds.indexOf(e.kind) >= 0 && (e.entities || []).indexOf(hero) >= 0);
    if (!gains.length) {
      sections.push('【收获脉搏】最近 ' + PULSE_WINDOW / 2 + ' 轮主角没有任何看得见的收获（得物、得艺、得人、得名）：只付出不回报，玩家会失去参与感。安排一次有来路的收获——主角的选择与冒险换来的东西、本事、人情或名望，到手要写出它改变了什么。');
    }
  }

  // ⑦ 境界脉搏：境界状态 30 幕（60 条消息）没有 [境] 报告，窗口内又没有任何境界层面的要事（world 重要性≥3）→ 提醒（雷总 11-23 令：境界一定要有，不许拖）
  const CULTIVATION_STALE = 60; // 30 轮 ≈ 60 条消息
  const cul = st.cultivation;
  if (cul && typeof cul.updatedAtTurn === 'number' && turn - cul.updatedAtTurn >= CULTIVATION_STALE) {
    const realmMoves = recent.filter(e => e.kind === 'world' && e.importance >= 3);
    if (!realmMoves.length) {
      const staleTurns = Math.floor((turn - cul.updatedAtTurn) / 2);
      sections.push('【境界脉搏】境界状态已经 ' + staleTurns + ' 轮没有报告（最近一次停在第 ' + cul.updatedAtTurn + ' 条消息前后）：境界体系是主持自己立的，立了就必须让它动——每 30 轮内要有境界层面的实质推进：突破、瓶颈松动或突破契机出现，只练法术、只跑任务不算。用 [境] 报告当前境界，并让修行线往前走一步。');
    }
  }

  if (st.phase === 'life') {
    const latest = (st.messages || []).slice().reverse().find(message => message.role === 'assistant')?.content ?? '';
    const choices = latest.split('\n').map(line => line.trim()).filter(line => line.startsWith('[选]'))
      .map(line => line.slice(3).split('::').map(part => part.trim()));
    if (choices.length) {
      const issues: string[] = [];
      if (!choices.some(choice => choice[3] === 'input')) issues.push('缺「另作打算」开放项（末段写 input）');
      if (choices.some(([title, detail]) => !title || !detail)) issues.push('缺标题或角色可知的取舍');
      if (new Set(choices.map(([title]) => title)).size !== choices.length) issues.push('同轮标题重复');
      if (issues.length) sections.push('【选项脉搏】上一轮菜单结构待改进：' + issues.join('；') + '。只在确需主角决定时应用，不为此补菜单。');
    }
  }

  return formatPulse(sections, turn);
}

function formatPulse(sections: string[], turn: number): string {
  if (!sections.length) return '';
  return '# 剧情脉搏（引擎自动检查，与清账日互补：清账管账实，脉搏管剧情）\n'
    + '以下是基于' + (turn < PULSE_WINDOW ? '开局以来的记录' : '最近 ' + PULSE_WINDOW / 2 + ' 轮及现有记录') + '的排查线索；核对后优先处理与当前因果相符的事项，无需向玩家解释。\n\n'
    + sections.join('\n\n');
}
