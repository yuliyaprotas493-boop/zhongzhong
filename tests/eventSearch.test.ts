// MEMORY-03 历史事件智能检索引擎测试（Node 直跑，零测试框架依赖）
// 覆盖：精确匹配 / 别名匹配 / 模糊匹配 / 多实体组合（关系检索）/ 时间范围 / 不同事件类型 /
//       同名人物与歧义 / 相似物品包含关系 / 无匹配结果 / 大量事件（500 上限）检索 / 结构化字段 / 排序
// 运行：npx esbuild tests/eventSearch.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { appendEvent, MAX_EVENTS, sceneEventEvidence } from '../src/wanshi/core/eventLog';
import { execTool } from '../src/wanshi/core/tools';
import { renderSearchLine, searchEvents } from '../src/wanshi/core/eventSearch';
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
/** 建立人物/物品品阶梯子与注册条目（图鉴两层结构要求先立梯子） */
function seedRegistry(st: GameState) {
  execTool(st, 'tj_upsert_ladder', { category: '人物', name: '凡品', rank: 1, color: '#a9a59b' });
  execTool(st, 'tj_upsert_ladder', { category: '物品', name: '凡品', rank: 1, color: '#a9a59b' });
  execTool(st, 'tj_upsert_entry', { name: '赵继安', kind: '人物', grade: '凡品', desc: '剑修', aliases: ['赵师兄'] });
  execTool(st, 'tj_upsert_entry', { name: '青霜剑', kind: '剑', grade: '凡品', desc: '长剑' });
}

{
  const st = setup();
  setTurn(st, 48);
  const old = appendEvent(st, { kind: 'promise', summary: '旧承诺', entities: ['赵继安'], turn: 5, source: 'ai' }).event!;
  const related = (focus: string) => sceneEventEvidence(st, focus).related.join('\n');
  check('登记前不猜测老赵是谁', !related('老赵上门了').includes(old.id));
  execTool(st, 'tj_upsert_ladder', { category: '人物', name: '凡品', rank: 1, color: '#a9a59b' });
  execTool(st, 'tj_upsert_entry', { name: '赵继安', kind: '人物', grade: '凡品', desc: '药园管事', aliases: ['老赵', '药园赵继安', '赵'] });
  check('登记别名从当场证据找回窗口外的承诺', related('老赵上门了').includes(old.id));
  check('定向历史查询也命中本局登记别名', searchEvents(st, { entities: ['老赵'] }).items[0]?.event.id === old.id);
  check('不把赵继安慰读成赵继安，也不用单字别名扫正文', !related('赵继安慰了弟子').includes(old.id) && !related('赵来了').includes(old.id));
  execTool(st, 'tj_upsert_entry', { name: '船夫赵继安', kind: '人物', grade: '凡品', desc: '渡口船夫', aliases: ['老赵'], confirm_similarity: true });
  const boat = appendEvent(st, { kind: 'promise', summary: '渡口旧承诺', entities: ['船夫赵继安'], turn: 7, source: 'ai' }).event!;
  check('共享称呼不能自动选身份', !related('见老赵').includes(old.id) && !related('见老赵').includes(boat.id));
  check('完整复合身份优先，不再带出其内的同名人物', related('去渡口见船夫赵继安').includes(boat.id) && !related('去渡口见船夫赵继安').includes(old.id));
  check('定向查询不把另一个登记人物作为低置信命中', searchEvents(st, { entities: ['船夫赵继安'] }).items.map(item => item.event.id).join() === boat.id);
  check('同句有唯一身份时只召回该身份', related('见药园赵继安，问老赵旧事').includes(old.id) && !related('见药园赵继安，问老赵旧事').includes(boat.id));
}

