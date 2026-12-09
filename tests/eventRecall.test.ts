// MEMORY-05 动态剧情记忆召回与上下文预算测试（Node 直跑，零测试框架依赖）
// 覆盖：NPC 重逢 / 旧承诺被提起 / 物品归还 / 旧任务重新触发 / 伏笔揭晓场景 /
//       多个人物同时出现 / 大量无关近期事件 / 长期重要事件与近期事件竞争预算 / 可观测性报告
// 运行：npx esbuild tests/eventRecall.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { appendEvent } from '../src/wanshi/core/eventLog';
import { buildEventContext, getLastRecallReport, setRecallDebug } from '../src/wanshi/core/factCheck';
import { EVENT_INJECT_MAX_CHARS } from '../src/wanshi/core/eventLog';
import { execTool } from '../src/wanshi/core/tools';
import { ensureTujian, upsertTask } from '../src/wanshi/core/tujian';
import { newGameState, type GameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（与既有测试同口径） —— */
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
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + String(extra).slice(0, 300) : '')); }
}
function setup(): GameState {
  return newGameState();
}
function setTurn(st: GameState, n: number) {
  st.messages = Array.from({ length: n }, (_, i) => ({ role: 'assistant' as const, content: '幕' + i }));
}
function sayPlayer(st: GameState, text: string) {
  st.messages.push({ role: 'user', content: JSON.stringify({ 玩家输入: text }) });
}
function seedPeople(st: GameState, names: string[]) {
  execTool(st, 'tj_upsert_ladder', { category: '人物', name: '凡品', rank: 1, color: '#a9a59b' });
  for (const n of names) execTool(st, 'tj_upsert_entry', { name: n, kind: '人物', grade: '凡品', desc: '江湖人物' });
}

setRecallDebug(false); // 调试默认关闭：不污染玩家可见文本（开启后走 console.debug）

console.log('== 1. NPC 重逢：30 幕前的旧事件经对话召回 ==');
{
  const st = setup();
  seedPeople(st, ['李四']);
  setTurn(st, 40);
  appendEvent(st, { kind: 'relationship', summary: '与李四不打不相识', entities: ['李四'], turn: 10, source: 'ai' });
  for (let t = 31; t <= 42; t++) appendEvent(st, { kind: 'world', summary: '江湖流水' + t, turn: t, source: 'auto', importance: 1 });
  sayPlayer(st, '李四又出现在山门，怎么应对？');
  const ctx = buildEventContext(st);
  check('1a 旧恩怨事件经对话召回（不在最近窗口也能回来）', ctx.includes('不打不相识'), ctx);
  check('1b 近期流水仍兜底', ctx.includes('江湖流水42'), ctx);
  const rep = getLastRecallReport()!;
  check('1c 调试报告标注「对话提及」召回原因', rep.recalled.some(r => r.reason.includes('对话提及「李四」')), rep.recalled);
  check('1d 本轮语境实体含李四', rep.terms.includes('李四'), rep.terms);
}

console.log('== 2. 旧承诺被提起（简述命中，无实体也召回） ==');
{
  const st = setup();
  seedPeople(st, ['李四']);
  setTurn(st, 30);
  appendEvent(st, { kind: 'promise', summary: '曾承诺护送李四返乡', turn: 8, source: 'ai' });
  sayPlayer(st, '还记得护送李四那件事吗？');
  const ctx = buildEventContext(st);
  check('2a 旧承诺经简述提及召回', ctx.includes('护送李四返乡'), ctx);
  const rep = getLastRecallReport()!;
  check('2b 召回原因标注「简述提及」', rep.recalled.some(r => r.reason.includes('简述提及「李四」')), rep.recalled);
}

