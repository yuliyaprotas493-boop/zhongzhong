// 稳定轮号 + 摘要本地回填回归：盖章不重排、旧档回填、[报] 承诺/钩子/变化入摘要、
// 存量剥字段补写、编辑重提、partial 回填/planning 不成轮、boundary 不复活、
// 删消息重映射、静默续写不占轮、read_history 边界与空号、[报] 立账人生轮换算。
// 运行：bun tests/stable-round-summary-backfill.mjs
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
getItem: k => store.has(k)? store.get(k): null,
setItem: (k, v) => store.set(k, String(v)),
removeItem: k => store.delete(k),
};

const { backfillHistorySummaries, coveredAssistantIndices, historySummaryLines, parseSummaryBlock, roundPairs, writeHistorySummary} =
await import('../src/wanshi/core/historySummary.ts');
const { backfillMessageIdentity, remapAfterMessageRemoval, stampNewMessage} =
await import('../src/wanshi/core/messageIdentity.ts');
const { toApiMessages} = await import('../src/wanshi/core/engine.ts');

const user = (input, stage = '人生 · 自由行动') => ({
role: 'user',
content: JSON.stringify({ 玩家输入: input, 当前阶段: stage}),
});
const asst = (text) => ({ role: 'assistant', content: text});
const summary = (n) => `正文${n}。\n[摘要] 决定:: 做事${n} | 承诺:: 新承诺：还钱${n}，2轮内 | 钩子:: 新钩子：追查${n}，3轮内 | 变化:: 局面变化${n}`;
function lifeState(rounds, extra = {}) {
const messages = [];
for (let i = 1; i <= rounds; i++) messages.push(user(`行动${i}`), asst(summary(i)));
return { phase: 'life', step: 0, character: {}, stats: {}, messages, decisions: [], dash: { items: [], people: []}, chronicle: {}, chronicleTurns: 0, ended: false, updatedAt: null,...extra};
}

// 1 旧档无摘要：回填后 covered/lines 非空，轮号盖章，连跑两次逐字不变
{
const st = lifeState(8);
assert.equal(coveredAssistantIndices(st).length, 0);
backfillHistorySummaries(st);
assert.ok(coveredAssistantIndices(st).length >= 4, 'backfilled covered');
const lines = historySummaryLines(st);
assert.ok(lines.some(l => l.startsWith('第1轮·')), 'round prefix');
assert.ok(lines.some(l => l.includes('承诺：')), 'promise in lines');
assert.deepEqual(roundPairs(st).map(p => p.round), [1, 2, 3, 4, 5, 6, 7, 8]);
assert.ok(st.messages.every(m => m.id && m.turnId && m.round), 'identity stamped');
const snap = JSON.stringify(st);
backfillHistorySummaries(st);
assert.equal(JSON.stringify(st), snap, 'idempotent');
console.log('old-save backfill OK');
}

// 2 [报] 轮：承诺/钩子/变化多行合并入摘要；存量剥字段记录补写
{
const st = lifeState(6);
st.messages[11] = asst('正文。\n[报]\n决定|去码头\n承诺|还船钱\n承诺|送药\n钩子|查失踪船\n变化|码头封了');
backfillHistorySummaries(st);
const rec = st.historySummaries[11];
assert.ok(rec.promise.includes('还船钱') && rec.promise.includes('送药'), 'report promises merged');
assert.ok(rec.hook.includes('查失踪船'), 'report hook');
assert.equal(rec.change, '码头封了');
// 剥字段后 writeHistorySummary 必须补写（幂等判定漏字段回归）
delete rec.promise; delete rec.hook; delete rec.change;
assert.equal(writeHistorySummary(st, 11), true);
assert.ok(st.historySummaries[11].promise.includes('还船钱'), 'stripped fields rewritten');
console.log('report summary OK');
}

// 3 [摘要] 宽容解析：全角括号、单冒号、值内 |、无。/沿用、多行更正
{
const out = parseSummaryBlock('- 【摘要】承诺：还钱|钩子：查船|变化：无。\n[摘要] 钩子:: 新钩子：改查仓库 | 变化:: 沿用');
assert.equal(out.promise, '还钱');
assert.equal(out.hook, '新钩子：改查仓库');
assert.equal(out.change, undefined);
console.log('summary tolerant parse OK');
}

// 4 编辑正文后回填重提；partial 回填；planning 不成轮；boundary 前不回填
{
const st = lifeState(8);
backfillHistorySummaries(st);
st.messages[3].content = summary(2).replace('正文2', '改过的正文');
backfillHistorySummaries(st);
assert.ok(coveredAssistantIndices(st).includes(3), 'edited round covered again');

const st2 = lifeState(6);
st2.messages.push(user('行动7'), { role: 'assistant', content: '半截正文', silent: true});
st2.messages.push(user('行动8'), { role: 'assistant', content: '企划', planning: true});
backfillHistorySummaries(st2);
assert.ok(st2.historySummaries[13], 'partial backfilled');
assert.equal(roundPairs(st2).length, 7, 'planning not a round');

const st3 = lifeState(8, { timeline: { boundary: 5, memory: [], checkpointTurn: 0, iteration: 1}});
backfillHistorySummaries(st3);
assert.equal(st3.historySummaries[1], undefined, 'boundary not revived');
assert.ok(st3.historySummaries[7], 'after boundary backfilled');
console.log('edit/partial/planning/boundary OK');
}

