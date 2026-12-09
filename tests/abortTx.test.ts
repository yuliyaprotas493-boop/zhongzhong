// MEMORY-2.1-02 Abort 中断时 parser 部分变更回滚专项测试（Node 直跑，零测试框架依赖）
// 覆盖任务书 8 项：[背包] 半截 Abort / [状] Abort / 多标签连续 Abort / 完整解析正常提交 /
//       Abort 后再次发送新请求 / Abort 后重新加载存档 / Abort 与 Event Log 写入交错 /
//       连续多次中断无残留。附：onError 写脏后 onDone 回滚、历史回合不被误回滚、回放路径不开事务。
// 每项均对比中断前后 GameState 关键字段快照（stats/decisions/ledger/dash/chronicle/cultivation/eventLog 等）。
// 事务边界：流式解析会话（BlockParser 首次 push 自动开启）——工具轮变更不纳入（EVENT-FIX-04 保留语义）。
// 运行：npx esbuild tests/abortTx.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { BlockParser, newCtx, type ParseCtx } from '../src/wanshi/protocol/parser';
import { Engine } from '../src/wanshi/core/engine';
import { saveApiProfile, newSlot, saveState, loadSaves, loadState } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};

let pass = 0;
let failCount = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); }
}

/** 关键状态快照（任务要求：对比中断前后关键字段，验证没有部分提交） */
function snap(st: GameState) {
  return {
    stats: { ...st.stats },
    decisionsLen: st.decisions.length,
    decisions: st.decisions.map(d => d.type + '|' + d.text.slice(0, 40)),
    ledger: st.ledger ? st.ledger.entries.map(e => e.kind + e.amount + e.desc) : [],
    dashItems: (st.dash?.items || []).map(i => i.name + ':' + i.qty + ':' + i.desc).join(','),
    dashPeople: (st.dash?.people || []).map(p => p.name + ':' + p.val).join(','),
    chronicle: JSON.stringify(st.chronicle),
    chronicleTurns: st.chronicleTurns,
    cultivation: st.cultivation ? JSON.stringify(st.cultivation) : '',
    character: JSON.stringify(st.character),
    ended: st.ended,
    phase: st.phase,
    events: (st.eventLog?.events || []).map(e => e.id + (e.interrupted ? '!中断' : '')),
  };
}

/* ============ 第一部分：BlockParser 事务单元（场景 1-4、8 及补充路径） ============ */

/** 模拟真实收尾顺序：onError（可写脏）→ onDone{ 回滚/提交 → 冲刷 → saveState } */
function finishAbort(p: BlockParser, st: GameState, errText?: string): void {
  if (errText) p.push('[错误] ' + errText, true); // engine catch → hooks.onError（此时事务未回滚）
  p.rollbackTx();
  p.push('', true); // onDone 冲刷：aborted 态必须整体跳过
  saveState(st);
}
function finishCommit(p: BlockParser, st: GameState): void {
  p.commitTx();
  p.push('', true);
  saveState(st);
}

function bagItem(name: string, qty: number, desc: string) { return { name, qty, desc }; }

console.log('== 场景 1：[背包] 解析到一半时 Abort ==');
{
  const st = newGameState();
  st.dash.items = [bagItem('丹药', 2, '回气丹'), bagItem('旧剑', 1, '凡铁')];
  const before = snap(st);
  const p = new BlockParser(newCtx(st));
  p.push('正文一行。\n');                                  // 已解析（纯正文，无副作用）
  p.push('[背包] 行囊::灵剑:1:长剑,丹');                    // 半截行：卡在 buffer，尚未解析
  finishAbort(p, st, '接口出错：连接中断');                  // onError 先冲刷半截（写脏）→ onDone 回滚
  const after = snap(st);
  check('1a 半截背包未替换（原行囊原样保留，无截断残名）', after.dashItems === before.dashItems && after.dashItems.includes('丹药:2') && !after.dashItems.includes('灵剑'), { before: before.dashItems, after: after.dashItems });
  check('1b onError 冲刷造成的写脏已被回滚（stats/decisions 干净）', JSON.stringify(after.stats) === JSON.stringify(before.stats) && after.decisionsLen === before.decisionsLen);
  check('1c 回滚后存档无残留（saveState 保存的是干净状态）', JSON.stringify(after) === JSON.stringify(before));
  // 半截变体：整行已解析但列表本身只有半截（AI 输出中途被打断）
  const st2 = newGameState();
  st2.dash.items = [bagItem('丹药', 2, '回气丹')];
  const b2 = snap(st2);
  const p2 = new BlockParser(newCtx(st2));
  p2.push('[背包] 行囊::灵剑:1:长剑\n');                    // 完整行已解析 → dash 已被半份列表替换
  check('1d 前置确认：完整半份列表在流式中已生效（正是缺陷现场）', st2.dash.items.length === 1 && st2.dash.items[0].name === '灵剑', st2.dash.items);
  finishAbort(p2, st2);
  check('1e 半份替换整体回滚（原行囊恢复）', snap(st2).dashItems === b2.dashItems, snap(st2).dashItems);
}