console.log('== 1. 分层实体匹配：精确 / 别名 / 模糊 ==');
{
  const st = setup();
  seedRegistry(st);
  setTurn(st, 5);
  const evA = appendEvent(st, { kind: 'relationship', summary: '与赵继安切磋', entities: ['赵继安'], turn: st.messages.length, source: 'ai' }).event!;
  const evB = appendEvent(st, { kind: 'promise', summary: '赵师兄代为护送', entities: ['赵师兄'], turn: st.messages.length, source: 'ai' }).event!;
  const evC = appendEvent(st, { kind: 'item_transfer', summary: '捡到酷似青霜剑的长条物', entities: ['青霜剑鞘'], turn: st.messages.length, source: 'ai' }).event!;
  const evD = appendEvent(st, { kind: 'item_transfer', summary: '青霜剑交付保管', entities: ['青霜剑'], turn: st.messages.length, source: 'ai' }).event!;

  const q1 = execTool(st, 'ev_query', { entities: ['赵继安'] });
  check('1a 精确匹配：正名事件命中并标注来源', q1.includes('实体精确「赵继安」') && q1.includes('注册条目·人物'), q1);
  check('1b 别名双向：正名查到别名事件（精确置信）', q1.includes('别名命中：查询词「赵继安」↔ 实体「赵师兄」') && q1.indexOf(evB.id) >= 0, q1);
  const q2 = execTool(st, 'ev_query', { entities: ['赵师兄'] });
  check('1c 别名反查：用别名查到正名事件', q2.includes('别名命中：查询词「赵师兄」↔ 实体「赵继安」'), q2);
  const q3 = execTool(st, 'ev_query', { entities: ['青霜剑'] });
  check('1d 模糊包含命中（低置信标注）', q3.includes('包含命中：实体「青霜剑鞘」包含查询词「青霜剑」（低置信）'), q3);
  check('1e 精确命中排序高于包含命中', q3.indexOf(evD.id) < q3.indexOf(evC.id), q3);
  const sA = searchEvents(st, { entities: ['青霜剑'] });
  const sExact = sA.items.find(i => i.event.id === evD.id)!;
  const sFuzzy = sA.items.find(i => i.event.id === evC.id)!;
  check('1f 分数差：精确(+30) > 包含(+10)', sExact.score - sFuzzy.score === 20, { exact: sExact.score, fuzzy: sFuzzy.score });
}

console.log('== 2. 实体维度过滤（人物/物品） ==');
{
  const st = setup();
  seedRegistry(st);
  setTurn(st, 4);
  appendEvent(st, { kind: 'relationship', summary: '与赵继安同行', entities: ['赵继安'], turn: 4, source: 'ai' });
  appendEvent(st, { kind: 'item_transfer', summary: '捡到酷似青霜剑的长条物', entities: ['青霜剑鞘'], turn: 4, source: 'ai' });
  appendEvent(st, { kind: 'item_transfer', summary: '青霜剑交付保管', entities: ['青霜剑'], turn: 4, source: 'ai' });
  const byItem = execTool(st, 'ev_query', { entities: ['青霜剑', '青霜剑鞘'], entity_type: '物品' });
  check('2a 物品维度：未注册实体被过滤，注册物品保留', byItem.includes('共 1 条') && byItem.includes('青霜剑交付保管') && !byItem.includes('长条物'), byItem);
  const byPerson = execTool(st, 'ev_query', { entities: ['赵继安'], entity_type: '人物' });
  check('2b 人物维度：注册人物保留', byPerson.includes('与赵继安同行'), byPerson);
  const mismatch = execTool(st, 'ev_query', { entities: ['赵继安'], entity_type: '物品' });
  check('2c 类别不匹配 → 无结果如实返回', mismatch === '没有符合条件的剧情事件', mismatch);
}

console.log('== 3. 多实体组合（人物关系检索） ==');
{
  const st = setup();
  setTurn(st, 3);
  appendEvent(st, { kind: 'promise', summary: '玩家与赵继安约定同行', entities: ['玩家', '赵继安'], turn: 3, source: 'ai' });
  appendEvent(st, { kind: 'relationship', summary: '赵继安独自练剑', entities: ['赵继安'], turn: 3, source: 'ai' });
  appendEvent(st, { kind: 'relationship', summary: '玩家独上高楼', entities: ['玩家'], turn: 3, source: 'ai' });
  const anyMode = execTool(st, 'ev_query', { entities: ['玩家', '赵继安'] });
  check('3a any 模式：任一命中（3 条）', anyMode.includes('共 3 条'), anyMode);
  const allMode = execTool(st, 'ev_query', { entities: ['玩家', '赵继安'], entity_mode: 'all' });
  check('3b all 模式：共同出现（关系事件 1 条）', allMode.includes('共 1 条') && allMode.includes('约定同行'), allMode);
}

