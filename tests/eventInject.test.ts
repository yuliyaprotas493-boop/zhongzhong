// EVENT-05 上下文注入与记忆整合测试（Node 直跑，零测试框架依赖）
// 覆盖：事件进入上下文、相关事件筛选（人物/任务锚点）、重要事件长期保留、普通事件限量、
//       事件为空/旧档兼容、void 排除、条数与字符预算、长对话稳定、队列整体回归（自动+AI 记录→存档→下一轮注入）。
// 运行：npx esbuild tests/eventInject.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { appendEvent, EVENT_INJECT_MAX_IMPORTANT, EVENT_INJECT_MAX_CHARS } from '../src/wanshi/core/eventLog';
import { execTool } from '../src/wanshi/core/tools';
import { ensureTujian, upsertTask } from '../src/wanshi/core/tujian';
import { parseLine, newCtx } from '../src/wanshi/protocol/parser';
import { buildSystemPrompt } from '../src/wanshi/core/prompt';
import { loadSaves, loadState, newSlot, saveState } from '../src/wanshi/core/storage';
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
/** 提取事件区并统计注入条目（新架构：事件区之后还有 GC/脉搏/事实投影/人物记忆层，只统计事件区自身） */
function eventSection(prompt: string): { section: string; turns: number[] } {
  const at = prompt.indexOf('# 剧情事件');
  if (at < 0) return { section: '', turns: [] };
  const rest = prompt.slice(at);
  const next = rest.slice(1).search(/\n# /);
  const section = next < 0 ? rest : rest.slice(0, next + 1);
  const turns = [...section.matchAll(/消息下标 (\d+)/g)].map(match => Number(match[1]));
  return { section, turns };
}
function record(st: GameState, kind: string, summary: string, opts: { entities?: string[]; importance?: 1 | 2 | 3; turn?: number } = {}) {
  appendEvent(st, { kind, summary, source: 'auto', turn: opts.turn ?? st.messages.length, ...(opts.entities ? { entities: opts.entities } : {}), ...(opts.importance ? { importance: opts.importance } : {}) });
}

console.log('== 1. 事件正确进入上下文 ==');
{
  const st = newGameState();
  st.messages = [{ role: 'user', content: 'u' }];
  record(st, 'promise', '与赵继安约定护送药材', { entities: ['赵继安'], importance: 2 });
  const p = buildSystemPrompt(st, []);
  const { section, turns } = eventSection(p);
  check('1a 事件区存在且含事件行', section.includes('消息下标 1 [承诺] 与赵继安约定护送药材'), section.slice(0, 200));
  check('1b 事件区在卷宗与事件无重复层（无卷宗时仅事件区）', turns.length === 1);
}

console.log('== 2. 重要事件长期保留 ==');
{
  const st = newGameState();
  record(st, 'promise', '早期的重要承诺', { importance: 3, turn: 5 });
  for (let t = 6; t <= 45; t++) record(st, 'world', '无关流水' + t, { importance: 1, turn: t });
  const { section, turns } = eventSection(buildSystemPrompt(st, []));
  check('2a 第5幕的重要承诺未被近期流水挤掉', turns.includes(5), section.slice(0, 300));
  check('2b 非重要事件只注入最近 12 条（第34-45幕）', turns.filter(t => t >= 6).length === 12 && !turns.includes(29) && turns.includes(45), turns);
}

console.log('== 3. 相关事件筛选（人物/任务锚点） ==');
{
  const st = newGameState();
  st.dash.people = [{ name: '赵继安', role: '剑修', val: 40, note: '' }];
  record(st, 'promise', '赵继安受过玩家救命之恩', { entities: ['赵继安'], importance: 1, turn: 3 });
  record(st, 'betrayal', '无名路人骗走盘缠', { entities: ['路人甲'], importance: 1, turn: 4 });
  for (let t = 5; t <= 40; t++) record(st, 'world', '无关流水' + t, { importance: 1, turn: t });
  const { section, turns } = eventSection(buildSystemPrompt(st, []));
  check('3a 在册人物的早期相关事件被检索注入', turns.includes(3) && section.includes('救命之恩'), section.slice(0, 300));
  check('3b 非相关早期事件不注入', !turns.includes(4), turns);
  // 进行中任务作为锚点：相关事件已超出近期 12 条窗口，只能经「相关」档捞回
  const st2 = newGameState();
  upsertTask(ensureTujian(st2), { name: '寻访灵药', state: '进行', relations: [{ target: '青松院' }] });
  record(st2, 'foreshadow', '青松院王管事提过灵药线索', { entities: ['青松院'], importance: 1, turn: 2 });
  for (let t = 3; t <= 20; t++) record(st2, 'world', '无关流水' + t, { importance: 1, turn: t });
  const { section: s2, turns: t2 } = eventSection(buildSystemPrompt(st2, []));
  check('3c 进行中任务的早期关联事件经相关档注入', t2.includes(2) && s2.includes('灵药线索'), t2);
  check('3c2 注入条数 = 相关1 + 近期12，无关早期事件不带进来', t2.length === 13 && !t2.includes(3) && t2.includes(20), t2);
}

console.log('== 4. 普通事件数量限制 ==');
{
  const st = newGameState();
  for (let t = 1; t <= 40; t++) record(st, 'world', '例行' + t, { importance: 1, turn: t });
  const { turns } = eventSection(buildSystemPrompt(st, []));
  check('4a 无关普通事件注入不超过 12 条', turns.length === 12, turns);
}

console.log('== 5. 事件为空时的兼容 ==');
{
  const empty = buildSystemPrompt(newGameState(), []);
  check('5a 无 eventLog 字段（旧档/新档）→ 无事件区且不崩', !empty.includes('# 剧情事件') && empty.includes('妄想目标'));
  const blank = newGameState();
  blank.eventLog = { events: [] };
  check('5b 空事件表 → 无事件区', !eventSection(buildSystemPrompt(blank, [])).section);
}

console.log('== 6. void 作废事件排除 ==');
{
  const st = newGameState();
  record(st, 'world', '记错的一条', { turn: 1 });
  appendEvent(st, { kind: 'world', summary: '作废的一条', turn: 1, source: 'auto', status: 'void' });
  record(st, 'world', '有效的一条', { turn: 2 });
  const { section } = eventSection(buildSystemPrompt(st, []));
  check('6a void 事件不注入（存档仍保留）', section.includes('有效的一条') && !section.includes('作废的一条') && st.eventLog!.events.length === 3, section.slice(0, 200));
}

console.log('== 7. 超出注入预算时的处理 ==');
{
  // 字符预算：30 条重要 + 200 条无关普通 → 重要全保、普通按预算从新到旧补、总量不超 4000
  const st = newGameState();
  for (let t = 1; t <= 30; t++) record(st, 'world', '重要里程碑' + t, { importance: 3, turn: t });
  for (let t = 31; t <= 230; t++) record(st, 'world', '普通流水' + t, { importance: 1, turn: t });
  const { section, turns } = eventSection(buildSystemPrompt(st, []));
  const impTurns = turns.filter(t => t <= 30);
  check('7a 字符预算内重要事件全部保留', impTurns.length === 30, impTurns);
  check('7b 注入区总字符不超预算', section.length <= EVENT_INJECT_MAX_CHARS, section.length);
  check('7c 普通事件只补入预算允许的最近部分（不含最老的普通流水）', !turns.includes(31) && turns.includes(230), turns);
  // 重要事件条数上限（防极端档位体积）：65 条重要只注入最新 60
  const st2 = newGameState();
  for (let t = 1; t <= EVENT_INJECT_MAX_IMPORTANT + 5; t++) record(st2, 'world', '重要' + t, { importance: 3, turn: t });
  const { turns: t2 } = eventSection(buildSystemPrompt(st2, []));
  check('7d 重要事件条数上限生效（最新 60 条）', t2.length === EVENT_INJECT_MAX_IMPORTANT && !t2.includes(1) && t2.includes(EVENT_INJECT_MAX_IMPORTANT + 5), t2.length);
}

console.log('== 8. 长对话场景下的上下文稳定性 ==');
{
  const st = newGameState();
  for (let i = 0; i < 400; i++) st.messages.push({ role: i % 2 ? 'assistant' : 'user', content: '第' + i + '条' });
  st.dash.people = [{ name: '赵继安', role: '剑修', val: 50, note: '' }];
  for (let t = 1; t <= 300; t++) {
    if (t % 30 === 0) record(st, 'promise', '与赵继安的长约' + t, { entities: ['赵继安'], importance: 3, turn: t });
    else record(st, 'world', '流水' + t, { importance: 1, turn: t });
  }
  const p = buildSystemPrompt(st, []);
  const { section, turns } = eventSection(p);
  check('8a 300 条事件下注入区仍在预算内且构建成功', section.length > 0 && section.length <= EVENT_INJECT_MAX_CHARS, section.length);
  check('8b 长线重要承诺全保留、相关事件可检索', turns.filter(t => t % 30 === 0).length === 10 && section.includes('长约300'));
}

console.log('== 9. 与既有记忆层整合回归 ==');
{
  const st = newGameState();
  st.chronicle = { 人物志: '赵继安：剑修，与主角有旧。' };
  // 新架构 read_*：当轮有效（回执在当轮消息里），不写 loadedRules；「已载入规则」层改由 loadedRules 字段驱动注入（存档兼容保留）
  execTool(st, 'read_story', { section: '主持总则' });
  const lrAfterRead = (st as unknown as { loadedRules?: unknown[] }).loadedRules;
  (st as unknown as { loadedRules?: { section: string; content: string }[] }).loadedRules = [{ section: '主持总则', content: '主持总则要点：先读后写，手册按需查阅。' }];
  record(st, 'relief', '赵继安施援挡下一击', { entities: ['赵继安'], importance: 2 });
  const p = buildSystemPrompt(st, []);
  check('9a 卷宗层照常注入', p.includes('【人物志】') && p.includes('剑修，与主角有旧'));
  check('9b 已载入规则层照常注入（read_* 当轮有效不写层；loadedRules 字段驱动）', lrAfterRead === undefined && p.includes('已载入规则') && p.includes('主持总则'), { wroteLr: lrAfterRead !== undefined, hasLayer: p.includes('已载入规则') });
  check('9c 事件层与既有层并存', eventSection(p).section.includes('施援挡下一击'));
  const ctx = buildSystemPrompt(newGameState(), []);
  check('9d 未载规则/无卷宗/无事件的裸档不出现空层标记（按各层 # 标题头断言）', !ctx.includes('# 已载入规则') && !ctx.includes('# 剧情卷宗') && !ctx.includes('# 剧情事件'));
}

console.log('== 10. 队列整体回归：记录→存档→下一轮注入 ==');
{
  loadSaves();
  const slot = newSlot('验收测试');
  const g = newGameState();
  g.messages = [{ role: 'user', content: 'u1' }];
  execTool(g, 'ev_record', { kind: 'promise', summary: '与赵继安约定护送药材', entities: ['赵继安'], importance: 3 }); // AI 主动记录
  upsertTask(ensureTujian(g), { name: '护送药材', state: '完成', relations: [{ target: '赵继安' }] });               // 数据层直接登记（任务）
  appendEvent(g, { kind: 'quest', summary: '任务「护送药材」完成', entities: ['赵继安'], importance: 2, source: 'auto', turn: g.messages.length }); // 原工具自动记的那条
  g.cultivation = { realm: '炼气', updatedAtTurn: 1 };
  parseLine('[境] 境界::筑基·中期', newCtx(g));                                                                        // 自动记录（突破）
  slot.state = g;
  saveState(g);
  loadSaves(); // 模拟应用重启
  const loaded = loadState()!;
  const p1 = buildSystemPrompt(loaded, []);
  const { section, turns } = eventSection(p1);
  check('10a 存档加载后三类事件（AI/任务/突破）齐全且进入下一轮上下文',
    turns.length === 3 && section.includes('与赵继安约定护送药材') && section.includes('任务「护送药材」完成') && section.includes('境界突破：筑基·中期'), section.slice(0, 400));
  // 新一轮再记事件 → 下一轮上下文立即可见
  appendEvent(loaded, { kind: 'betrayal', summary: '赵继安隐瞒货物来历', source: 'ai', turn: loaded.messages.length + 1 });
  check('10b 新记事件进入下一轮上下文', eventSection(buildSystemPrompt(loaded, [])).section.includes('隐瞒货物来历'));
  // ev_query 在存档加载后仍可查询早期事件
  check('10c 存档加载后 ev_query 可查早期事件', execTool(loaded, 'ev_query', { entities: ['赵继安'] }).includes('与赵继安约定护送药材'));
}

console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
