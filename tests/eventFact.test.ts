// MEMORY-04 历史事实冲突检测与解决测试（Node 直跑，零测试框架依赖）
// 覆盖：物品多次转移 / 人物死亡后复活 / 人物关系变化 / 任务完成后重新开启 / 伏笔揭晓 /
//       错误事件作废 / 多来源矛盾（C 类不自动覆盖）/ 同幕多角度（B 类）/ 中断叙述降级 /
//       ev_conflict 工具 / 注入区分六类事实 / 注入预算
// 运行：npx esbuild tests/eventFact.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { appendEvent, beginEventRequest, endEventRequest, markInterruptedEvents } from '../src/wanshi/core/eventLog';
import { buildEventContext } from '../src/wanshi/core/factCheck';
import { buildFactContext, detectConflicts, FACT_INJECT_MAX_CHARS, projectFacts } from '../src/wanshi/core/factCheck';
import { execTool } from '../src/wanshi/core/tools';
import { ensureTujian, upsertTask } from '../src/wanshi/core/tujian';
import { buildMemoryContext } from '../src/wanshi/core/prompt';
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
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); }
}
function setup(): GameState {
  return newGameState();
}
function setTurn(st: GameState, n: number) {
  st.messages = Array.from({ length: n }, (_, i) => ({ role: 'assistant' as const, content: '幕' + i }));
}

console.log('== 1. 物品多次转移（A 类链式投影） ==');
{
  const st = setup();
  setTurn(st, 50);
  appendEvent(st, { kind: 'item_transfer', summary: '玩家获得灵剑', entities: ['灵剑'], turn: 20, source: 'ai', importance: 2 });
  appendEvent(st, { kind: 'item_transfer', summary: '玩家将灵剑赠予 NPC A', entities: ['灵剑'], turn: 35, source: 'ai', importance: 2 });
  const last = appendEvent(st, { kind: 'item_transfer', summary: 'NPC A 将灵剑归还玩家', entities: ['灵剑'], turn: 50, source: 'ai', importance: 2 }).event!;
  const p = projectFacts(st).find(x => x.subject === '灵剑')!;
  check('1a 当前有效状态=最新转移（归还）', p.current?.id === last.id);
  check('1b 早期转移转为历史（不当作当前事实）', p.history.length === 2 && p.pending.length === 0);
  const ctx = buildFactContext(st);
  check('1c 注入区分当前与历史', ctx.includes('当前=第50幕') && ctx.includes('历史：') && ctx.includes('第20幕') && ctx.includes('第35幕'), ctx);
}

console.log('== 2. 人物死亡后复活（跨维度生死更新） ==');
{
  const st = setup();
  setTurn(st, 60);
  const death = appendEvent(st, { kind: 'death', summary: '赵继安殒落于秘境', entities: ['赵继安'], turn: 40, source: 'ai', importance: 3 }).event!;
  appendEvent(st, { kind: 'world', summary: '赵继安复活归来', entities: ['赵继安'], turn: 60, source: 'ai', importance: 3 });
  const p = projectFacts(st).find(x => x.dimension === '生死' && x.subject === '赵继安')!;
  check('2a 复活事件成为生死当前状态', p.current?.summary.includes('复活归来'));
  check('2b 死亡事实转为历史并写明依据', p.history.some(e => e.id === death.id) && (p.currentNote || '').includes('复活/归来'));
  const ctx = buildFactContext(st);
  check('2c 注入不把死亡当当前状态', ctx.includes('复活归来') && !ctx.includes('当前=第40幕'), ctx);
}

console.log('== 3. 人物关系变化（关系链投影） ==');
{
  const st = setup();
  setTurn(st, 45);
  appendEvent(st, { kind: 'relationship', summary: '玩家与赵继安结为好友', entities: ['玩家', '赵继安'], turn: 20, source: 'ai' });
  const latest = appendEvent(st, { kind: 'relationship', summary: '玩家与赵继安反目成仇', entities: ['玩家', '赵继安'], turn: 45, source: 'ai' }).event!;
  const pair = projectFacts(st).find(x => x.dimension === '关系' && x.subject.indexOf('+') >= 0)!;
  check('3a 关系当前=最新状态（反目）', pair.current?.id === latest.id);
  check('3b 旧关系转为历史', pair.history.length === 1);
}