console.log('== 4. 同名歧义与相似名称 ==');
{
  const st = setup();
  seedRegistry(st);
  execTool(st, 'tj_upsert_ladder', { category: '人物', name: '良品', rank: 2, color: '#8ea88d' });
  execTool(st, 'tj_upsert_entry', { name: '林清玄', kind: '人物', grade: '凡品', desc: '医师', aliases: ['林清'] });
  execTool(st, 'tj_upsert_entry', { name: '林清安', kind: '人物', grade: '凡品', desc: '琴师', aliases: ['林清'], confirm_similarity: true });
  setTurn(st, 4);
  appendEvent(st, { kind: 'relationship', summary: '林清玄施针救人', entities: ['林清玄'], turn: 4, source: 'ai' });
  appendEvent(st, { kind: 'relationship', summary: '林清安抚琴', entities: ['林清安'], turn: 4, source: 'ai' });
  const q = execTool(st, 'ev_query', { entities: ['林清'] });
  check('4a 同别名双条目：全部候选命中且明示歧义', q.includes('是多个条目的别名（林清玄、林清安）') && q.includes('共 2 条'), q);
  const exact = execTool(st, 'ev_query', { entities: ['林清玄'] });
  check('4b 精确名查询不串到相似名（林清安不含「林清玄」）', exact.includes('施针救人') && !exact.includes('抚琴'), exact);
  // 同名未注册人物：名称级身份一致即命中（无实体 ID 的固有限制，如实匹配不误排除）
  const st2 = setup();
  setTurn(st2, 2);
  appendEvent(st2, { kind: 'relationship', summary: '东城林清借伞', entities: ['林清'], turn: 2, source: 'ai' });
  appendEvent(st2, { kind: 'relationship', summary: '西城林清还伞', entities: ['林清'], turn: 2, source: 'ai' });
  const same = execTool(st2, 'ev_query', { entities: ['林清'] });
  check('4c 同名未注册人物：两条同名事件均命中（不静默排除）', same.includes('共 2 条'), same);
}

console.log('== 5. 时间范围 / 类型 / 状态 / 重要性 ==');
{
  const st = setup();
  setTurn(st, 10);
  appendEvent(st, { kind: 'promise', summary: '第2幕约定', turn: 2, source: 'ai' });
  appendEvent(st, { kind: 'quest', summary: '第5幕接委托', turn: 5, source: 'auto' });
  appendEvent(st, { kind: 'world', summary: '第9幕突破', turn: 9, source: 'auto', importance: 3 });
  const rng = execTool(st, 'ev_query', { turn_from: 3, turn_to: 8 });
  check('5a 幕序范围（含端点）', rng.includes('共 1 条') && rng.includes('第5幕接委托'), rng);
  const kinds = execTool(st, 'ev_query', { kinds: ['promise', 'quest'] });
  check('5b 类型多选', kinds.includes('共 2 条') && kinds.includes('[承诺]') && kinds.includes('[任务]'), kinds);
  const closed = appendEvent(st, { kind: 'quest', summary: '已了结的委托', turn: 10, source: 'ai' }).event!;
  execTool(st, 'ev_close', { id: closed.id });
  const voided = appendEvent(st, { kind: 'world', summary: '记错的大事', turn: 10, source: 'ai' }).event!;
  execTool(st, 'ev_revise', { id: voided.id, action: '作废', reason: '重复登记' });
  const def = execTool(st, 'ev_query', { keyword: '委托' });
  check('5c 默认状态：有效+已了结（排除作废）', def.includes('共 2 条') && def.includes('已了结的委托') && !def.includes('记错的大事'), def);
  const onlyVoid = execTool(st, 'ev_query', { keyword: '大事', status: 'void' });
  check('5d status:void 只看作废（含原因）', onlyVoid.includes('〔已作废〕') && onlyVoid.includes('重复登记'), onlyVoid);
  const all = execTool(st, 'ev_query', { status: 'all' });
  check('5e status:all 全部返回', all.includes('共 5 条') && all.includes('记错的大事') && all.includes('〔已作废〕'), all);
  const onlyClosed = execTool(st, 'ev_query', { status: 'closed' });
  check('5f status:closed 只看已了结', onlyClosed.includes('共 1 条') && onlyClosed.includes('已了结的委托'), onlyClosed);
}

