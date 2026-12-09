// MEMORY-06 长期剧情一致性保障测试（Node 直跑，零测试框架依赖）
// 覆盖：人物记忆关联（叙述性摘要/非数值化/相关才注入）/ 物品流转一致性（赠予·托付·归还·丢失·销毁 +
//       行囊对账）/ 承诺与未完成事项相关性闸门 / 伏笔追踪（防复发）/ 异常检测（各类型+存档纯度）/
//       多幕连续场景
// 运行：npx esbuild tests/eventConsistency.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { appendEvent } from '../src/wanshi/core/eventLog';
import { buildCharacterDigest, buildFactContext, detectAnomalies, projectFacts, transferDirection } from '../src/wanshi/core/factCheck';
import { buildMemoryContext } from '../src/wanshi/core/prompt';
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

console.log('== 1. 人物记忆关联（叙述性摘要，非好感度数值） ==');
{
  const st = setup();
  seedPeople(st, ['李四']);
  setTurn(st, 25);
  appendEvent(st, { kind: 'relief', summary: '玩家为李四挡下一击', entities: ['李四'], turn: 5, source: 'ai' });
  appendEvent(st, { kind: 'betrayal', summary: '玩家对李四隐瞒货物来历', entities: ['李四'], turn: 12, source: 'ai' });
  appendEvent(st, { kind: 'promise', summary: '答应李四三日内归还青霜剑', entities: ['李四'], turn: 15, source: 'ai' });
  const rel = appendEvent(st, { kind: 'relationship', summary: '与李四反目成仇', entities: ['李四'], turn: 20, source: 'ai' }).event!;
  execTool(st, 'ev_close', { id: rel.id, note: '关系已成定局' });
  sayPlayer(st, '李四叫住了我。');
  const mem = buildMemoryContext(st);
  check('1a 人物记忆区随对话注入', mem.includes('# 人物记忆') && mem.includes('李四：'), mem.length);
  check('1b 既往互动按事件类型叙述（救助/背叛/承诺）', mem.includes('[救助]') && mem.includes('[背叛]') && mem.includes('[承诺]'), mem.length);
  check('1c 已收束关系带已了结标注', mem.includes('·已了结'), mem.length);
  check('1d 非数值化：不出现好感度字段', !mem.includes('好感度'), undefined);
  // 无相关人物 → 零改动
  const st2 = setup();
  setTurn(st2, 5);
  appendEvent(st2, { kind: 'relief', summary: '与路人相遇', entities: ['路人甲'], turn: 3, source: 'ai' });
  check('1e 无相关人物 → 无人物记忆区（零改动）', !buildMemoryContext(st2).includes('# 人物记忆'));
  const st3 = setup();
  seedPeople(st3, ['李四', '王五']);
  setTurn(st3, 30);
  appendEvent(st3, { kind: 'relationship', summary: '与李四结识', entities: ['李四'], turn: 10, source: 'ai' });
  appendEvent(st3, { kind: 'relationship', summary: '与王五结识', entities: ['王五'], turn: 12, source: 'ai' });
  sayPlayer(st3, '李四和王五都在堂上。');
  const mem3 = buildMemoryContext(st3);
  check('1f 至多两位相关人物的摘要并存', (mem3.match(/^- /gm) || []).length === 2 && mem3.includes('李四：') && mem3.includes('王五：'), mem3.length);
}