console.log('== 4. 任务完成后重新开启（账本权威 > 事件） ==');
{
  const st = setup();
  setTurn(st, 30);
  appendEvent(st, { kind: 'quest', summary: '任务「寻药」完成', entities: ['寻药'], turn: 30, source: 'auto', importance: 2 });
  upsertTask(ensureTujian(st), { name: '寻药', state: '进行', desc: '委托方追加了新的药材清单' });
  const p = projectFacts(st).find(x => x.dimension === '任务' && x.subject === '寻药')!;
  check('4a 账本权威：完成事件不作为当前状态', !p.current || !(p.current.summary.includes('完成') && !p.currentNote));
  check('4b 完成事件转为历史并注明以账本为准', p.history.length === 1 && (p.currentNote || '').includes('以账本为准'));
  const ctx = buildFactContext(st);
  check('4c 注入投影以账本为准', ctx.includes('以账本为准'), ctx);
}

console.log('== 5. 伏笔揭晓提示（不自动关闭） ==');
{
  const st = setup();
  setTurn(st, 58);
  appendEvent(st, { kind: 'foreshadow', summary: '残符的来历尚未揭晓', entities: ['残符'], turn: 20, source: 'ai', importance: 2 });
  appendEvent(st, { kind: 'world', summary: '残符之谜揭晓：原是师门信物', entities: ['残符'], turn: 58, source: 'ai' });
  const report = detectConflicts(st);
  check('5a 检出揭晓提示（建议 ev_close 收束，不自动关闭）', report.hints.some(h => h.includes('残符') && h.includes('ev_close')), report.hints);
  const ctx = buildFactContext(st);
  check('5b 注入带提示区', ctx.includes('提示：') && ctx.includes('可能已揭晓'), ctx);
  const conf = execTool(st, 'ev_conflict');
  check('5c ev_conflict 列出提示', conf.includes('残符'), conf);
}

console.log('== 6. 错误事件作废（不参与投影） ==');
{
  const st = setup();
  setTurn(st, 30);
  const wrong = appendEvent(st, { kind: 'item_transfer', summary: '灵剑被熔毁', entities: ['灵剑'], turn: 10, source: 'ai' }).event!;
  execTool(st, 'ev_revise', { id: wrong.id, action: '作废', reason: '重复登记误报' });
  const p = projectFacts(st).filter(x => x.subject === '灵剑');
  check('6a 作废事件不进入事实投影', p.length === 0, p);
  const ctx = buildFactContext(st);
  check('6b 注入不含作废事件', !ctx.includes('熔毁'), ctx);
}

console.log('== 7. 多来源矛盾：新叙述不得覆盖已确认事实（C 类待确认） ==');
{
  const st = setup();
  setTurn(st, 50);
  const confirmed = appendEvent(st, { kind: 'item_transfer', summary: '玩家重新持有灵剑（秘境夺回）', entities: ['灵剑'], turn: 20, source: 'auto', importance: 3 }).event!;
  const novel = appendEvent(st, { kind: 'item_transfer', summary: '灵剑已碎裂', entities: ['灵剑'], turn: 50, source: 'ai', importance: 1 }).event!;
  const p = projectFacts(st).find(x => x.subject === '灵剑')!;
  check('7a 当前状态=已确认事实（不被新叙述覆盖）', p.current?.id === confirmed.id);
  check('7b 新叙述进入待确认（保留冲突，不静默取舍）', p.pending.some(e => e.id === novel.id));
  check('7c 新叙述不进入历史（不算已成立事实）', !p.history.some(e => e.id === novel.id));
  const ctx = buildFactContext(st);
  check('7d 注入带〔待确认〕区并给出处理指引', ctx.includes('待确认') && ctx.includes('ev_revise'), ctx);
  const conf = execTool(st, 'ev_conflict');
  check('7e ev_conflict 列出冲突双方 id', conf.includes(novel.id) && conf.includes(confirmed.id) && conf.includes('ev_revise'), conf);
}