console.log('== 场景 2：[状] 解析完成前 Abort ==');
{
  const st = newGameState();
  const before = snap(st);
  const p = new BlockParser(newCtx(st));
  p.push('[状] 心性+2 身体-1\n');                           // 已完整解析 → 已结算（缺陷现场）
  check('2a 前置确认：流式中五维已实时结算', st.stats.mood === before.stats.mood + 2 && st.stats.health === before.stats.health - 1, st.stats);
  p.push('[状] 见识');                                      // 半截行卡在 buffer
  finishAbort(p, st);
  const after = snap(st);
  check('2b 已结算的五维整体回滚', JSON.stringify(after.stats) === JSON.stringify(before.stats), { before: before.stats, after: after.stats });
  check('2c decisions 无部分提交', after.decisionsLen === before.decisionsLen);
  check('2d lastDeltas 不残留', !st.lastDeltas, st.lastDeltas);
  check('2e 回滚后冲刷不再写入（半截 [状] 未生效）', JSON.stringify(snap(st)) === JSON.stringify(before));
}

console.log('== 场景 3：多标签连续执行时 Abort ==');
{
  const st = newGameState();
  st.chronicle['主线'] = '旧进度';
  st.cultivation = { realm: '炼气', realmTier: '九层', updatedAtTurn: 0 };
  const before = snap(st);
  const p = new BlockParser(newCtx(st));
  p.push('# 第一章\n正文开场。\n[状] 心性+2\n[账] 收 5 :: 卖药\n[勘误] 一处更正\n[卷宗] 主线::新进度\n[境] 境界::筑基·中期\n[角色] 姓名::张三\n[背包] 行囊::灵剑:1:长');
  finishAbort(p, st, '接口超过 120 秒没有任何回应');
  const after = snap(st);
  const untouched = JSON.stringify(after) === JSON.stringify(before);
  check('3a 全部标签整体回滚（五维/账目/勘误/卷宗/修行/名籍/背包）', untouched, { before, after });
  check('3b 突破事件随事务回滚而消失（[境] 落的事件未提交）', (st.eventLog?.events || []).length === 0, st.eventLog);
  check('3c ended/phase 保持初值（未被污染）', after.ended === false && after.phase === 'character', { ended: after.ended, phase: after.phase });
}

console.log('== 场景 4：完整解析成功后正常提交 ==');
{
  const st = newGameState();
  const p = new BlockParser(newCtx(st));
  const text = '正文。\n[状] 心性+2 身体-1\n[账] 收 5 :: 卖药\n[境] 境界::筑基·中期\n[角色] 姓名::张三\n[卷宗] 主线::初入山门\n[勘误] 旧账有误\n[背包] 行囊::灵剑:1:长剑,丹药:2:回气丹\n[关系] 赵继安:旧友:60:同门\n';
  p.push(text, true);
  finishCommit(p, st);
  const after = snap(st);
  check('4a 五维结算提交生效', st.stats.mood === 62 && st.stats.health === 59, st.stats);
  check('4b decisions/账目全部落库', after.decisionsLen === 2 && after.ledger.length === 1, after);
  check('4c 修行/名籍/卷宗/勘误/背包/关系全部落库', after.cultivation.includes('筑基') && after.character.includes('张三') && after.chronicle.includes('初入山门') && after.dashItems.includes('灵剑') && after.dashPeople.includes('赵继安'), after);
  check('4d [境] 提交生效（首次建档基线：cultivation 落库、无突破事件）', st.cultivation!.realm === '筑基' && (st.eventLog?.events || []).length === 0, st.cultivation);
  // 提交后继续 push（下一轮语义）：事务重新开启，写入照常
  p.push('[状] 见识+1\n');
  check('4e 提交后解析继续正常（新一轮事务开启）', st.stats.wisdom === 31, st.stats);
  finishAbort(p, st);
  check('4f 新一轮未提交的写入可独立回滚', st.stats.wisdom === 30, st.stats);
}

