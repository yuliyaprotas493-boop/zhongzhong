// GC-DAY 清账日测试（Node 直跑，零测试框架依赖）
// 覆盖：周期触发与纯函数性（P0-FIX-02）、markGcDone 推进、孤儿死卡判定（含新卡保护 P1-FIX-03）、
//       待清任务、账实核对、未入册名字、归档唤醒、相似名分级、提取强化、下架反向链接提示。
// 运行：npx -y tsx --test tests/gc.test.ts（或随 tests/*.test.ts 一起跑）
import { execTool } from '../src/wanshi/core/tools';
import { appendEvent, buildEventContext } from '../src/wanshi/core/eventLog';
import { buildGcContext, markGcDone, GC_INTERVAL } from '../src/wanshi/core/gc';
import { ensureTujian, upsertStatus, upsertTask } from '../src/wanshi/core/tujian';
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
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + String(extra).slice(0, 400) : '')); }
}

type G = ReturnType<typeof newGameState>;
function setup(turn: number): G {
  const g = newGameState();
  g.messages = Array.from({ length: turn }, (_, i) => ({ role: 'user' as const, content: 'u' + i }));
  execTool(g, 'tj_upsert_ladder', { category: '人物', name: '凡品', rank: 1, color: '#9aa' });
  execTool(g, 'tj_upsert_ladder', { category: '物品', name: '凡品', rank: 1, color: '#9aa' });
  return g;
}
/** 把条目伪装成旧卡：注册时间提前，绕开新卡保护（P1-FIX-03） */
function ageEntry(g: G, name: string, createdTurn = 1) {
  const e = ensureTujian(g).entries[name];
  if (e) e.createdTurn = createdTurn;
}

console.log('== 1. 周期触发与纯函数性 ==');
{
  // 孤儿判定窗口（60 条消息）大于清账周期（40 条），用 3 个周期的消息量让死卡候选可出现
  const g = setup(GC_INTERVAL * 3);
  execTool(g, 'tj_upsert_entry', { name: '老张', kind: '人物', grade: '凡品', desc: '无人提及' });
  ageEntry(g, '老张');
  g.gcTurn = GC_INTERVAL * 2 + 1; // 上次盘点在第 81 条消息，距现在 39 条——未满周期
  check('1a 未到周期不触发', buildGcContext(g) === '');
  g.messages.push({ role: 'user', content: 'x' });
  const r = buildGcContext(g);
  check('1b 到周期触发且带标题', r.includes('清账日'), r.slice(0, 80));
  check('1c 同请求内二次调用仍返回清单（纯函数，不推进）', buildGcContext(g).includes('清账日'));
  markGcDone(g);
  check('1d markGcDone 推进周期', g.gcTurn === g.messages.length && buildGcContext(g) === '');
  g.messages.push({ role: 'user', content: 'y' });
  check('1e 幕数未满周期不再触发', buildGcContext(g) === '');
  // 1f 引擎口径回归（B 轮长对话发现）：构建在奇数消息长度、提交在偶数长度，
  // 无条件推进会让阈值在两次构建之间被跨过——清单必须在实际注入过的请求提交后才推进。
  const g2 = newGameState();
  execTool(g2, 'tj_upsert_ladder', { category: '人物', name: '凡品', rank: 1, color: '#9aa' });
  execTool(g2, 'tj_upsert_entry', { name: '老张', kind: '人物', grade: '凡品', desc: '无人提及' });
  ensureTujian(g2).entries['老张'].createdTurn = 1;
  let delivered = false;
  for (let i = 0; i < 60 && !delivered; i++) {
    g2.messages.push({ role: 'user', content: 'u' });
    const due = buildGcContext(g2) !== '';
    if (due) delivered = true;
    g2.messages.push({ role: 'assistant', content: 'a' });
    if (due) markGcDone(g2);
  }
  check('1f 引擎口径下清单必然送达（P0-FIX-02 回归）', delivered, '60 轮内未触发');
}