console.log('== 2. 物品流转一致性 ==');
{
  const st = setup();
  setTurn(st, 50);
  appendEvent(st, { kind: 'item_transfer', summary: '玩家获得灵剑', entities: ['灵剑'], turn: 20, source: 'ai' });
  appendEvent(st, { kind: 'item_transfer', summary: '灵剑赠予 NPC A', entities: ['灵剑'], turn: 50, source: 'ai' });
  st.dash.items = [{ name: '灵剑', qty: 1, desc: '长剑' }];
  const anomalies = detectAnomalies(st);
  const mismatch = anomalies.find(a => a.code === 'item_dash_mismatch');
  check('2a 流转已交出而行囊仍持有 → 高可信异常', !!mismatch && mismatch.confidence === 'high', anomalies);
  const ctx = buildFactContext(st);
  check('2b 异常区注入事实投影（仅提示，不改状态）', ctx.includes('异常（检测结果仅提示') && ctx.includes('灵剑'), ctx.length);
  const conf = execTool(st, 'ev_conflict');
  check('2c ev_conflict 列出异常与建议', conf.includes('item_dash_mismatch') && conf.includes('灵剑'), conf);
  // 归还后行囊一致 → 无异常
  const st2 = setup();
  setTurn(st2, 50);
  appendEvent(st2, { kind: 'item_transfer', summary: '灵剑赠予 NPC A', entities: ['灵剑'], turn: 30, source: 'ai' });
  appendEvent(st2, { kind: 'item_transfer', summary: 'NPC A 将灵剑归还玩家', entities: ['灵剑'], turn: 50, source: 'ai' });
  st2.dash.items = [{ name: '灵剑', qty: 1, desc: '长剑' }];
  check('2d 赠予后归还且行囊持有 → 无归属异常', !detectAnomalies(st2).some(a => a.code === 'item_dash_mismatch' || a.code === 'item_holder_conflict'));
  // 方向判定词汇覆盖
  check('2e 方向判定：托付/丢失/销毁=离开玩家', ['托付给李四保管', '剑在乱军中丢失', '灵剑被熔毁销毁'].map(s => transferDirection(s)).every(d => d === 'away_player'));
  check('2f 方向判定：归还/赎回/夺回=回到玩家', ['李四将剑归还', '从当铺赎回', '玩家夺回灵剑'].map(s => transferDirection(s)).every(d => d === 'to_player'));
  check('2g 方向判定：无法判定如实返回 unknown', transferDirection('灵剑有了新故事') === 'unknown');
  // 同幕方向矛盾
  const st3 = setup();
  setTurn(st3, 50);
  appendEvent(st3, { kind: 'item_transfer', summary: '灵剑赠予 NPC A', entities: ['灵剑'], turn: 50, source: 'ai' });
  appendEvent(st3, { kind: 'item_transfer', summary: '玩家获得灵剑', entities: ['灵剑'], turn: 50, source: 'ai' });
  const conflict = detectAnomalies(st3).find(a => a.code === 'item_holder_conflict');
  check('2h 同幕方向矛盾 → 高可信异常', !!conflict && conflict.confidence === 'high', detectAnomalies(st3));
  // 行囊缺物低可信提示
  const st4 = setup();
  setTurn(st4, 30);
  appendEvent(st4, { kind: 'item_transfer', summary: '玩家获得灵剑', entities: ['灵剑'], turn: 30, source: 'ai' });
  const missing = detectAnomalies(st4).find(a => a.code === 'item_missing_in_dash');
  check('2i 流转入玩家而行囊未见 → 低可信提示', !!missing && missing.confidence === 'low', detectAnomalies(st4));
}

console.log('== 3. 承诺与未完成事项：相关性闸门 ==');
{
  const st = setup();
  seedPeople(st, ['王五']);
  setTurn(st, 40);
  appendEvent(st, { kind: 'promise', summary: '曾答应王五代寻旧谱', entities: ['王五'], turn: 3, source: 'ai' });
  appendEvent(st, { kind: 'promise', summary: '近期答应李四修剑', entities: ['李四'], turn: 38, source: 'ai' });
  st.dash.people = [{ name: '李四', role: '朋友', val: 60, note: '' }];
  let ctx = buildFactContext(st);
  check('3a 久远且无关的承诺本轮不注入', !ctx.includes('代寻旧谱'), ctx.length);
  check('3b 最近活跃的承诺照常注入', ctx.includes('修剑'), ctx.length);
  sayPlayer(st, '对了，王五托我问旧谱的事。');
  ctx = buildFactContext(st);
  check('3c 对话提及后闸门打开（旧承诺回归）', ctx.includes('代寻旧谱'), ctx.length);
  upsertTask(ensureTujian(st), { name: '护送王五', state: '进行' });
  appendEvent(st, { kind: 'quest', summary: '护送王五启程', entities: ['护送王五'], turn: 40, source: 'ai' });
  ctx = buildFactContext(st);
  check('3d 进行中任务始终在投影中（focus 锚定）', ctx.includes('护送王五'), ctx.length);
}

console.log('== 4. 伏笔生命周期：防复发 ==');
{
  const st = setup();
  setTurn(st, 30);
  const f = appendEvent(st, { kind: 'foreshadow', summary: '残符的来历成谜', entities: ['残符'], turn: 5, source: 'ai' }).event!;
  execTool(st, 'ev_close', { id: f.id, note: '师门信物真相大白' });
  let ctx = buildFactContext(st);
  check('4a 已揭晓伏笔保留为已了结事实（不消失）', ctx.includes('残符的来历成谜') && ctx.includes('〔已了结〕'), ctx.length);
  check('4b 无复发时无伏笔异常', !detectAnomalies(st).some(a => a.code === 'foreshadow_retrigger'));
  appendEvent(st, { kind: 'foreshadow', summary: '残符再次显现异光', entities: ['残符'], turn: 30, source: 'ai' });
  const anomaly = detectAnomalies(st).find(a => a.code === 'foreshadow_retrigger');
  check('4c 已收束伏笔再次有效 → 高可信复发异常', !!anomaly && anomaly.confidence === 'high', detectAnomalies(st));
  check('4d 异常建议给出处理指引', (anomaly?.suggestion || '').includes('ev_revise') && (anomaly?.suggestion || '').includes('新事件'), anomaly);
}