console.log('== 场景 8：连续多次中断，不产生状态残留 ==');
{
  const st = newGameState();
  st.dash.items = [bagItem('丹药', 2, '回气丹')];
  const origin = snap(st);
  for (let i = 0; i < 3; i++) {
    const p = new BlockParser(newCtx(st));
    p.push('第' + i + '轮正文。\n[状] 心性+' + (i + 3) + '\n[账] 收 ' + (i + 1) + ' :: 第' + i + '笔\n[背包] 行囊::残剑:1:半截');
    finishAbort(p, st);
    const after = snap(st);
    check('8' + 'abc'[i] + ' 第' + (i + 1) + '次中断后状态与最初完全一致', JSON.stringify(after) === JSON.stringify(origin), { round: i, after });
  }
}

console.log('== 附：回放路径不开事务（MEMORY-2.1-01 行为不变） ==');
{
  const st = newGameState();
  st.decisions.push({ type: 'state', text: '首次结算', at: 1 });
  const ctx: ParseCtx = newCtx(st, 1);
  const p = new BlockParser(ctx);
  p.push('[状] 心性+2\n', true);
  check('A1 回放不写状态（既有守卫）', st.stats.mood === 60, st.stats);
  check('A2 回放路径无事务对象', ctx.tx === undefined, ctx.tx);
  const ctx2 = newCtx(st, 1);
  new BlockParser(ctx2).rollbackTx(); // 回放 parser 误调回滚：无事务则无副作用
  check('A3 回放 parser 回滚调用安全（无事务时为空操作）', ctx2.tx === undefined && st.stats.mood === 60);
}

/* ============ 第二部分：engine 全链路（场景 5-7） ============ */

const encoder = new TextEncoder();
interface Call { url: string; body: { messages: { role: string; content: string }[]; tools?: unknown } }
let calls: Call[] = [];
let responder: (index: number) => unknown = () => sse('正文');
function streamOf(payload: string): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close(); } });
}
function sse(text: string): unknown {
  const payload = 'data: ' + JSON.stringify({ choices: [{ delta: { content: text }, index: 0 }] }) + '\n\n'
    + 'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\n'
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}
function sseToolCalls(spec: { name: string; args: Record<string, unknown>; draft?: string }): unknown {
  const payload = 'data: ' + JSON.stringify({ choices: [{ delta: { content: spec.draft, tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: spec.name, arguments: JSON.stringify(spec.args) } }] }, index: 0 }] }) + '\n\n'
    + 'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) + '\n\n'
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}
function sseThenAbort(text: string): unknown {
  const chunk = 'data: ' + JSON.stringify({ choices: [{ delta: { content: text }, index: 0 }] }) + '\n\n';
  const err = abortErr();
  const stream = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(chunk)); }, pull(c) { c.error(err); } });
  return { ok: true, status: 200, body: stream, text: async () => '' };
}
function abortErr(): Error { const e = new Error('The user aborted a request.'); e.name = 'AbortError'; return e; }
(globalThis as unknown as Record<string, unknown>).fetch = async (url: unknown, init: { body: string }) => {
  const i = calls.length;
  calls.push({ url: String(url), body: JSON.parse(init.body) });
  return responder(i);
};

saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

/* 模拟 App.vue 接线（MEMORY-2.1-02 onDone 三步）：事务结算 → 冲刷 → 保存 */
let curParser: BlockParser | null = null;
let draftState: GameState | null = null;
let lastDone: { raw: string; committed: boolean } | null = null;
const errors: string[] = [];
const notices: string[] = [];
const engine = new Engine({
  onDelta(t) { curParser?.push(t); },
  onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
  onError(t) { errors.push(t); },
  onNotice(t) { notices.push(t); },
  onDiscardDraft() {
    curParser?.rollbackTx();
    if (draftState) curParser = new BlockParser(newCtx(draftState));
  },
  onDone(raw, committed) {
    lastDone = { raw, committed };
    if (committed) {
      curParser?.push('', true);
      curParser?.commitTx();
    } else curParser?.rollbackTx();
    saveState((curParser as unknown as { ctx: ParseCtx }).ctx.state);
    curParser = null;
  },
});
engine.getWorlds = () => [];

