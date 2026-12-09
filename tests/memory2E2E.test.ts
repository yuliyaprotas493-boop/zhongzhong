// MEMORY-07 综合回归与最终验收：六场景长剧情 E2E + 专项回归（Node 直跑，零测试框架依赖）
// 场景：A 承诺（几十幕后的重逢）/ B 物品转移链 / C 人物关系演变 / D 伏笔全生命周期 /
//       E 错误记忆的作废与修订 / F 记忆冲突保留。专项：Fallback / Abort / 重复调用 / 旧档迁移 / 导入导出。
// 运行：npx esbuild tests/memory2E2E.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { appendEvent, beginEventRequest, endEventRequest, markInterruptedEvents, renderEventLine } from '../src/wanshi/core/eventLog';
import { buildCharacterDigest, buildEventContext, buildFactContext, detectAnomalies, getLastRecallReport, projectFacts } from '../src/wanshi/core/factCheck';
import { buildMemoryContext, buildSystemPrompt } from '../src/wanshi/core/prompt';
import { execTool } from '../src/wanshi/core/tools';
import { ensureTujian, upsertTask } from '../src/wanshi/core/tujian';
import { buildExportPayload, parseImportText } from '../src/wanshi/core/saveIo';
import { migrateState, saveState, loadState, newSlot, getSaves } from '../src/wanshi/core/storage';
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
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + String(extra).slice(0, 400) : '')); }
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
function seedRegistry(st: GameState, names: string[]) {
  execTool(st, 'tj_upsert_ladder', { category: '人物', name: '凡品', rank: 1, color: '#a9a59b' });
  execTool(st, 'tj_upsert_ladder', { category: '物品', name: '凡品', rank: 1, color: '#a9a59b' });
  for (const n of names) execTool(st, 'tj_upsert_entry', { name: n, kind: '人物', grade: '凡品', desc: '剧情人物' });
}
function fillTurns(st: GameState, from: number, to: number, tag: string) {
  for (let t = from; t <= to; t++) appendEvent(st, { kind: 'world', summary: tag + t, turn: t, source: 'auto', importance: 1 });
}

console.log('== 场景 A：承诺（40 幕后的重逢） ==');
{
  const st = setup();
  seedRegistry(st, ['赵继安']);
  setTurn(st, 5);
  const promise = appendEvent(st, { kind: 'promise', summary: '答应赵继安三日内取回筑基丹', entities: ['赵继安'], turn: 5, source: 'ai', importance: 2 }).event!;
  fillTurns(st, 6, 45, '江湖流水');
  sayPlayer(st, '赵继安亲自上门了，他还在等我吗？');
  const ctx = buildEventContext(st);
  check('A1 40 幕前的承诺经对话召回（imp2 不走长期档，纯对话召回）', ctx.includes(promise.id) && ctx.includes('三日内取回筑基丹'), ctx);
  const rep = getLastRecallReport()!;
  check('A2 召回原因=对话提及', rep.recalled.some(r => r.id === promise.id && r.reason.includes('对话提及「赵继安」')), rep.recalled);
  const digest = buildCharacterDigest(st);
  check('A3 人物记忆含承诺既往（NPC 记得玩家答应过什么）', digest.includes('[承诺]') && digest.includes('取回筑基丹') && digest.includes('第5幕'), digest);
  const facts = buildFactContext(st);
  check('A4 事实投影含该承诺（相关性闸门经对话打开）', facts.includes('承诺') && facts.includes('赵继安'), facts);
  check('A5 承诺仍为未履行状态（closed 未发生，不得虚报已履行）', !facts.includes('〔已了结〕') || facts.indexOf('三日内取回筑基丹') < 0 || !facts.split('\n').find(l => l.includes('三日内取回筑基丹') && l.includes('〔已了结〕')));
}