console.log('== 3. 物品归还：随身物品锚定历史流转 ==');
{
  const st = setup();
  setTurn(st, 25);
  st.dash.items = [{ name: '灵剑', qty: 1, desc: '长剑' }];
  appendEvent(st, { kind: 'item_transfer', summary: '灵剑被当铺代管', entities: ['灵剑'], turn: 5, source: 'ai' });
  appendEvent(st, { kind: 'item_transfer', summary: '灵剑赎回', entities: ['灵剑'], turn: 12, source: 'ai' });
  for (let t = 14; t <= 25; t++) appendEvent(st, { kind: 'world', summary: '流水' + t, turn: t, source: 'auto', importance: 1 });
  const ctx = buildEventContext(st);
  check('3a 两次流转事件经随身物品召回', ctx.includes('当铺代管') && ctx.includes('赎回'), ctx);
  const rep = getLastRecallReport()!;
  check('3b 召回原因标注「关联当前剧情」', rep.recalled.filter(r => r.reason.includes('关联当前剧情「灵剑」')).length === 2, rep.recalled);
}

console.log('== 4. 旧任务重新触发：进行中任务锚定历史事件 ==');
{
  const st = setup();
  setTurn(st, 30);
  upsertTask(ensureTujian(st), { name: '寻药', state: '进行', desc: '为师门寻药' });
  appendEvent(st, { kind: 'quest', summary: '寻药线索初现', entities: ['寻药'], turn: 15, source: 'ai' });
  for (let t = 16; t <= 30; t++) appendEvent(st, { kind: 'world', summary: '流水' + t, turn: t, source: 'auto', importance: 1 });
  const ctx = buildEventContext(st);
  check('4a 进行中任务的早期事件召回', ctx.includes('寻药线索初现'), ctx);
}

console.log('== 5. 未解决伏笔始终可见（无需对话锚点） ==');
{
  const st = setup();
  setTurn(st, 20);
  appendEvent(st, { kind: 'foreshadow', summary: '残符的来历成谜', entities: ['残符'], turn: 3, source: 'ai' });
  for (let t = 9; t <= 20; t++) appendEvent(st, { kind: 'world', summary: '流水' + t, turn: t, source: 'auto', importance: 1 });
  const ctx = buildEventContext(st);
  check('5a 伏笔经「未解决伏笔」档召回', ctx.includes('残符的来历成谜'), ctx);
  const rep = getLastRecallReport()!;
  check('5b 召回原因标注「未解决伏笔」', rep.recalled.some(r => r.reason.includes('未解决伏笔')), rep.recalled);
}

console.log('== 6. 多个人物同时出现 ==');
{
  const st = setup();
  seedPeople(st, ['李四', '王五']);
  setTurn(st, 30);
  appendEvent(st, { kind: 'relationship', summary: '与李四有过节', entities: ['李四'], turn: 6, source: 'ai' });
  appendEvent(st, { kind: 'relationship', summary: '与王五有旧怨', entities: ['王五'], turn: 9, source: 'ai' });
  for (let t = 10; t <= 30; t++) appendEvent(st, { kind: 'world', summary: '流水' + t, turn: t, source: 'auto', importance: 1 });
  sayPlayer(st, '李四和王五都在堂上，先见谁？');
  const ctx = buildEventContext(st);
  check('6a 两个人物的旧事件同时召回', ctx.includes('有过节') && ctx.includes('有旧怨'), ctx);
  const rep = getLastRecallReport()!;
  check('6b 语境实体含两个人物', rep.terms.includes('李四') && rep.terms.includes('王五'), rep.terms);
}

console.log('== 7. 大量无关近期事件不挤占对话相关记忆 ==');
{
  const st = setup();
  seedPeople(st, ['李四']);
  setTurn(st, 45);
  appendEvent(st, { kind: 'relationship', summary: '李四欠下人情', entities: ['李四'], turn: 12, source: 'ai' });
  for (let t = 13; t <= 45; t++) appendEvent(st, { kind: 'world', summary: '无关流水' + t, turn: t, source: 'auto', importance: 1 });
  sayPlayer(st, '李四托人捎话，愿意见一面吗？');
  const ctx = buildEventContext(st);
  check('7a 无关流水中期事件被挡在召回之外', !ctx.includes('无关流水20') && !ctx.includes('无关流水25'), ctx);
  check('7b 对话相关旧事件召回', ctx.includes('李四欠下人情'), ctx);
  const rep = getLastRecallReport()!;
  check('7c 档位过滤计数如实（tierFiltered > 0）', rep.tierFiltered > 0, rep);
}

