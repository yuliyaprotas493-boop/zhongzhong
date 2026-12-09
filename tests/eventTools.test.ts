// EVENT-04 AI 事件记录与历史查询测试（Node 直跑，零测试框架依赖）
// 覆盖：ev_record 记录（来源/幕序注入/缺省值）、非法参数、重复与实体合并、ev_query 各筛选维度、
//       别名展开、无结果、限量与幕序、void 排除、多工具调用兼容、原有工具回归。
// 运行：npx esbuild tests/eventTools.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { TOOL_DEFINITIONS, getTools, execTool } from '../src/wanshi/core/tools';
import { appendEvent } from '../src/wanshi/core/eventLog';
import { newGameState } from '../src/wanshi/types';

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
const names = () => TOOL_DEFINITIONS.map(tool => tool.name);

console.log('== 1. 工具注册冒烟 ==');
{
  check('1a 工具表包含全部原有工具与 tool_search', ['read_story', 'read_components', 'read_plot', 'read_world_logic', 'read_chronicle', 'read_history', 'read_cleanup', 'opening_draw', 'tj_upsert_ladder', 'tj_upsert_entry', 'tj_delete', 'tj_upsert_state', 'ev_query', 'ev_record', 'ev_close', 'ev_revise', 'ev_conflict', 'inspire_list', 'inspire', 'tj_generate_image', 'web_search', 'read_link', 'tool_search', 'read_skill', 'plan_update', 'get_context_remaining'].every(name => names().includes(name)) && names().length === 26, names());
  check('1b 新增 ev_record / ev_query', names().includes('ev_record') && names().includes('ev_query'));
  mem.set('wanshi_image_cfg', JSON.stringify({ url: 'https://img.example.com/v1', key: 'k', model: 'm', size: '800x800' }));
  // v1.3.14 中等档：生图工具改按需，不再常驻；配好接口后 tool_search 可取回
  const loadedImg = new Set<string>();
  const foundImg = JSON.parse(execTool(newGameState(), 'tool_search', { query: 'tj_generate_image' }, loadedImg));
  check('1c 画图接口配好后生图工具开放', foundImg.some((t: { function: { name: string } }) => t.function.name === 'tj_generate_image'));
  mem.delete('wanshi_image_cfg');
}

console.log('== 2. ev_record：AI 主动记录 ==');
{
  const g = newGameState();
  g.messages = [{ role: 'user', content: 'u1' }];
  const r = execTool(g, 'ev_record', { kind: 'promise', summary: '与赵继安约定护送药材', entities: ['赵继安'], importance: 3 });
  check('2a 回执格式且不触发 onNotice（不以 已注册/已登记/已立档位 开头）', r.startsWith('已记：') && r.includes('（关联 赵继安）') && !/^已注册|^已登记|^已立档位/.test(r), r);
  const ev = g.eventLog!.events[0];
  check('2b source 强制为 ai、幕序取 messages.length（AI 报值被覆盖）',
    ev.source === 'ai' && ev.turn === g.messages.length && ev.importance === 3 && ev.kind === 'promise' && ev.summary === '与赵继安约定护送药材', ev);
  execTool(g, 'ev_record', { kind: 'relief', summary: '王管事赠止血丹', turn: 99, source: 'auto' });
  check('2c 缺省 importance=2；turn/source 注入值不可被参数覆盖', g.eventLog!.events[1].importance === 2 && g.eventLog!.events[1].turn === 1 && g.eventLog!.events[1].source === 'ai');
}

console.log('== 3. ev_record：非法参数 ==');
{
  const g = newGameState();
  const bad1 = execTool(g, 'ev_record', { kind: 'magic', summary: 'x' });
  check('3a kind 不在白名单 → 如实拒绝并给原因', bad1.startsWith('事件未记录：') && !!bad1.slice('事件未记录：'.length) && (g.eventLog === undefined || g.eventLog.events.length === 0), bad1);
  const bad2 = execTool(g, 'ev_record', { kind: 'relief', summary: '   ' });
  check('3b 空简述 → 如实拒绝', bad2.startsWith('事件未记录：') && (g.eventLog === undefined || g.eventLog.events.length === 0), bad2);
  const tol = execTool(g, 'ev_record', { kind: 'relief', summary: '李四出手相助', importance: 'high', entities: '李四' });
  check('3c importance/entities 类型容错（默认 2、非数组实体被过滤后正常记录）', tol.startsWith('已记：') && g.eventLog!.events[0].importance === 2 && g.eventLog!.events[0].entities === undefined, tol);
}