console.log('== 场景 B：物品转移链（获得→托付→转交→归还） ==');
{
  const st = setup();
  seedRegistry(st, ['赵继安', '韩铸']);
  setTurn(st, 5);
  appendEvent(st, { kind: 'item_transfer', summary: '玩家获得灵器', entities: ['灵器'], turn: 5, source: 'auto', importance: 3 });
  setTurn(st, 20);
  appendEvent(st, { kind: 'item_transfer', summary: '灵器托付给赵继安', entities: ['灵器'], turn: 20, source: 'ai', importance: 2 });
  // 中间态：托付出去且行囊没有 → 无归属异常
  let anomalies = detectAnomalies(st);
  check('B1 中间态：托付后行囊未见 → 仅低可信提示（不误报高可信矛盾）', anomalies.filter(a => a.subject === '灵器' && a.confidence === 'high').length === 0, anomalies);
  setTurn(st, 28);
  appendEvent(st, { kind: 'item_transfer', summary: '赵继安将灵器转交韩铸', entities: ['灵器'], turn: 28, source: 'ai', importance: 2 });
  setTurn(st, 40);
  const back = appendEvent(st, { kind: 'item_transfer', summary: '韩铸将灵器归还玩家', entities: ['灵器'], turn: 40, source: 'ai', importance: 2 }).event!;
  st.dash.items = [{ name: '灵器', qty: 1, desc: '灵器' }];
  anomalies = detectAnomalies(st);
  check('B2 终态：归还后行囊持有 → 归属一致零异常', !anomalies.some(a => a.subject === '灵器'), anomalies);
  const p = projectFacts(st).find(x => x.subject === '灵器')!;
  check('B3 当前归属=归还事件（最新状态投影）', p.current?.id === back.id);
  check('B4 历史流转全部保留（获得/托付/转交）', p.history.length === 3);
  const q = execTool(st, 'ev_query', { entities: ['灵器'], sort: 'turn' });
  const turns = [...q.matchAll(/消息下标 (\d+)/g)].map(match => Number(match[1]));
  check('B5 检索还原完整流转链（4 条按消息顺序）', q.includes('共 4 条') && turns.join(',') === '5,20,28,40', q);
  const ctx = buildEventContext(st);
  check('B6 对话/物品锚定召回流转历史', ctx.includes('灵器') && ctx.includes('托付给赵继安'), ctx);
}

console.log('== 场景 C：人物关系演变（不止记住最新一次互动） ==');
{
  const st = setup();
  seedRegistry(st, ['赵继安']);
  setTurn(st, 45);
  appendEvent(st, { kind: 'relief', summary: '玩家为赵继安挡下致命一击', entities: ['赵继安'], turn: 10, source: 'ai', importance: 3 });
  appendEvent(st, { kind: 'promise', summary: '约定同游秘境', entities: ['赵继安'], turn: 15, source: 'ai' });
  appendEvent(st, { kind: 'betrayal', summary: '赵继安发现玩家隐瞒来历', entities: ['赵继安'], turn: 25, source: 'ai' });
  const latest = appendEvent(st, { kind: 'relationship', summary: '两人关系破裂，形同陌路', entities: ['赵继安'], turn: 45, source: 'ai' }).event!;
  sayPlayer(st, '赵继安站在门口，欲言又止。');
  const digest = buildCharacterDigest(st);
  check('C1 人物记忆完整呈现演变全程（救助→承诺→背叛→破裂）', digest.includes('挡下致命一击') && digest.includes('约定同游秘境') && digest.includes('隐瞒来历') && digest.includes('形同陌路'), digest);
  check('C2 摘要按幕序（最早互动仍在场）', digest.indexOf('第10幕') >= 0 && digest.indexOf('第10幕') < digest.indexOf('第45幕'), digest);
  const p = projectFacts(st).find(x => x.dimension === '关系')!;
  check('C3 事实投影当前=最新关系（破裂）', p.current?.id === latest.id);
  const groups = projectFacts(st).filter(x => x.subject === '赵继安');
  check('C4 演变全程不丢失：救助/承诺/背叛/关系四个维度各自保留投影', groups.length === 4 && groups.every(g => !!g.current), groups.map(g => g.dimension + ':' + (g.current?.summary || '')));
}

console.log('== 场景 D：伏笔全生命周期（建立→无关剧情→触发→揭晓收束） ==');
{
  const st = setup();
  setTurn(st, 40);
  const f = appendEvent(st, { kind: 'foreshadow', summary: '残符的来历成谜', entities: ['残符'], turn: 8, source: 'ai', importance: 3 }).event!;
  fillTurns(st, 9, 38, '无关剧情');
  appendEvent(st, { kind: 'world', summary: '残符在月圆之夜发出异光', entities: ['残符'], turn: 39, source: 'ai' });
  // 揭晓前：伏笔仍在追踪（投影可见）
  let ctx = buildFactContext(st);
  check('D1 触发后揭晓前：伏笔保持可见', ctx.includes('残符的来历成谜'), ctx);
  execTool(st, 'ev_close', { id: f.id, note: '师门信物，真相大白' });
  ctx = buildFactContext(st);
  check('D2 揭晓收束后标注已了结（不再作为未知悬置）', ctx.includes('残符的来历成谜') && ctx.split('\n').some(l => l.includes('残符的来历成谜') && l.includes('〔已了结〕')), ctx);
  check('D3 无复发异常（揭晓后无新的有效伏笔）', !detectAnomalies(st).some(a => a.code === 'foreshadow_retrigger'));
  const q = execTool(st, 'ev_query', { kind: 'foreshadow' });
  check('D4 查询带已了结标注', q.includes('〔已了结〕') && q.includes('残符的来历成谜'), q);
}

