// 开局底牌抽奖机测试（雷总 11-23 令）：创角幕抽签定开局大来头，不合用可重抽，至多 3 抽。
// 运行：npx -y tsx --test tests/openingDraw.test.ts
import { execTool } from '../src/wanshi/core/tools';
import { OPENING_CARDS } from '../src/wanshi/text/openingPool';
import { newGameState } from '../src/wanshi/types';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Engine } from '../src/wanshi/core/engine';
import { buildMemoryContext } from '../src/wanshi/core/prompt';
import { saveApiProfile } from '../src/wanshi/core/storage';

let pass = 0;
let failCount = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + String(extra).slice(0, 400) : '')); }
}

const mem = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).window = {
  localStorage: {
    getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
    setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  },
};

const g = newGameState();

// ① 首抽：返回一张池内底牌，带「该还的债」
const r1 = execTool(g, 'opening_draw', {});
check('首抽返回底牌', r1.includes('【开局底牌·第 1 抽】'), r1);
check('底牌在池内', OPENING_CARDS.some(c => r1.includes(c.name)), r1);
check('底牌自带该还的债', r1.includes('该还的债'), r1);

// ② 重抽：换一张，不与已抽重复
const r2 = execTool(g, 'opening_draw', {});
check('重抽为第 2 抽', r2.includes('第 2 抽'), r2);
const n1 = (g.openingDraws || [])[0];
const n2 = (g.openingDraws || [])[1];
check('重抽换到不同底牌', n1 !== n2, n1 + ' vs ' + n2);

// ③ 第 3 抽后封顶：再抽返回最近一次底牌，不再消耗
const r3 = execTool(g, 'opening_draw', {});
check('第 3 抽正常', r3.includes('第 3 抽'), r3);
const r4 = execTool(g, 'opening_draw', {});
check('抽满后提示封顶', r4.includes('抽满 3 次'), r4);
check('封顶后以最近底牌为准', r4.includes((g.openingDraws || [])[2]), r4);
check('封顶后不再新增记录', (g.openingDraws || []).length === 3, String((g.openingDraws || []).length));

// ④ 池子规模：20–40 张，大来头与平凡出身混编（2026-11-25 删 10 张差事底盘后剩 26 张）
check('底牌池 20–40 张', OPENING_CARDS.length >= 20 && OPENING_CARDS.length <= 40, String(OPENING_CARDS.length));
check('含平凡出身', OPENING_CARDS.some(c => c.text.startsWith('平凡出身')), 'no ordinary card');
check('含大来头', OPENING_CARDS.some(c => !c.text.startsWith('平凡出身')), 'no big card');

// ⑤ 跨局防重复：新开一局，首抽不得与最近 5 局抽中的底牌相同；旧版只存一张的仍认
const lastGameCard = (g.openingDraws || [])[2];
const recentFive = OPENING_CARDS.slice(0, 5).map(c => c.name);
let crossRepeat = false;
for (let i = 0; i < 30; i++) {
  mem.set('wanshi_opening_last_card', JSON.stringify(recentFive));
  const gk = newGameState();
  execTool(gk, 'opening_draw', {});
  if (recentFive.includes((gk.openingDraws || [])[0])) { crossRepeat = true; break; }
}
check('跨局首抽不与最近 5 局重复', !crossRepeat, recentFive.join(','));
check('最近 5 张已记录', (() => { try { const a = JSON.parse(mem.get('wanshi_opening_last_card') || '[]'); return Array.isArray(a) && a.length <= 5; } catch { return false; } })(), mem.get('wanshi_opening_last_card'));
// 旧版单张格式兼容
let oldFormatRepeat = false;
for (let i = 0; i < 30; i++) {
  mem.set('wanshi_opening_last_card', lastGameCard);
  const gk = newGameState();
  execTool(gk, 'opening_draw', {});
  if ((gk.openingDraws || [])[0] === lastGameCard) { oldFormatRepeat = true; break; }
}
check('旧版单张记录仍防重复', !oldFormatRepeat, lastGameCard);

test('记忆只注入最近一张底牌的完整牌面', () => {
  const state = newGameState();
  const [previous, current] = OPENING_CARDS;
  state.openingDraws = [previous.name, current.name];
  const context = buildMemoryContext(state);
  assert.ok(context.includes(current.name) && context.includes(current.text));
  assert.ok(!context.includes(previous.name) && !context.includes(previous.text));
});

test('创角首个请求就看到底牌；不调工具只抽一次，重抽后不再发送旧牌面', async mock => {
  saveApiProfile({ name: 'test', url: 'https://example.invalid/v1', key: 'mock', model: 'mock' });
  const requests: { messages: { role: string; content: string }[] }[] = [];
  const frames: object[] = [];
  mock.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    const frame = frames.shift() ?? { delta: { content: '创角正文' }, finish_reason: 'stop' };
    return new Response('data: ' + JSON.stringify({ choices: [frame] }) + '\n\ndata: [DONE]\n\n');
  });
  const errors: string[] = [];
  const noop = () => {};
  const engine = new Engine({ onDelta: noop, onThinkToken: noop, onStatus: noop, onThinking: noop,
    onClearThinking: noop, onPhase: noop, onError: error => errors.push(error), onNotice: noop, onDone: noop });
  const state = newGameState();
  await engine.send(state, '开始创角');
  assert.equal(state.openingDraws?.length, 1);
  const first = OPENING_CARDS.find(card => card.name === state.openingDraws?.[0])!;
  assert.ok(requests[0].messages[0].content.includes(first.name) && requests[0].messages[0].content.includes(first.text));
  assert.equal(state.messages[1].content, '创角正文');

  // Stage 2 第一批：按需工具须先搜后调——第 0 圈先搜 opening_draw，第 1 圈重抽第二张，
  // 第 2 圈重抽第三张，第 3 圈出正文。请求下标比原来顺移一位。
  for (const frame of [
    { delta: { tool_calls: [{ index: 0, id: 'search_opening', function: { name: 'tool_search', arguments: '{"query":"opening_draw"}' } }] }, finish_reason: 'tool_calls' },
    { delta: { tool_calls: [{ index: 0, id: 'draw_second', function: { name: 'opening_draw', arguments: '{}' } }] }, finish_reason: 'tool_calls' },
    { delta: { tool_calls: [{ index: 0, id: 'draw_third', function: { name: 'opening_draw', arguments: '{}' } }] }, finish_reason: 'tool_calls' },
  ]) frames.push(frame);
  await engine.send(state, '继续创角');
  assert.deepEqual(errors, []);
  assert.equal(state.openingDraws?.length, 3);
  const [, secondName, thirdName] = state.openingDraws!;
  const second = OPENING_CARDS.find(card => card.name === secondName)!;
  const third = OPENING_CARDS.find(card => card.name === thirdName)!;
  assert.ok(requests[3].messages[0].content.includes(second.text));
  assert.ok(requests[4].messages[0].content.includes(third.text));
  assert.ok(requests[4].messages.every(message => !message.content.includes(first.text) && !message.content.includes(second.text)));
});

console.log('pass=' + pass + ' fail=' + failCount);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