console.log('== 4. ev_record：重复与合并 ==');
{
  const g = newGameState();
  g.messages = [{ role: 'user', content: 'u' }];
  const r1 = execTool(g, 'ev_record', { kind: 'item_transfer', summary: '短剑交赵继安保管', entities: ['赵继安'] });
  const r2 = execTool(g, 'ev_record', { kind: 'item_transfer', summary: '短剑交赵继安保管', entities: ['短剑'] });
  check('4a 重复提交 → 已记过且不落新条', r2.startsWith('已记过，未重复：') && g.eventLog!.events.length === 1, r2);
  check('4b 同幂等键补报实体 → 事件实体已合并', g.eventLog!.events[0].entities!.join(',') === '赵继安,短剑' && r2.includes('赵继安、短剑'), r2);
  check('4c 首次回执为 已记', r1.startsWith('已记：') && !r1.includes('未重复'));
}

console.log('== 5. ev_query：空与各筛选维度 ==');
{
  const g = newGameState();
  check('5a 空日志 → 如实说明', execTool(g, 'ev_query', {}).startsWith('剧情事件为空'));

  g.messages = [{ role: 'user', content: '1' }];
  execTool(g, 'ev_record', { kind: 'promise', summary: '与赵继安约定护送药材', entities: ['赵继安'], importance: 3 });
  g.messages.push({ role: 'assistant', content: 'a' });
  execTool(g, 'ev_record', { kind: 'betrayal', summary: '赵继安隐瞒货物来历' });
  g.messages.push({ role: 'assistant', content: 'a' });
  execTool(g, 'ev_record', { kind: 'item_transfer', summary: '短剑交赵继安保管', entities: ['赵继安', '短剑'] });
  g.messages.push({ role: 'assistant', content: 'a' });
  execTool(g, 'ev_record', { kind: 'quest', summary: '护送药材委托完成', importance: 2 });

  const byEntity = execTool(g, 'ev_query', { entities: ['赵继安'] });
  check('5b 按人物查：命中 2 条（消息下标 1/3）', byEntity.includes('共 2 条') && byEntity.includes('消息下标 1 [承诺]') && byEntity.includes('消息下标 3 [物品]') && !byEntity.includes('消息下标 2'), byEntity);
  const byKind = execTool(g, 'ev_query', { kind: 'betrayal' });
  check('5c 按类型查：命中 1 条', byKind.includes('共 1 条') && byKind.includes('[背叛]'));
  const byKw = execTool(g, 'ev_query', { keyword: '护送' });
  check('5d 按关键词查：命中 2 条', byKw.includes('共 2 条') && byKw.includes('与赵继安约定护送药材') && byKw.includes('护送药材委托完成'));
  const byImp = execTool(g, 'ev_query', { min_importance: 3 });
  check('5e 按重要性查：只返回 importance=3', byImp.includes('共 1 条') && byImp.includes('〔长期〕'));
  const combo = execTool(g, 'ev_query', { entities: ['赵继安'], keyword: '短剑' });
  check('5f 组合过滤（实体+关键词）', combo.includes('共 1 条') && combo.includes('短剑交赵继安保管'));
  const none = execTool(g, 'ev_query', { entities: ['张三'] });
  check('5g 无结果 → 如实返回', none === '没有符合条件的剧情事件', none);
  const all = execTool(g, 'ev_query', { sort: 'turn' });
  check('5h 无筛选返回全部 4 条（消息顺序）', all.includes('共 4 条') && all.indexOf('消息下标 1') < all.indexOf('消息下标 2') && all.indexOf('消息下标 2') < all.indexOf('消息下标 3'));
  const original = g.eventLog!.events[0];
  const byId = execTool(g, 'ev_query', { event_id: original.id });
  check('精确引用只返回指定事件并累计提取次数', byId.includes('共 1 条') && byId.split('\n')[1]?.startsWith(original.id + ' ') && (original.extracts ?? 0) > 0, byId);

  // 别名展开：注册条目别名后，用正名可查到以别名记录的事件
  execTool(g, 'tj_upsert_ladder', { category: '人物', name: '凡品', rank: 1, color: '#a9a59b' });
  execTool(g, 'tj_upsert_entry', { name: '赵继安', kind: '人物', grade: '凡品', desc: '剑修', aliases: ['赵师兄'] });
  g.messages.push({ role: 'assistant', content: 'a' });
  execTool(g, 'ev_record', { kind: 'relationship', summary: '赵师兄指点剑法', entities: ['赵师兄'] });
  const byAlias = execTool(g, 'ev_query', { entities: ['赵继安'] });
  check('5i 别名展开：正名查到别名事件', byAlias.includes('共 3 条') && byAlias.includes('赵师兄指点剑法'), byAlias);
  const byAliasReverse = execTool(g, 'ev_query', { entities: ['赵师兄'] });
  check('5j 别名反查：用别名查到正名事件', byAliasReverse.includes('共 3 条'));
}