console.log('== 场景 E：错误记忆（作废与修订的追溯完整性） ==');
{
  const st = setup();
  seedRegistry(st, ['赵继安']);
  setTurn(st, 25);
  const wrong = appendEvent(st, { kind: 'death', summary: '赵继安殒落于秘境', entities: ['赵继安'], turn: 25, source: 'ai', importance: 3 }).event!;
  execTool(st, 'ev_revise', { id: wrong.id, action: '作废', reason: '误报：赵继安只是重伤昏迷' });
  check('E1 普通查询不含作废事件', !execTool(st, 'ev_query', {}).includes('殒落'), undefined);
  check('E2 上下文召回不含作废事件', !buildEventContext(st).includes('殒落'), undefined);
  check('E3 事实投影不含作废事件', !buildFactContext(st).includes('殒落'), undefined);
  const trace = execTool(st, 'ev_query', { with_void: true });
  check('E4 历史追溯完整（with_void 可查作废原因）', trace.includes('〔已作废〕') && trace.includes('误报：赵继安只是重伤昏迷'), trace);
  const wrong2 = appendEvent(st, { kind: 'item_transfer', summary: '青霜剑赠予赵继安', entities: ['青霜剑'], turn: 25, source: 'ai' }).event!;
  const corr = execTool(st, 'ev_revise', { id: wrong2.id, action: '修订', summary: '青霜剑只是托付赵继安保管', reason: '口误更正' });
  check('E5 修订：原事件作废留痕、新事件回链', corr.includes('已修订：') && corr.includes(wrong2.id) && corr.includes('保留追溯'), corr);
  const q2 = execTool(st, 'ev_query', { entities: ['青霜剑'] });
  check('E6 修订后查询只见正确事实并带修订标记', q2.includes('托付赵继安保管') && q2.includes('（修订自 ' + wrong2.id + '）') && !q2.includes('赠予赵继安'), q2);
}

console.log('== 场景 F：记忆冲突（不盲目以新覆旧 + 冲突保留） ==');
{
  const st = setup();
  seedRegistry(st, ['赵继安']);
  setTurn(st, 48);
  const confirmed = appendEvent(st, { kind: 'item_transfer', summary: '玩家重新持有青霜剑', entities: ['青霜剑'], turn: 45, source: 'auto', importance: 3 }).event!;
  const novel = appendEvent(st, { kind: 'item_transfer', summary: '青霜剑已在秘境中碎裂', entities: ['青霜剑'], turn: 48, source: 'ai', importance: 1 }).event!;
  const p = projectFacts(st).find(x => x.subject === '青霜剑')!;
  check('F1 已确认事实不被新叙述覆盖（当前=确认事实）', p.current?.id === confirmed.id);
  check('F2 矛盾叙述保留为待确认（不静默丢弃）', p.pending.some(e => e.id === novel.id));
  const ctx = buildFactContext(st);
  check('F3 注入区分两者并给出处理指引', ctx.includes(confirmed.id) && ctx.includes(novel.id) && ctx.includes('ev_revise'), ctx);
  const evCtx = buildEventContext(st);
  check('F4 事件区同时呈现双方（AI 可见冲突全貌）', evCtx.includes(confirmed.id) && evCtx.includes(novel.id), evCtx);
  const conf = execTool(st, 'ev_conflict');
  check('F5 ev_conflict 报告冲突', conf.includes(novel.id) && conf.includes('已确认事实'), conf);
}

