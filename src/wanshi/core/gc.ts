// 清账日 · 定期盘点（雷总 11-23 令：清账不能只靠自觉，到点必须交作业）
// 借鉴 Obsidian 三件套：孤儿笔记检测（零引用＝死卡候选）、未链接提及（反复提到却没入册的名字）、
// 反向链接意识（下架前先看谁还连着它，见 tools.ts tjDelete）。
// 本模块只生成待清清单注入上下文；裁定与执行仍由 AI 用既有工具（tj_delete / tj_upsert_* / [卷宗删]）完成。
import { peekTujian, type TujianRegistry } from './tujian';
import { ledgerBalanceConflicts } from './ledger';
import type { GameEvent, GameState } from '../types';
import { truncExcerpt } from './mind/omittedNote';

/** 清账周期：每 40 条消息盘点一次（P1-FIX-02：消息口径——幕序 turn 本就是 messages.length，
    一次轮 ≈ 2 条消息（用户 + 主持），40 条消息 ≈ 20 轮） */
export const GC_INTERVAL = 40;
/** 死卡判定：多少条消息未被任何事件提及且零引用（≈30 幕） */
export const GC_ORPHAN_TURNS = 60;
/** 未入册名字：事件实体中出现至少几次才提示 */
export const GC_MENTION_MIN = 2;
/** 归档唤醒：归档条目在最近多少条消息内被提及则提示可回架（≈10 幕） */
export const GC_ARCHIVE_WAKE_TURNS = 20;

/** 事件实体命中条目：名字或别名精确相等（清账口径从严，不做子串容错，避免误判死卡） */
function mentioned(e: GameEvent, name: string, aliases: string[]): boolean {
  const bag = e.entities || [];
  return bag.some(x => x === name || aliases.indexOf(x) >= 0);
}

/** 构建清账日上下文区；未到周期或无可报事项返回 ''（对上下文零改动）。
    P0-FIX-02：本函数为纯函数——只读状态、不推进 gcTurn；周期推进由 markGcDone 在
    本轮正文成功持久化后统一执行。同请求内多轮工具调用反复构建上下文时，清单保持可见不消失；
    fallback 切换重发请求也不会整周期跳过。 */