console.log('== 6. ev_query：限量与幕序 ==');
{
  const g = newGameState();
  for (let i = 1; i <= 30; i++) {
    g.messages.push({ role: 'user', content: String(i) });
    execTool(g, 'ev_record', { kind: 'world', summary: '例行记事' + i });
  }
  const out = execTool(g, 'ev_query', { limit: 10, sort: 'turn' });
  check('6a 计数行如实披露总量与显示量', out.includes('共 30 条') && out.includes('显示最近 10 条'), out.split('\n')[0]);
  const turns = out.split('\n').slice(1).map(line => Number(line.match(/消息下标 (\d+)/)?.[1]));
  check('6b 返回最近 10 条且幕序正序（第21-30幕）', turns.length === 10 && turns[0] === 21 && turns[9] === 30 && turns.every((t, i) => i === 0 || t > turns[i - 1]), turns);
  const cap = execTool(g, 'ev_query', { limit: 999 });
  check('6c limit 上限 50 兜底', cap.split('\n').length - 1 === 30);
}

console.log('== 7. ev_query：void 作废事件排除 ==');
{
  const g = newGameState();
  g.messages = [{ role: 'user', content: 'u' }];
  appendEvent(g, { kind: 'world', summary: '记错的一条', turn: 1, source: 'auto', status: 'void' });
  appendEvent(g, { kind: 'world', summary: '有效的一条', turn: 1, source: 'auto' });
  const out = execTool(g, 'ev_query', { keyword: '一条' });
  check('7a void 事件不返回', out.includes('共 1 条') && out.includes('有效的一条') && !out.includes('记错的一条'), out);
  const id = g.eventLog!.events[0].id;
  check('精确引用默认过滤作废，显式指定作废状态可追溯', execTool(g, 'ev_query', { event_id: id }) === '没有符合条件的剧情事件'
    && execTool(g, 'ev_query', { event_id: id, status: 'void' }).includes('〔已作废〕' + id));
}

console.log('== 8. 多工具调用兼容（模拟引擎逐个执行） ==');
{
  const g = newGameState();
  g.messages = [{ role: 'user', content: 'u' }];
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [
    { name: 'ev_record', args: { kind: 'promise', summary: '与裴先生约定三日后交符纸', entities: ['裴先生'] } },
    { name: 'ev_record', args: { kind: 'promise', summary: '与裴先生约定三日后交符纸' } }, // 同轮重复
    { name: 'ev_record', args: { kind: 'foreshadow', summary: '裴先生袖中露出一枚残符' } },
    { name: 'ev_query', args: { keyword: '裴先生' } },
  ];
  const results = calls.map(c => execTool(g, c.name, c.args));
  check('8a 三个记录调用依次成功（重复者幂等）', results[0].startsWith('已记：') && results[1].startsWith('已记过，未重复：') && results[2].startsWith('已记：'), results);
  check('8b 同轮查询能看到本轮新记事件', results[3].includes('共 2 条') && results[3].includes('与裴先生约定三日后交符纸') && results[3].includes('残符'), results[3]);
  check('8c 状态最终一致：2 条事件、无重复', g.eventLog!.events.length === 2);
}