console.log('== 8. 新事件错误覆盖旧事实：interrupted 叙述降级 ==');
{
  const st = setup();
  setTurn(st, 60);
  const confirmed = appendEvent(st, { kind: 'death', summary: '何文礼殒落', entities: ['何文礼'], turn: 40, source: 'auto', importance: 3 }).event!;
  beginEventRequest('Rbad');
  const bad = appendEvent(st, { kind: 'death', summary: '何文礼其实没死', entities: ['何文礼'], turn: 60, source: 'ai', importance: 2 }).event!;
  endEventRequest();
  beginEventRequest('Rbad');
  const marked = markInterruptedEvents(st, 'Rbad');
  endEventRequest();
  check('8a 中断标记已落', marked === 1);
  const p = projectFacts(st).find(x => x.dimension === '生死' && x.subject === '何文礼')!;
  check('8b 中断叙述权威不足：不覆盖已确认事实', p.current?.id === confirmed.id && p.pending.some(e => e.id === bad.id));
}

console.log('== 9. 同幕多角度（B 类保留多条） ==');
{
  const st = setup();
  setTurn(st, 20);
  appendEvent(st, { kind: 'item_transfer', summary: '灵剑赠予 NPC A', entities: ['灵剑'], turn: 20, source: 'ai' });
  appendEvent(st, { kind: 'item_transfer', summary: '灵剑附上封印', entities: ['灵剑'], turn: 20, source: 'ai' });
  const p = projectFacts(st).find(x => x.subject === '灵剑')!;
  check('9a 同幕记录不判冲突（无待确认）', p.pending.length === 0);
  check('9b 当前取权威最高者，其余保留为历史多面记录', !!p.current && p.history.length === 1 && (p.currentNote || '').includes('同幕'));
}

console.log('== 10. 无冲突核查与空投影 ==');
{
  const st = setup();
  check('10a 空日志：投影为空、注入零改动', projectFacts(st).length === 0 && buildFactContext(st) === '');
  setTurn(st, 3);
  appendEvent(st, { kind: 'relationship', summary: '结识 new NPC', entities: ['new NPC'], turn: 3, source: 'ai' });
  check('10b 单一事实无待确认', detectConflicts(st).pending.length === 0);
  check('10c ev_conflict 无冲突回执', execTool(st, 'ev_conflict').includes('当前无待确认冲突'));
}

console.log('== 11. 注入区分六类事实与预算 ==');
{
  const st = setup();
  setTurn(st, 80);
  // 已确认+当前 / 历史 / 已结束 / 待确认 / 提示 各造一条
  appendEvent(st, { kind: 'item_transfer', summary: '玩家持有玉佩', entities: ['玉佩'], turn: 10, source: 'auto', importance: 3 });
  appendEvent(st, { kind: 'item_transfer', summary: '玉佩曾被当铺代管', entities: ['玉佩'], turn: 5, source: 'ai', importance: 1 });
  const closed = appendEvent(st, { kind: 'quest', summary: '送信委托', entities: ['送信'], turn: 20, source: 'ai' }).event!;
  execTool(st, 'ev_close', { id: closed.id, note: '已送达' });
  const big = buildMemoryContext(st);
  check('11a 事实投影区接入 buildMemoryContext', big.includes('事实投影'), big.length);
  check('11b 当前状态行存在', big.includes('当前='));
  check('11c 历史行存在', big.includes('｜历史：'));
  check('11d 已结束事实标注〔已了结〕', big.includes('〔已了结〕'));
  // 预算：大量主题下注入不超预算太多（头+行合并，允许小幅溢出）
  const st2 = setup();
  setTurn(st2, 200);
  for (let i = 1; i <= 120; i++) appendEvent(st2, { kind: 'item_transfer', summary: '物品' + i + '流转记录', entities: ['物品' + i], turn: i, source: 'ai', importance: 2 });
  const ctx2 = buildFactContext(st2);
  check('11e 注入预算生效（≤预算+单行溢出余量）', ctx2.length <= FACT_INJECT_MAX_CHARS + 200, ctx2.length);
  check('11f 事件区与事实区并存且职责分明', buildEventContext(st2).includes('剧情事件') && ctx2.includes('事实投影'));
}

console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
