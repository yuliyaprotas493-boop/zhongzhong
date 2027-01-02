// 剧情脉搏 · 引擎侧自动检查（雷总 11-23 令：百轮深查发现前紧后松、配角流程化）
// 与清账日互补：清账管账实相符，脉搏管剧情质量——主线是否停摆、配角心愿是否被推进。
// 170：新面孔/收获/境界三节已删——与新合同“不要求每章修为/收获进展、不设路人与支线配额”直接冲突。
// 本模块为纯函数，只生成提醒注入上下文；推进仍由 AI 用既有工具（ev_record / tj_upsert_entry）完成。
// 条件自然解除：AI 推进剧情（记重要事件 / 推进心愿 / 引入新人物）后对应告警自动消失，不额外记状态。
import type { GameState } from '../types';
import { getEventIndex } from './eventLog';

/** 脉搏窗口：最近 24 条消息（≈12 幕）；只有硬钩子不等窗口积满 */
export const PULSE_WINDOW = 24;

/** 构建剧情脉搏上下文区；无告警返回 ''（对上下文零改动）。
    纯函数：只读状态不写状态，同请求内多轮工具调用反复构建结果一致。（全量版，验证基准） */
export function buildPulseContextFullScan(st: GameState): string {
  const turn = st.messages ? st.messages.length : 0;
  const storyIndices = (st.messages ?? []).map((m, i) => m.turnKind !== 'meta' ? i : -1).filter(i => i >= 0);
  const windowStart = storyIndices[Math.max(0, storyIndices.length - PULSE_WINDOW)] ?? 0;
  const events = st.eventLog && Array.isArray(st.eventLog.events) ? st.eventLog.events.filter(e => e.status !== 'void') : [];
  const recent = events.filter(e => e.turn >= windowStart);
  if (storyIndices.length < PULSE_WINDOW) return '';
  const sections: string[] = [];

  // ① 主线脉搏：窗口内没有任何重要事件（importance≥2）→ 剧情停摆告警
  const important = recent.filter(e => e.importance >= 2);
  if (!important.length) {
    sections.push((st.genre ?? 'xianxia') === 'xianxia' ? '【主线脉搏】近期少有大事。先看玩家是否在品味眼前生活。若确实重复，兑现一件已经具备条件的变化，或呈现熟悉之处的新发现。不要硬加危机、目标与期限。' : '【主线脉搏】最近 ' + PULSE_WINDOW / 2 + ' 轮没有任何重要事件（重要性≥2）：例行公事不许凑轮次。开一个新的阶段方向——新目标、期限、代价三者齐备；或让一桩已埋的钩子当场引爆。');
  }

  // ② 人物脉搏：窗口内登记过心愿的人物，除心愿本身外没有别的新事件 → 心愿没被推进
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
    sections.push((st.genre ?? 'xianxia') === 'xianxia' ? '【人物脉搏】这些人的心愿尚未见后续。按各自的能力、处境和时间判断进展，也可以尚未行动。只写玩家能知道的部分。' + '\n' + stale.map(x => '· ' + x).join('\n') : '【人物脉搏】以下人物近期表达了个人心愿，但心愿之后没有新进展：安排一次推进——心愿受挫、迈出一步或主动放弃都行，不许让人物停在原地等差事：\n' + stale.map(x => '· ' + x).join('\n'));
  }

  // ④ 琐事脉搏：窗口内事件不少但几乎全是琐事（importance=1）→ 提醒跳时间（雷总 11-23 令：百轮全是琐事，100 章还在炼气一层）
  const trivial = recent.filter(e => e.importance < 2);
  if (important.length && recent.length >= 8 && trivial.length / recent.length >= 0.75) {
    sections.push((st.genre ?? 'xianxia') === 'xianxia' ? '【琐事脉搏】近期小事很多。保留玩家愿意亲历的部分，获准跨时才略写重复。让已有投入显出差别。' : '【琐事脉搏】最近 ' + PULSE_WINDOW / 2 + ' 轮的事件几乎全是琐事（重要性=1 占 ' + Math.round((trivial.length / recent.length) * 100) + '%）：剧情在原地打转。用时间跳跃把日常压成一两句过渡，直接推进到下一个有戏的节点；或开新方向、引爆旧钩子。不许把一日拆成数轮写。');
  }

  // 选项检查已移除：模型自主决定交互形式，不再强制固定格式

  return formatPulse(sections, turn);
}