console.log('== 8. 长期重要事件与近期事件竞争预算 ==');
{
  const st = setup();
  setTurn(st, 80);
  for (let i = 1; i <= 60; i++) appendEvent(st, { kind: 'promise', summary: '长线承诺' + i + '：' + '事'.repeat(46), turn: i, source: 'ai', importance: 3 });
  for (let t = 61; t <= 80; t++) appendEvent(st, { kind: 'world', summary: '近期流水' + t, turn: t, source: 'auto', importance: 1 });
  const ctx = buildEventContext(st);
  const rep = getLastRecallReport()!;
  check('8a 注入不超预算', rep.chars <= EVENT_INJECT_MAX_CHARS, rep.chars);
  check('8b 预算不足事件如实记录（不粗暴截断、不虚报）', rep.budgetDropped.length > 0 && rep.budgetDropped.every(d => d.reason.includes('预算不足')), rep.budgetDropped.length);
  check('8c 已注入行不被截断（无省略号）', !ctx.includes('…'), ctx.length);
  check('8d 长线事实优先于近期流水（预算内尽量多保长线）', rep.recalled.filter(r => r.reason.includes('长期重要')).length >= rep.recalled.filter(r => r.reason.includes('近期连续性')).length, rep.recalled.length);
}

console.log('== 9. 冲突事实保留说明（与 MEMORY-04 联动） ==');
{
  const st = setup();
  setTurn(st, 50);
  appendEvent(st, { kind: 'item_transfer', summary: '玩家重新持有灵剑', entities: ['灵剑'], turn: 20, source: 'auto', importance: 3 });
  appendEvent(st, { kind: 'item_transfer', summary: '灵剑已碎裂', entities: ['灵剑'], turn: 50, source: 'ai', importance: 1 });
  const ctx = buildEventContext(st);
  const rep = getLastRecallReport()!;
  check('9a 已确认事实与待确认叙述同时在场', ctx.includes('重新持有灵剑') && ctx.includes('灵剑已碎裂'), ctx);
  check('9b 待确认事件召回原因标注冲突', rep.recalled.some(r => r.reason.includes('待确认冲突')), rep.recalled);
  check('9c 报告冲突计数与提示透传', rep.pendingConflicts === 1 && Array.isArray(rep.hints), rep.pendingConflicts);
}

console.log('== 10. void 过滤与调试开关 ==');
{
  const st = setup();
  setTurn(st, 5);
  const a = appendEvent(st, { kind: 'world', summary: '有效记录', turn: 1, source: 'auto' }).event!;
  appendEvent(st, { kind: 'world', summary: '作废记录一', turn: 2, source: 'auto' });
  appendEvent(st, { kind: 'world', summary: '作废记录二', turn: 3, source: 'auto' });
  execTool(st, 'ev_revise', { id: (st.eventLog!.events.find(e => e.summary === '作废记录一') || a).id, action: '作废', reason: '误报' });
  execTool(st, 'ev_revise', { id: st.eventLog!.events.find(e => e.summary === '作废记录二')!.id, action: '作废', reason: '误报' });
  buildEventContext(st);
  const rep = getLastRecallReport()!;
  check('10a void 过滤计数如实', rep.voidFiltered === 2, rep.voidFiltered);
  check('10b 作废事件不注入', !buildEventContext(st).includes('作废记录'), undefined);
  check('10c 报告含最终字符数', typeof rep.chars === 'number' && rep.chars > 0, rep.chars);
}

console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