async function main() {
  console.log('== 场景 5：Abort 后再次发送新请求（全链路） ==');
  {
    const st = newGameState();
    calls = []; errors.length = 0; lastDone = null;
    let stage = 0;
    responder = () => { stage++; return stage === 1 ? sseThenAbort('[状] 心性+5\n[账] 收 9 :: 半截账\n[背包] 行囊::残珠:1:半截') : sse('[状] 心性+2'); };
    curParser = new BlockParser(newCtx(st));
    await engine.send(st, 'u1');
    check('5a 第一轮 committed=false（正文未持久化）', lastDone?.committed === false, lastDone);
    check('5b 半截变更已回滚（mood/decisions/账目干净）', st.stats.mood === 60 && st.decisions.length === 0 && !st.ledger, { stats: st.stats, decisions: st.decisions.length });
    check('5c abort 轮主持消息不入列（既有语义）', st.messages.length === 1 && st.messages[0].role === 'user');
    curParser = new BlockParser(newCtx(st));
    await engine.send(st, 'u2');
    check('5d 第二轮正常提交（committed=true）', lastDone?.committed === true, lastDone);
    check('5e 新请求结算生效且不带第一轮残留（mood=62 而非 67）', st.stats.mood === 62, st.stats);
    check('5f decisions 只有一轮的一份', st.decisions.length === 1, st.decisions);
  }

console.log('== 场景 6：Abort 后重新加载存档 ==');
{
  loadSaves();
  const slot = newSlot('回滚测试');
  const st = newGameState();
  slot.state = st;
  st.dash.items = [bagItem('丹药', 2, '回气丹')];
    st.chronicle['主线'] = '旧进度';
    calls = []; lastDone = null;
    responder = () => sseThenAbort('[状] 心性+8\n[背包] 行囊::废铁:1:残\n[勘误] 半截勘误\n');
    curParser = new BlockParser(newCtx(st));
    await engine.send(st, 'u1');
    check('6a 中断轮已回滚', lastDone?.committed === false && st.stats.mood === 60 && st.dash.items[0].name === '丹药', { stats: st.stats, items: st.dash.items });
    const before = snap(st);
    loadSaves(); // 模拟重启
    const loaded = loadState()!;
    const after = snap(loaded);
    check('6b 存档往返后无部分提交（JSON 全量对比）', JSON.stringify(after) === JSON.stringify(before), { before, after });
  }

  console.log('== 场景 7：Abort 与 Event Log 写入交错（全链路） ==');
  {
    const st = newGameState();
    st.cultivation = { realm: '炼气', realmTier: '九层', updatedAtTurn: 0 };
    calls = []; errors.length = 0; lastDone = null;
    let stage = 0;
    responder = () => { stage++; return stage === 1 ? sseToolCalls({ name: 'tool_search', args: { query: 'ev_record' } }) : stage === 2 ? sseToolCalls({ name: 'ev_record', args: { kind: 'promise', summary: '与赵继安约定护送' } }) : sseThenAbort('[境] 境界::筑基·中期\n[状] 心性+3'); };
    curParser = new BlockParser(newCtx(st));
    await engine.send(st, 'u1');
    check('7a 工具轮事件保留（不因 parser 回滚被误删）', st.eventLog!.events.length === 1 && st.eventLog!.events[0].summary === '与赵继安约定护送', st.eventLog);
    check('7b 工具事件已打中断标记（EVENT-FIX-04 语义保持）', st.eventLog!.events[0].interrupted === true && !!st.eventLog!.events[0].reqId, st.eventLog!.events[0]);
    check('7c 正文轮 [境] 突破事件随事务回滚而消失（未提交不落条）', st.eventLog!.events.length === 1, st.eventLog!.events.map(e => e.summary));
    check('7d 正文轮状态回滚（cultivation 仍炼气九层、mood 不变）', st.cultivation!.realm === '炼气' && st.stats.mood === 60, { cult: st.cultivation, stats: st.stats });
    // 对照组：同样内容正常完成 → 突破事件正常落条
    const st2 = newGameState();
    st2.cultivation = { realm: '炼气', realmTier: '九层', updatedAtTurn: 0 };
    calls = []; lastDone = null;
    stage = 0;
    responder = () => { stage++; return stage === 1 ? sseToolCalls({ name: 'tool_search', args: { query: 'ev_record' } }) : stage === 2 ? sseToolCalls({ name: 'ev_record', args: { kind: 'promise', summary: '对照组承诺' } }) : sse('[境] 境界::筑基·中期'); };
    curParser = new BlockParser(newCtx(st2));
    await engine.send(st2, 'u1');
    check('7e 对照：正常完成时突破事件正常提交（realmChanged 事件落条）', st2.eventLog!.events.length === 2 && st2.eventLog!.events.some(e => e.summary.includes('境界突破')), st2.eventLog!.events.map(e => e.summary));
    const breakthrough = st2.eventLog!.events.find(event => event.summary.includes('境界突破'));
    check('7g 无尾换行的突破事件仍关联正确请求及消息下标', breakthrough?.turn === st2.messages.length - 1 && !!breakthrough.reqId, breakthrough);
    check('7f 对照：状态与事件同批提交', st2.cultivation!.realm === '筑基' && lastDone?.committed === true);
  }

  console.log('== 附：历史回合不被误回滚（全链路） ==');
  {
    const st = newGameState();
    calls = []; lastDone = null;
    let stage = 0;
    responder = () => { stage++; return stage === 1 ? sse('[状] 心性+2\n[账] 收 5 :: 第一幕账目') : sseThenAbort('[状] 心性+9\n[背包] 行囊::残玉:1:半截'); };
    curParser = new BlockParser(newCtx(st));
    await engine.send(st, 'u1');           // 第一幕：完整提交
    const afterFirst = snap(st);
    const firstLedger = JSON.stringify(st.ledger);
    check('H1 第一幕完整提交', lastDone?.committed === true && st.stats.mood === 62 && st.decisions.length === 2, afterFirst);
    curParser = new BlockParser(newCtx(st));
    await engine.send(st, 'u2');           // 第二幕：abort
    check('H2 第二幕中断已回滚（不叠加：与第一幕完全一致）', st.stats.mood === 62 && st.decisions.length === afterFirst.decisionsLen && !st.dash.items.some(i => i.name === '残玉'), { mood: st.stats.mood, decisions: st.decisions.length, items: st.dash.items });
    check('H3 第一幕已提交状态原样保留', st.stats.mood === afterFirst.stats.mood && JSON.stringify(st.ledger) === firstLedger && st.ledger!.entries.length === 1, st.ledger);
    loadSaves();
    const loaded = loadState()!;
    check('H4 重载后历史回合状态完整（含第一幕账目）', loaded.stats.mood === 62 && loaded.ledger!.entries.length === 1 && loaded.decisions.length === 2, { stats: loaded.stats, ledger: loaded.ledger });
  }

  {
    const st = newGameState();
    draftState = st;
    calls = [];
    curParser = new BlockParser(newCtx(st));
    responder = index => index === 0
      ? sseToolCalls({ name: 'tool_search', args: { query: 'ev_record' } })
      : index === 1
      ? sseToolCalls({ name: 'ev_record', args: { kind: 'promise', summary: '保留工具轮承诺' }, draft: '[状] 心性+6\n' })
      : sse('[章] 1::山门\n正式正文。\n[状] 心性+1');
    await engine.send(st, 'u1');
    check('草稿不结算，正式正文的章标题和五维正常提交', st.stats.mood === 61 && st.messages.at(-1)?.content.startsWith('[章] 1::山门') === true, st.stats);
    check('废弃草稿不会回滚后续工具的承诺', st.eventLog!.events.some(event => event.summary === '保留工具轮承诺'));
    draftState = null;
  }

  console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
  if (failCount > 0) throw new Error(failCount + ' 项断言失败');
}

main().catch(e => { console.error('测试执行异常：', e); throw e; });