export function buildGcContext(st: GameState): string {
  const turn = st.messages ? st.messages.length : 0;
  const gcTurn = st.gcTurn || 0;
  if (turn - gcTurn < GC_INTERVAL) return '';
  const reg: TujianRegistry = peekTujian(st);
  const events = st.eventLog && Array.isArray(st.eventLog.events) ? st.eventLog.events.filter(e => e.status !== 'void') : [];
  const sections: string[] = [];

  // ① 死卡候选（孤儿检测）：非归档条目，零引用且长期未被事件提及
  const orphans: string[] = [];
  for (const e of Object.values(reg.entries)) {
    if (e.archived) continue;
    const refs = Object.values(reg.status || {}).some(s => (s.relations || []).some(r => r.target === e.name))
      || Object.values(reg.tasks || {}).some(t => (t.relations || []).some(r => r.target === e.name));
    if (refs) continue;
    // P1-FIX-03：新注册卡保护——刚入册还没来得及出场的条目不算死卡
    if (e.createdTurn && turn - e.createdTurn < GC_ORPHAN_TURNS) continue;
    let last = 0;
    for (const ev of events) if (mentioned(ev, e.name, e.aliases || []) && ev.turn > last) last = ev.turn;
    if (last && turn - last < GC_ORPHAN_TURNS) continue;
    orphans.push(e.name + '（' + e.kind + '·' + e.grade + (last ? '，消息下标 ' + last + '后未再提及' : '，从未被事件提及') + '）');
  }
  if (orphans.length) sections.push('【死卡候选】以下条目零引用且长期未出场，逐张裁定：退场的用 tj_delete 下架，还会登场的保留不动：\n' + orphans.map(x => '· ' + x).join('\n'));

  // ② 待清任务：已完成/已失败的任务挂在修行页
  const doneTasks = Object.values(reg.tasks || {}).filter(t => t.state !== '进行');
  if (doneTasks.length) sections.push('【待清任务】以下任务已完结，确认后用 tj_delete（type 任务）删除：\n' + doneTasks.map(t => '· ' + t.name + '（' + t.state + '）').join('\n'));

  // ③ 账实核对：事件流水报了生死，图鉴卡还在架上（P2-FIX-02：按本名+别名匹配）
  const dead: string[] = [];
  const alive = Object.values(reg.entries).filter(e => !e.archived);
  for (const ev of events) {
    if (ev.kind !== 'death') continue;
    for (const e of alive) if (mentioned(ev, e.name, e.aliases || [])) dead.push(e.name + '（第 ' + ev.turn + ' 轮：' + truncExcerpt(ev.summary, 40) + '）');
  }
  const cashConflicts = [...ledgerBalanceConflicts(st)].flatMap(([name, notes]) => notes.map(note => `${name}（${note}）`));
  if (dead.length || cashConflicts.length) sections.push('【账实核对】请核对下列差异，勿将行囊或图鉴余额补入结构账：\n'
    + [...dead.map(item => `${item}：有生死记录但仍在图鉴架上，请裁定下架或修正事件`), ...cashConflicts].map(item => '· ' + item).join('\n'));

  // ④ 未入册名字（未链接提及）：事件里反复出现却不在图鉴的名字（P2-FIX-02：known 集合含别名）
  const count: Record<string, number> = {};
  const known = new Set<string>();
  for (const e of Object.values(reg.entries)) { known.add(e.name); for (const a of e.aliases || []) known.add(a); }
  for (const k of Object.keys(reg.status || {})) known.add(k);
  for (const k of Object.keys(reg.tasks || {})) known.add(k);
  for (const ev of events) for (const n of ev.entities || []) {
    if (known.has(n) || n.length < 2) continue;
    count[n] = (count[n] || 0) + 1;
  }
  const unlinked = Object.keys(count).filter(n => count[n] >= GC_MENTION_MIN);
  if (unlinked.length) sections.push('【未入册名字】以下名字在事件中反复出现但不在图鉴：还会再登场的用 tj_upsert_entry 入册（品级须先立档），一次性路人可忽略：\n' + unlinked.map(n => '· ' + n + '（出现 ' + count[n] + ' 次）').join('\n'));

  // ⑤ 归档唤醒：归档条目近期被剧情重新提及
  const wake: string[] = [];
  for (const e of Object.values(reg.entries)) {
    if (!e.archived) continue;
    const recent = events.some(ev => ev.turn >= turn - GC_ARCHIVE_WAKE_TURNS && mentioned(ev, e.name, e.aliases || []));
    if (recent) wake.push(e.name);
  }
  if (wake.length) sections.push('【归档唤醒】以下已下架条目近期重新出场，如需回架用同名重注册（tj_upsert_entry）：\n' + wake.map(x => '· ' + x).join('\n'));

  if (!sections.length) return '';
  return '# 清账日（每 ' + GC_INTERVAL + ' 条消息约 ' + GC_INTERVAL / 2 + ' 轮一次的定期盘点；清账不靠记性，到点交作业）\n'
    + '逐条裁定以下事项，直接调用对应工具处理，无需向玩家解释盘点过程；卷宗中对应条目同步用 [卷宗删] 清理。没有需要处理的就跳过。\n'
    + '（若当前处于降级模式没有工具可用，把以下要点记入卷宗，待工具恢复后处理。）\n\n'
    + sections.join('\n\n');
}

/** 周期推进（P0-FIX-02）：由引擎在「清单实际注入过的请求」正文成功持久化后调用——
    距上次盘点满一个周期即记为已盘点。引擎侧先以 buildGcContext 判定到期（gcDue），
    提交成功且 gcDue 为真才调用本函数；无条件推进会让阈值在两次构建之间被跨过，清单永远送不到。
    幂等：同周期内重复调用不重复推进。 */
export function markGcDone(st: GameState): void {
  const turn = st.messages ? st.messages.length : 0;
  const gcTurn = st.gcTurn || 0;
  if (turn - gcTurn >= GC_INTERVAL) st.gcTurn = turn;
}