console.log('== 5. 异常检测细节与存档纯度 ==');
{
  const st = setup();
  setTurn(st, 45);
  appendEvent(st, { kind: 'death', summary: '马三殒落', entities: ['马三'], turn: 20, source: 'auto', importance: 3 });
  appendEvent(st, { kind: 'relationship', summary: '与马三的旧约被提起', entities: ['马三'], turn: 44, source: 'ai' });
  upsertTask(ensureTujian(st), { name: '护送', state: '进行' });
  appendEvent(st, { kind: 'quest', summary: '任务「护送」完成', entities: ['护送'], turn: 40, source: 'auto' });
  const anomalies = detectAnomalies(st);
  check('5a 死亡后无复活语义的后续互动 → 低可信提示', anomalies.some(a => a.code === 'dead_reappear' && a.confidence === 'low'), anomalies);
  check('5b 任务完成后又进行中 → 低可信提示（账本为准）', anomalies.some(a => a.code === 'task_regress'), anomalies);
  // 复活语义存在时不报死亡重现（MEMORY-04 已处理）
  const st2 = setup();
  setTurn(st2, 60);
  appendEvent(st2, { kind: 'death', summary: '赵继安殒落', entities: ['赵继安'], turn: 40, source: 'auto', importance: 3 });
  appendEvent(st2, { kind: 'world', summary: '赵继安复活归来', entities: ['赵继安'], turn: 60, source: 'ai', importance: 3 });
  check('5c 复活语义存在 → 不报死亡重现异常', !detectAnomalies(st2).some(a => a.code === 'dead_reappear'), detectAnomalies(st2));
  // 承诺反复
  const st3 = setup();
  seedPeople(st3, ['李四']);
  setTurn(st3, 40);
  const p = appendEvent(st3, { kind: 'promise', summary: '答应李四修剑', entities: ['李四'], turn: 10, source: 'ai' }).event!;
  execTool(st3, 'ev_close', { id: p.id, note: '剑已修好' });
  appendEvent(st3, { kind: 'promise', summary: '仍未把修好的剑交给李四', entities: ['李四'], turn: 39, source: 'ai' });
  check('5d 已收束承诺再现有效记录 → promise_renege 提示', detectAnomalies(st3).some(a => a.code === 'promise_renege'), detectAnomalies(st3));
  // 纯度：检测不修改任何状态
  const before = JSON.stringify(st);
  detectAnomalies(st);
  projectFacts(st);
  check('5e 异常检测/投影为纯读取（存档零改动）', JSON.stringify(st) === before);
}

console.log('== 6. 多幕连续场景（50 幕一致性） ==');
{
  const st = setup();
  seedPeople(st, ['李四', '马三']);
  setTurn(st, 50);
  appendEvent(st, { kind: 'item_transfer', summary: '玩家获得灵剑', entities: ['灵剑'], turn: 5, source: 'ai' });
  appendEvent(st, { kind: 'promise', summary: '答应李四护送灵剑去铸剑庄', entities: ['李四', '灵剑'], turn: 10, source: 'ai', importance: 3 });
  appendEvent(st, { kind: 'death', summary: '马三殒落于乱军', entities: ['马三'], turn: 20, source: 'auto', importance: 3 });
  appendEvent(st, { kind: 'foreshadow', summary: '铸剑庄的封条来历不明', entities: ['铸剑庄'], turn: 25, source: 'ai' });
  appendEvent(st, { kind: 'relationship', summary: '与李四因护送路线反目', entities: ['李四'], turn: 40, source: 'ai' });
  st.dash.items = [{ name: '灵剑', qty: 1, desc: '长剑' }];
  st.dash.people = [{ name: '李四', role: '旧友转恶', val: 30, note: '' }];
  sayPlayer(st, '李四约我在铸剑庄门口谈谈。');
  const ctx = buildMemoryContext(st);
  check('6a 人物记忆：李四的既往（承诺+关系）可见', ctx.includes('[承诺]') && ctx.includes('反目'), ctx.length);
  check('6b 物品当前状态投影（行囊一致无异常）', ctx.includes('灵剑') && !detectAnomalies(st).some(a => a.code === 'item_dash_mismatch'), ctx.length);
  check('6c 伏笔与生死投影并存', ctx.includes('封条') && ctx.includes('马三'), ctx.length);
  check('6d 多幕场景零异常（一切有解释）', detectAnomalies(st).length === 0, detectAnomalies(st));
  check('6e 叙事文本不含调试信息', !ctx.includes('记忆召回') && !ctx.includes('RecallReport'), undefined);
}

console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