console.log('== 6. 相关度排序（多因子，非 importance 唯一） ==');
{
  const st = setup();
  setTurn(st, 10);
  const recent = appendEvent(st, { kind: 'relationship', summary: '近期小事：打翻茶盏', importance: 1, turn: 10, source: 'ai' }).event!;
  const old = appendEvent(st, { kind: 'promise', summary: '早期重大承诺：护送灵种', importance: 3, turn: 1, source: 'ai' }).event!;
  const out = execTool(st, 'ev_query', {});
  check('6a 近期事件排前（幕序临近权重 > 重要性）', out.indexOf(recent.id) < out.indexOf(old.id), out);
  check('6b 长期事件不丢且带〔长期〕与原因', out.includes('护送灵种') && out.includes('〔长期〕') && out.includes('长期重要'), out);
  const lim = execTool(st, 'ev_query', { limit: 1 });
  check('6c 长期事件被 limit 挤出时脚注提示', lim.includes('另有 1 条〔长期〕重要事件未显示'), lim);
  const byTurn = execTool(st, 'ev_query', { sort: 'turn' });
  check('6d sort:turn：旧事件在前', byTurn.indexOf(old.id) < byTurn.indexOf(recent.id), byTurn);
}

console.log('== 7. 结构化结果字段 ==');
{
  const st = setup();
  setTurn(st, 3);
  const e = appendEvent(st, { kind: 'promise', summary: '三日内归还青霜剑', entities: ['青霜剑'], importance: 3, turn: 3, source: 'ai' }).event!;
  const out = execTool(st, 'ev_query', { keyword: '归还' });
  const line = out.split('\n')[1] || '';
  for (const part of [e.id, '消息下标 3', '[承诺]', '三日内归还青霜剑', '（关联 青霜剑）', '〔长期〕', '｜状态:有效', '｜来源:ai', '｜匹配:']) {
    check('7x 结构化字段：' + part, line.includes(part), line);
  }
  check('7z renderSearchLine 直接渲染一致', renderSearchLine({ event: e, score: 0, reasons: ['关键词「归还」'] }).includes('｜匹配:关键词「归还」'));
}

console.log('== 8. 无匹配与大量事件（500 上限） ==');
{
  const st = setup();
  setTurn(st, 1);
  for (let t = 1; t <= MAX_EVENTS; t++) appendEvent(st, { kind: 'world', summary: '例行' + t, turn: t, source: 'auto', importance: 1 });
  appendEvent(st, { kind: 'quest', summary: '満量之后仍可检索的委托', turn: MAX_EVENTS, source: 'ai', importance: 2 });
  check('8a 关键词无匹配如实返回', execTool(st, 'ev_query', { keyword: '不存在词' }) === '没有符合条件的剧情事件');
  check('8b 容量恒为上限', st.eventLog!.events.length === MAX_EVENTS);
  const big = execTool(st, 'ev_query', {});
  check('8c 满容量查询：总量如实、限量 20', big.includes('共 ' + MAX_EVENTS + ' 条') && big.split('\n').length === 21, big.split('\n')[0]);
  const hit = execTool(st, 'ev_query', { keyword: '満量' });
  check('8d 满容量下单关键词检索准确', hit.includes('共 1 条') && hit.includes('満量之后仍可检索的委托'), hit);
  const firstLine = big.split('\n')[1] || '';
  check('8e 满容量相关度排序：最新事件在前', firstLine.includes('消息下标 ' + MAX_EVENTS + ' '), firstLine);
}

console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