console.log('== 9. 原有工具回归 ==');
{
  const g = newGameState();
  g.messages = [{ role: 'user', content: 'u' }];
  const state = execTool(g, 'tj_upsert_state', { name: '身体', value: '62' });
  check('9a tj_upsert_state（修行页）回执与写回不变', state === '已登记：身体 = 62（修行页五维已更新）' && g.stats.health === 62, state);
  // P2-9：v1.3.67 起 tj_upsert_state 只认 name/value（kind/state/relations 作废），缺 value 会在参数校验就被拦，
  // 到不了“只登记修行页上的项”的拒收分支；补 value 才能走到拒收逻辑。
  const task = execTool(g, 'tj_upsert_state', { name: '护送药材', value: '完成' });
  check('9a2 tj_upsert_state（任务）被拒且不落 quest 事件', task.includes('只登记修行页上的项') && !(g.eventLog?.events.some(e => e.summary === '任务「护送药材」完成')), task);
  const book = execTool(g, 'read_story', { section: '主持总则' });
  const lr = (g as unknown as { loadedRules?: unknown[] }).loadedRules;
  check('9b read_story 按需读取（当轮有效，不写 loadedRules）', typeof book === 'string' && book.includes('主持总则') && book.includes('当轮有效') && (lr === undefined || (Array.isArray(lr) && lr.length === 0)), { hasLr: lr !== undefined, lrLen: Array.isArray(lr) ? lr.length : null });
  const unknown = execTool(g, 'ev_nonsense', {});
  check('9c 未知工具回执不变', unknown.startsWith('未知工具：'), unknown);
}

console.log('== 10. 生图双档模型（雷总 11-23 令：主要强、次要弱，AI 自主挑选） ==');
{
  globalThis.fetch = async () => new Response(null, { status: 503 });
  const g = newGameState();
  execTool(g, 'tj_upsert_ladder', { category: '人物', name: '凡品', rank: 1, color: '#9aa' });
  execTool(g, 'tj_upsert_entry', { name: '赵继安', kind: '人物', grade: '凡品', desc: '药材铺掌柜' });
  // 生图门槛（2026-11-24 绽定）：在 5 个不同事件里出现过，或九项详实资料——补 5 个事件满足前者
  appendEvent(g, { kind: 'relationship', summary: '赵继安药材铺初见', entities: ['赵继安'], importance: 2, turn: 1, source: 'ai' });
  appendEvent(g, { kind: 'quest', summary: '赵继安委托护送药材', entities: ['赵继安'], importance: 2, turn: 2, source: 'ai' });
  appendEvent(g, { kind: 'quest', summary: '赵继安再托送丹', entities: ['赵继安'], importance: 2, turn: 3, source: 'ai' });
  appendEvent(g, { kind: 'relationship', summary: '赵继安夜谈旧事', entities: ['赵继安'], importance: 2, turn: 4, source: 'ai' });
  appendEvent(g, { kind: 'quest', summary: '赵继安引荐丹师', entities: ['赵继安'], importance: 2, turn: 5, source: 'ai' });
  mem.set('wanshi_image_cfg', JSON.stringify({ url: 'https://img.example.com/v1', key: 'k', model: 'strong-model', model2: 'cheap-model', size: '800x800' }));
  const rMain = execTool(g, 'tj_generate_image', { name: '赵继安', model_choice: '主要' });
  check('10a 选主要 → 回执标主要模型', rMain.includes('主要模型') && !rMain.includes('次要模型'), rMain);
  const rSec = execTool(g, 'tj_generate_image', { name: '赵继安', model_choice: '次要' });
  check('10b 选次要且已配 model2 → 回执标次要模型', rSec.includes('次要模型') && !rSec.includes('未配次要模型'), rSec);
  const rDef = execTool(g, 'tj_generate_image', { name: '赵继安' });
  check('10c 不填档位 → 默认主要模型', rDef.includes('主要模型'), rDef);
  mem.set('wanshi_image_cfg', JSON.stringify({ url: 'https://img.example.com/v1', key: 'k', model: 'strong-model', size: '800x800' }));
  const rFall = execTool(g, 'tj_generate_image', { name: '赵继安', model_choice: '次要' });
  check('10d 未配次要 → 回落主要并注明', rFall.includes('主要模型（未配次要模型，已用主要）'), rFall);
  mem.delete('wanshi_image_cfg');
}

console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