console.log('== 专项：Fallback / Abort / 重复调用 / 旧档 / 导入导出 ==');
{
  // Fallback：无工具模式共享全部记忆层（EVENT-FIX-03 口径在 MEMORY 2.0 下保持）
  const st = setup();
  seedRegistry(st, ['赵继安']);
  setTurn(st, 10);
  appendEvent(st, { kind: 'promise', summary: '答应赵继安护送药材', entities: ['赵继安'], turn: 10, source: 'ai' });
  sayPlayer(st, '赵继安还好吗？');
  const mem = buildMemoryContext(st);
  check('S1 Fallback 共享记忆：事件区+事实区+人物记忆齐备', mem.includes('# 剧情事件') && mem.includes('# 事实投影') && mem.includes('# 人物记忆'), mem.length);
  // Abort：本轮工具事件打中断标记，注入仍保留（工具变更真实）
  beginEventRequest('Rabort');
  const aborted = appendEvent(st, { kind: 'relief', summary: '中断轮次中曾施援', entities: ['赵继安'], turn: st.messages.length, source: 'ai' }).event!;
  const marked = markInterruptedEvents(st, 'Rabort');
  endEventRequest();
  check('S2 Abort 中断标记落条', marked === 1 && aborted.interrupted === true);
  check('S3 中断事件仍参与注入（不静默丢弃）', buildEventContext(st).includes('中断轮次中曾施援'));
  // 重复调用：幂等
  const r1 = execTool(st, 'ev_record', { kind: 'promise', summary: '重复上报同一条', turn: st.messages.length, source: 'ai' } as never);
  const r2 = execTool(st, 'ev_record', { kind: 'promise', summary: '重复上报同一条', turn: st.messages.length, source: 'ai' } as never);
  check('S4 重复工具调用幂等（已记过，不落新条）', r1.startsWith('已记：') && r2.startsWith('已记过，未重复：'));
  // 旧档迁移：v59 时代裸档（无 eventLog/tujian/ledger）→ 迁移后 MEMORY 2.0 全链路可用
  const legacy = { phase: 'life', step: 3, character: { '姓名': '旧档玩家' }, stats: { health: 60, wealth: 30, mood: 60, wisdom: 30, bond: 30 }, messages: [{ role: 'user', content: 'u' }, { role: 'assistant', content: 'a' }], decisions: [], dash: { items: [], people: [] }, chronicle: {}, chronicleTurns: 0, ended: false, updatedAt: '2026-01-01T00:00:00.000Z' } as unknown as GameState;
  const migrated = migrateState(legacy);
  const sysLegacy = buildSystemPrompt(migrated, []);
  check('S5 旧档迁移后构建上下文不崩且无事件区', !sysLegacy.includes('# 剧情事件'), sysLegacy.length);
  execTool(migrated, 'ev_record', { kind: 'world', summary: '旧档新记事件', source: 'ai' });
  check('S6 旧档上 MEMORY 2.0 功能立即可用', buildMemoryContext(migrated).includes('旧档新记事件'));
  // 导入导出：生命周期字段完整往返
  const st2 = setup();
  setTurn(st2, 30);
  const e1 = appendEvent(st2, { kind: 'promise', summary: '待关闭承诺', entities: ['赵继安'], turn: 30, source: 'ai' }).event!;
  upsertTask(ensureTujian(st), { name: '占位', state: '进行' });
  execTool(st2, 'ev_close', { id: e1.id, note: '履约' });
  const voided = appendEvent(st2, { kind: 'world', summary: '误报事件', turn: 30, source: 'ai' }).event!;
  execTool(st2, 'ev_revise', { id: voided.id, action: '作废', reason: '核实为误报' });
  const wrong = appendEvent(st2, { kind: 'quest', summary: '青霜剑已销毁（误记）', entities: ['青霜剑'], turn: 30, source: 'ai' }).event!;
  const corr = execTool(st2, 'ev_revise', { id: wrong.id, action: '修订', summary: '青霜剑只是封存', reason: '口误更正' });
  check('S8a 修订链生成（原事件 revisedBy / 新事件 revises）', corr.includes('已修订：') && !!st2.eventLog!.events.find(e => e.revisedBy) && !!st2.eventLog!.events.find(e => e.revises), corr);
  const slot = newSlot('导出测试');
  slot.state = st2;
  const payload = buildExportPayload(slot);
  const round = parseImportText(payload);
  check('S7 导出→导入校验通过（envelope 模式）', round.ok && round.mode === 'envelope', round.error);
  const imported = round.state!.eventLog!.events;
  const closed = imported.find(e => e.summary === '待关闭承诺')!;
  const voidedBack = imported.find(e => e.summary === '误报事件')!;
  const wrongBack = imported.find(e => e.summary === '青霜剑已销毁（误记）')!;
  const revisorBack = imported.find(e => e.summary === '青霜剑只是封存')!;
  check('S8 生命周期字段完整往返（closedAt/closeNote/voidReason/revisedBy/revises）', !!closed.closedAt && closed.closeNote === '履约' && !!voidedBack.voidReason && wrongBack.revisedBy === revisorBack.id && revisorBack.revises === wrongBack.id);
  check('S9 导入后事件注入与查询可用', buildEventContext(round.state!).includes('待关闭承诺') && execTool(round.state!, 'ev_query', {}).includes('待关闭承诺'));
  void getSaves; void saveState; void loadState;
}

console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