console.log('== 2. 孤儿死卡判定 ==');
{
  const g = setup(GC_INTERVAL * 3);
  execTool(g, 'tj_upsert_entry', { name: '老张', kind: '人物', grade: '凡品', desc: '无人提及' });
  execTool(g, 'tj_upsert_entry', { name: '老李', kind: '人物', grade: '凡品', desc: '曾出场' });
  execTool(g, 'tj_upsert_entry', { name: '老王', kind: '人物', grade: '凡品', desc: '被状态引用' });
  execTool(g, 'tj_upsert_entry', { name: '老赵', kind: '人物', grade: '凡品', desc: '刚注册' });
  ageEntry(g, '老张');
  ageEntry(g, '老李');
  ageEntry(g, '老王');
  upsertStatus(ensureTujian(g), { name: '人脉', value: '广', relations: [{ target: '老王' }] });
  appendEvent(g, { kind: 'relationship', summary: '与老李叙旧', entities: ['老李'], turn: 110, source: 'ai' });
  const r = buildGcContext(g);
  check('2a 零引用且从未提及 → 死卡候选', r.includes('死卡候选') && r.includes('老张'), r.slice(0, 200));
  check('2b 近期被提及不入选', !(r.includes('死卡候选') && r.slice(r.indexOf('死卡候选')).includes('老李（')), r);
  check('2c 被状态引用不入选', !(r.includes('死卡候选') && r.slice(r.indexOf('死卡候选')).includes('老王（')), r);
  check('2d 新注册卡不进死卡候选（P1-FIX-03）', !(r.includes('死卡候选') && r.slice(r.indexOf('死卡候选')).includes('老赵（')), r);
}

console.log('== 3. 待清任务 ==');
{
  const g = setup(GC_INTERVAL);
  upsertTask(ensureTujian(g), { name: '护送药材', state: '完成' });
  upsertTask(ensureTujian(g), { name: '寻访灵草', state: '进行' });
  const r = buildGcContext(g);
  check('3a 完结任务入选', r.includes('待清任务') && r.includes('护送药材'), r.slice(0, 200));
  check('3b 进行中任务不入选', !(r.includes('待清任务') && r.includes('寻访灵草')), r);
}

console.log('== 4. 账实核对 ==');
{
  const g = setup(GC_INTERVAL);
  execTool(g, 'tj_upsert_entry', { name: '赵大', kind: '人物', grade: '凡品', desc: '已故', aliases: ['赵大爷'] });
  ageEntry(g, '赵大');
  appendEvent(g, { kind: 'death', summary: '赵大身故', entities: ['赵大爷'], turn: 5, source: 'ai' });
  const r = buildGcContext(g);
  check('4a 生死事件按别名命中在册条目 → 核对（P2-FIX-02）', r.includes('账实核对') && r.includes('赵大'), r.slice(0, 200));
}

console.log('== 5. 未入册名字 ==');
{
  const g = setup(GC_INTERVAL);
  appendEvent(g, { kind: 'quest', summary: '路人甲托付家书', entities: ['路人甲'], turn: 3, source: 'ai' });
  appendEvent(g, { kind: 'quest', summary: '路人甲再次捎信', entities: ['路人甲'], turn: 4, source: 'ai' });
  appendEvent(g, { kind: 'quest', summary: '路人乙问路', entities: ['路人乙'], turn: 5, source: 'ai' });
  const r = buildGcContext(g);
  check('5a 出现两次以上 → 提示入册', r.includes('未入册名字') && r.includes('路人甲'), r.slice(0, 200));
  check('5b 只出现一次不提示', !(r.includes('未入册名字') && r.includes('路人乙')), r);
  // P2-FIX-02：别名也算「已入册」，不进未入册名单
  const g2 = setup(GC_INTERVAL);
  execTool(g2, 'tj_upsert_entry', { name: '钱掌柜', kind: '人物', grade: '凡品', desc: '掌柜', aliases: ['钱老板'] });
  appendEvent(g2, { kind: 'quest', summary: '钱老板捎信', entities: ['钱老板'], turn: 3, source: 'ai' });
  appendEvent(g2, { kind: 'quest', summary: '钱老板再捎信', entities: ['钱老板'], turn: 4, source: 'ai' });
  const r2 = buildGcContext(g2);
  check('5c 别名命中不进未入册名单（P2-FIX-02）', !(r2.includes('未入册名字') && r2.includes('钱老板')), r2);
}

console.log('== 6. 归档唤醒 ==');
{
  const g = setup(GC_INTERVAL);
  execTool(g, 'tj_upsert_entry', { name: '王铁匠', kind: '人物', grade: '凡品', desc: '铁匠' });
  execTool(g, 'tj_delete', { name: '王铁匠', type: '条目' });
  appendEvent(g, { kind: 'relationship', summary: '又去找王铁匠打铁', entities: ['王铁匠'], turn: 35, source: 'ai' });
  const r = buildGcContext(g);
  check('6a 归档条目近期被提及 → 唤醒提示', r.includes('归档唤醒') && r.includes('王铁匠'), r.slice(0, 200));
}