// 5 稳定轮号：删一轮留空号不重排；静默续写不占轮；新消息盖章不复用空号
{
const st = lifeState(9);
backfillHistorySummaries(st);
st.messages.splice(4, 2); // 删第3轮
remapAfterMessageRemoval(st, new Set([4, 5]));
assert.deepEqual(roundPairs(st).map(p => p.round), [1, 2, 4, 5, 6, 7, 8, 9], 'gap kept');
backfillHistorySummaries(st);
assert.deepEqual(roundPairs(st).map(p => p.round), [1, 2, 4, 5, 6, 7, 8, 9], 'backfill keeps gap');
assert.ok(historySummaryLines(st).some(l => l.startsWith('第4轮·')), 'address stable');

const cont = lifeState(3);
backfillMessageIdentity(cont);
cont.messages.push({ role: 'user', content: JSON.stringify({ 玩家输入: '继续', 当前阶段: '人生 · 自由行动'}), silent: true});
cont.messages.push(asst('续写正文'));
assert.equal(roundPairs(cont).length, 3, 'continue not new round');

const fresh = lifeState(2);
backfillMessageIdentity(fresh);
const m = stampNewMessage(fresh, user('新行动'));
assert.equal(m.round, 3);
assert.ok(m.id.startsWith('w1:message:') && m.turnId.startsWith('w1:turn:'));
const api = toApiMessages([{ role: 'user', content: 'x', id: m.id, turnId: m.turnId, round: 3}]);
assert.deepEqual(Object.keys(api[0]).sort(), ['content', 'role'], 'identity stripped from api');
console.log('stable round OK');
}

// 6 删坏消息重映射：摘要键/boundary/event turn 平移，被删摘要删键
{
const st = lifeState(6, { timeline: { boundary: 5, memory: [], checkpointTurn: 0, iteration: 1}});
backfillHistorySummaries(st);
st.eventLog = { events: [{ id: 'E1', turn: 7, at: 0, kind: 'world', summary: '事', importance: 2}]};
st.messages.splice(2, 1);
remapAfterMessageRemoval(st, new Set([2]));
assert.equal(st.timeline.boundary, 4);
assert.equal(st.eventLog.events[0].turn, 6);
assert.ok(st.historySummaries[6], 'summary key shifted');
assert.equal(st.historySummaries[6].assistantIndex, 6);
console.log('remap OK');
}

// 7 read_history：boundary 末轮拒绝、空号明说、按稳定轮号读
{
const { GAME_TOOL_REGISTRATIONS} = await import('../src/wanshi/core/kernel/toolRegistry.ts');
const readHistory = GAME_TOOL_REGISTRATIONS.find(r => r.name === 'read_history').handler;
const st = lifeState(4, { timeline: { boundary: 7, memory: [], checkpointTurn: 0, iteration: 1}});
backfillHistorySummaries(st);
const denied = readHistory(st, { round: 1}, {});
assert.ok(denied.includes('不可读') && denied.includes('尚无可读'), `boundary denied: ${denied}`);
const st2 = lifeState(4);
backfillHistorySummaries(st2);
st2.messages.splice(2, 2);
remapAfterMessageRemoval(st2, new Set([2, 3]));
assert.ok(readHistory(st2, { round: 2}, {}).includes('留空'), 'gap round explicit');
assert.ok(readHistory(st2, { round: 3}, {}).includes('正文3'), 'stable round readable');
console.log('read_history OK');
}

// 8 [报] 立账人生轮换算：创角 2 轮后首个人生轮立钩，createdRound=1 不是下标
{
  const { applyReportLines, parseReportLines } = await import('../src/wanshi/core/settlement.ts');
  const st = lifeState(0);
  st.messages.push(user('创角一', '创角'), asst('创角正文'), user('创角二', '创角'), asst('创角正文二'));
  st.messages.push(user('行动1'));
  const out = await applyReportLines(st, parseReportLines('正文\n[报]\n钩子|查船\n变化|码头封了').lines, st.messages.length, 0);
  const item = out.previewCandidate.openItems?.[0];
  assert.equal(item.createdRound, 1, 'life round not index');
  assert.ok(!out.previewCandidate.chronicle['大事记']?.includes('变化'), 'change not in chronicle');
  console.log('settlement round conversion OK');
}

console.log('stable-round-summary-backfill PASS');