/** 构建剧情脉搏上下文区；无告警返回 ''（对上下文零改动）。
    纯函数：只读状态不写状态，同请求内多轮工具调用反复构建结果一致。
    （增量版：第 37 模块 Q1——近期事件取自事件索引的非 void 列表，不再每轮重滤全量事件；
    心愿推进判定改一次建集 + O(1) 查，与原 nested .some 同义。） */
export function buildPulseContext(st: GameState): string {
  const turn = st.messages ? st.messages.length : 0;
  const storyIndices = (st.messages ?? []).map((m, i) => m.turnKind !== 'meta' ? i : -1).filter(i => i >= 0);
  const windowStart = storyIndices[Math.max(0, storyIndices.length - PULSE_WINDOW)] ?? 0;
  const events = st.eventLog && Array.isArray(st.eventLog.events) ? getEventIndex(st.eventLog.events).nonVoid : [];
  const recent = events.filter(e => e.turn >= windowStart);
  if (storyIndices.length < PULSE_WINDOW) return '';
  const sections: string[] = [];

  // ① 主线脉搏：窗口内没有任何重要事件（importance≥2）→ 剧情停摆告警
  const important = recent.filter(e => e.importance >= 2);
  if (!important.length) {
    sections.push((st.genre ?? 'xianxia') === 'xianxia' ? '【主线脉搏】近期少有大事。先看玩家是否在品味眼前生活。若确实重复，兑现一件已经具备条件的变化，或呈现熟悉之处的新发现。不要硬加危机、目标与期限。' : '【主线脉搏】最近 ' + PULSE_WINDOW / 2 + ' 轮没有任何重要事件（重要性≥2）：例行公事不许凑轮次。开一个新的阶段方向——新目标、期限、代价三者齐备；或让一桩已埋的钩子当场引爆。');
  }

  // ② 人物脉搏：窗口内登记过心愿的人物，除心愿本身外没有别的新事件 → 心愿没被推进
  // 窗口内非心愿事件的实体一次建成集合，逐实体 O(1) 查（与原 recent.some 同义）。
  const advancedEntities = new Set<string>();
  for (const e of recent) {
    if (e.kind === 'desire') continue;
    for (const n of e.entities || []) advancedEntities.add(n);
  }
  const stale: string[] = [];
  for (const d of recent) {
    if (d.kind !== 'desire') continue;
    for (const n of d.entities || []) {
      if (stale.indexOf(n) >= 0) continue;
      if (!advancedEntities.has(n)) stale.push(n);
    }
  }
  if (stale.length) {
    sections.push((st.genre ?? 'xianxia') === 'xianxia' ? '【人物脉搏】这些人的心愿尚未见后续。按各自的能力、处境和时间判断进展，也可以尚未行动。只写玩家能知道的部分。' + '\n' + stale.map(x => '· ' + x).join('\n') : '【人物脉搏】以下人物近期表达了个人心愿，但心愿之后没有新进展：安排一次推进——心愿受挫、迈出一步或主动放弃都行，不许让人物停在原地等差事：\n' + stale.map(x => '· ' + x).join('\n'));
  }

  // ④ 琐事脉搏：窗口内事件不少但几乎全是琐事（importance=1）→ 提醒跳时间（雷总 11-23 令：百轮全是琐事，100 章还在炼气一层）
  const trivial = recent.filter(e => e.importance < 2);
  if (important.length && recent.length >= 8 && trivial.length / recent.length >= 0.75) {
    sections.push((st.genre ?? 'xianxia') === 'xianxia' ? '【琐事脉搏】近期小事很多。保留玩家愿意亲历的部分，获准跨时才略写重复。让已有投入显出差别。' : '【琐事脉搏】最近 ' + PULSE_WINDOW / 2 + ' 轮的事件几乎全是琐事（重要性=1 占 ' + Math.round((trivial.length / recent.length) * 100) + '%）：剧情在原地打转。用时间跳跃把日常压成一两句过渡，直接推进到下一个有戏的节点；或开新方向、引爆旧钩子。不许把一日拆成数轮写。');
  }

  // 选项检查已移除：模型自主决定交互形式，不再强制固定格式

  return formatPulse(sections, turn);
}

function formatPulse(sections: string[], turn: number): string {
  if (!sections.length) return '';
  return '# 剧情脉搏（引擎自动检查，与清账日互补：清账管账实，脉搏管剧情）\n'
    + '以下是基于' + (turn < PULSE_WINDOW ? '开局以来的记录' : '最近 ' + PULSE_WINDOW / 2 + ' 轮及现有记录') + '的排查线索；核对后优先处理与当前因果相符的事项，无需向玩家解释。\n\n'
    + sections.join('\n\n');
}