console.log('== 7. 相似名分级 ==');
{
  const g = setup(GC_INTERVAL);
  execTool(g, 'tj_upsert_entry', { name: '赵继安', kind: '人物', grade: '凡品', desc: '药材铺掌柜' });
  const near = execTool(g, 'tj_upsert_entry', { name: '赵继', kind: '人物', grade: '凡品', desc: '近名' });
  check('7a 字数差 1 的近名仍拦截', near.includes('疑似已有相近条目') && near.includes('未保存'), near);
  const far = execTool(g, 'tj_upsert_entry', { name: '赵继安的师兄', kind: '人物', grade: '凡品', desc: '远名' });
  check('7b 字数差 ≥2 的远名放行并提示', far.startsWith('已注册') && far.includes('名字相近'), far);
  check('7c 远名确已保存', !!ensureTujian(g).entries['赵继安的师兄']);
}

console.log('== 8. 提取强化 ==');
{
  const g = setup(GC_INTERVAL);
  appendEvent(g, { kind: 'foreshadow', summary: '孙药师留下半张药方', entities: ['孙药师'], turn: 1, importance: 2, source: 'ai' });
  for (let i = 2; i <= 21; i++) appendEvent(g, { kind: 'quest', summary: '日常琐事' + i, turn: i, importance: 2, source: 'ai' });
  const before = buildEventContext(g);
  check('8a 未被提取时跌出近期档', !before.includes('孙药师'), before.slice(0, 120));
  for (let k = 0; k < 3; k++) execTool(g, 'ev_query', { entities: ['孙药师'] });
  const after = buildEventContext(g);
  check('8b 命中三次后升入重要档', after.includes('孙药师'), after.slice(0, 120));
  // P1-FIX-05：空条件全量查询不刷提取次数
  const g2 = setup(GC_INTERVAL);
  appendEvent(g2, { kind: 'foreshadow', summary: '周先生留下字条', entities: ['周先生'], turn: 1, importance: 2, source: 'ai' });
  for (let i = 2; i <= 21; i++) appendEvent(g2, { kind: 'quest', summary: '琐事' + i, turn: i, importance: 2, source: 'ai' });
  execTool(g2, 'ev_query', {});
  execTool(g2, 'ev_query', {});
  execTool(g2, 'ev_query', {});
  check('8c 空条件查询不刷提取次数（P1-FIX-05）', !buildEventContext(g2).includes('周先生'), buildEventContext(g2).slice(0, 120));
}

console.log('== 9. 下架反向链接提示 ==');
{
  const g = setup(GC_INTERVAL);
  execTool(g, 'tj_upsert_entry', { name: '赤铜剑', kind: '剑', grade: '凡品', desc: '法器' });
  upsertTask(ensureTujian(g), { name: '修剑', state: '进行', relations: [{ target: '赤铜剑' }] });
  appendEvent(g, { kind: 'item_transfer', summary: '购得赤铜剑', entities: ['赤铜剑'], turn: 2, source: 'ai' });
  const r = execTool(g, 'tj_delete', { name: '赤铜剑', type: '条目' });
  check('9a 下架回执列出引用（任务+事件）', r.includes('注意仍有引用') && r.includes('任务「修剑」') && r.includes('相关事件 1 条'), r);
  const g2 = setup(GC_INTERVAL);
  execTool(g2, 'tj_upsert_entry', { name: '凡铁', kind: '材料', grade: '凡品', desc: '无引用' });
  const r2 = execTool(g2, 'tj_delete', { name: '凡铁', type: '条目' });
  check('9b 无引用则不带提示', r2.includes('已下架归档') && !r2.includes('注意仍有引用'), r2);
  // P2-FIX-02：事件按别名命中也计入反向引用
  const g3 = setup(GC_INTERVAL);
  execTool(g3, 'tj_upsert_entry', { name: '青锋剑', kind: '剑', grade: '凡品', desc: '法器', aliases: ['青锋'] });
  appendEvent(g3, { kind: 'item_transfer', summary: '购得青锋', entities: ['青锋'], turn: 2, source: 'ai' });
  const r3 = execTool(g3, 'tj_delete', { name: '青锋剑', type: '条目' });
  check('9c 别名事件计入反向引用（P2-FIX-02）', r3.includes('相关事件 1 条'), r3);
}

console.log('\n共 ' + (pass + failCount) + ' 项，通过 ' + pass + '，失败 ' + failCount);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
