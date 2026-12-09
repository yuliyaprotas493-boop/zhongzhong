// 剧情脉搏测试（Node 直跑，零测试框架依赖，风格对齐 gc.test.ts）
// 覆盖：窗口保护（开局不告警）、主线脉搏（重要事件缺失/在场）、人物脉搏（心愿未推进/已推进）、
//       新面孔脉搏（断档/新注册人物/新实体）、纯函数性（重复构建结果一致）、境界脉搏（长期未报告/近期报告/境界要事/无境界状态）。
// 运行：npx -y tsx --test tests/pulse.test.ts（或随 tests/*.test.ts 一起跑）
import { execTool } from '../src/wanshi/core/tools';
import { appendEvent } from '../src/wanshi/core/eventLog';
import { buildHookContext } from '../src/wanshi/core/hookWorklist';
import { buildPulseContext, PULSE_WINDOW } from '../src/wanshi/core/pulse';
import { newGameState } from '../src/wanshi/types';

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
  return g;
}
function record(g: G, kind: string, summary: string, opts: { entities?: string[]; importance?: 1 | 2 | 3 } = {}) {
  const r = appendEvent(g, { kind, summary, entities: opts.entities, importance: opts.importance, source: 'ai', turn: g.messages.length });
  if (!r.ok) throw new Error('appendEvent 失败：' + r.reason);
}

// ① 窗口保护：不足一个窗口时仅检查未清算硬钩子
{
  const g = setup(PULSE_WINDOW - 2);
  check('开局不足窗口不告警', buildPulseContext(g) === '');
}
{
  const g = setup(2);
  g.phase = 'life';
  execTool(g, 'ev_record', { kind: 'foreshadow', summary: '黑种子来历未明', importance: 3, hook: { action: '已亮相硬钩', trigger: '找到药师' } });
  g.messages.push({ role: 'assistant', content: '掌柜递来一颗黑种子。' });
  const ctx = buildHookContext(g, '黑种子');
  check('开局不足窗口仍展示已兑现正文的钩子提醒', ctx.includes('黑种子来历未明') && buildPulseContext(g) === '');
  record(g, 'quest', '找到能辨认黑种子的药师', { importance: 2 });
  check('低轮次近期推进后不提醒', buildPulseContext(g) === '');
}
{
  const g = setup(2);
  appendEvent(g, { kind: 'foreshadow', summary: '旧案已经收束', importance: 3, status: 'closed', turn: 1, source: 'ai' });
  check('低轮次已经清算的硬钩子不提醒', buildPulseContext(g) === '');
}

// ② 主线脉搏：窗口内无重要事件 → 告警；有重要事件 → 无主线告警
{
  const g = setup(PULSE_WINDOW);
  record(g, 'quest', '例行取样并登记造册', { importance: 1 });
  let ctx = buildPulseContext(g);
  check('无重要事件触发主线脉搏', ctx.indexOf('【主线脉搏】') >= 0, ctx.slice(0, 120));
  record(g, 'world', '林汐突破至炼气二层', { importance: 3 });
  ctx = buildPulseContext(g);
  check('有重要事件后主线脉搏解除', ctx.indexOf('【主线脉搏】') < 0, ctx.slice(0, 120));
}

// ③ 人物脉搏：心愿登记后无推进 → 告警；有其他事件推进 → 解除
{
  const g = setup(PULSE_WINDOW);
  record(g, 'desire', '苏禾想攒够劳绩换一册功法', { entities: ['苏禾'], importance: 2 });
  let ctx = buildPulseContext(g);
  check('心愿未推进触发人物脉搏', ctx.indexOf('【人物脉搏】') >= 0 && ctx.indexOf('苏禾') >= 0, ctx.slice(0, 160));
  record(g, 'relationship', '苏禾的功法请求获准', { entities: ['苏禾'], importance: 2 });
  ctx = buildPulseContext(g);
  check('心愿推进后人物脉搏解除', ctx.indexOf('【人物脉搏】') < 0, ctx.slice(0, 160));
}

// ④ 新面孔脉搏：窗口内无新人物 → 告警；新注册人物或新实体 → 解除
{
  const g = setup(PULSE_WINDOW);
  record(g, 'world', '坊市照常开市', { importance: 1 });
  let ctx = buildPulseContext(g);
  check('无新人物触发新面孔脉搏', ctx.indexOf('【新面孔脉搏】') >= 0, ctx.slice(0, 160));
  execTool(g, 'tj_upsert_entry', { name: '陈药師', kind: '人物', grade: '凡品', desc: '新来的药師' });
  ctx = buildPulseContext(g);
  check('新注册人物后新面孔脉搏解除', ctx.indexOf('【新面孔脉搏】') < 0, ctx.slice(0, 160));
}
{
  // 新实体路径：未入册但事件里出现的新名字同样解除
  const g = setup(PULSE_WINDOW);
  record(g, 'world', '坊市照常开市', { importance: 1 });
  record(g, 'relationship', '林汐与过路修士攀谈', { entities: ['过路修士'], importance: 1 });
  const ctx = buildPulseContext(g);
  check('事件新实体解除新面孔脉搏', ctx.indexOf('【新面孔脉搏】') < 0, ctx.slice(0, 160));
}

// ⑤ 琐事脉搏：窗口内事件不少但几乎全是琐事 → 告警；有分量的占比上来 → 解除
{
  const g = setup(PULSE_WINDOW);
  for (let i = 0; i < 9; i++) record(g, 'quest', '例行琐事' + i, { importance: 1 });
  record(g, 'world', '一次小小的例外', { importance: 2 });
  let ctx = buildPulseContext(g);
  check('琐事占比过高触发琐事脉搏', ctx.indexOf('【琐事脉搏】') >= 0, ctx.slice(0, 160));
  for (let i = 0; i < 4; i++) record(g, 'world', '要事' + i, { importance: 3 });
  ctx = buildPulseContext(g);
  check('重要事件占比回升后琐事脉搏解除', ctx.indexOf('【琐事脉搏】') < 0, ctx.slice(0, 160));
}

// ⑥ 收获脉搏：窗口内主角无收获 → 告警；有涉及主角的要事 → 解除；无主角名不检查
{
  const g = setup(PULSE_WINDOW);
  g.character['姓名'] = '林砚';
  record(g, 'quest', '例行取样并登记造册', { importance: 1 });
  record(g, 'item_transfer', '同门借走麻绳', { entities: ['苏禾'], importance: 2 });
  let ctx = buildPulseContext(g);
  check('主角无收获触发收获脉搏', ctx.indexOf('【收获脉搏】') >= 0, ctx.slice(0, 160));
  record(g, 'item_transfer', '林砚获赠一册呼吸法抄本', { entities: ['林砚'], importance: 2 });
  ctx = buildPulseContext(g);
  check('主角有收获后收获脉搏解除', ctx.indexOf('【收获脉搏】') < 0, ctx.slice(0, 160));
  const g2 = setup(PULSE_WINDOW);
  record(g2, 'quest', '例行取样并登记造册', { importance: 1 });
  check('无主角名不做收获检查', buildPulseContext(g2).indexOf('【收获脉搏】') < 0);
}

// ⑦ 硬钩子脉搏：史上有硬钩子（foreshadow 重要性=3）且窗口内无推进 → 告警；有推进 → 解除
{
  const g = setup(PULSE_WINDOW);
  g.phase = 'life';
  execTool(g, 'ev_record', { kind: 'foreshadow', summary: '周青答应查清黑色种子的来历', importance: 3, hook: { action: '已亮相硬钩', trigger: '种子发芽' } });
  const id = g.eventLog!.events[0].id;
  g.messages.push({ role: 'assistant', content: '周青把种子放到窗边。' });
  for (let i = 0; i < 3; i++) record(g, 'quest', '例行琐事' + i, { importance: 1 });
  const ctx = buildHookContext(g, '周青');
  check('硬钩子未结案仍留在工作单', ctx.includes(id) && ctx.includes('种子发芽'), ctx);
  g.messages.push({ role: 'assistant', content: '周青又去查了一趟。' });
  check('钩子工作单显示已过轮数', buildHookContext(g, '周青').includes('已过 1 轮'));
  const reply = execTool(g, 'ev_close', { id, note: '药师验明是乌星草' });
  check('生命周期关闭后退出钩子工作单', reply.startsWith('已关闭：') && !buildHookContext(g, '').includes(id), reply);
}

// ⑧ 境界脉搏：境界状态 30 幕（60 条消息）未报告且窗口内无 world 重要性≥3 事件 → 告警；近期报告过或有境界要事 → 解除；无境界状态不检查
{
  const g = setup(80);
  g.cultivation = { realm: '炼气', realmTier: '一层', updatedAtTurn: 10 };
  record(g, 'quest', '例行琐事', { importance: 1 });
  let ctx = buildPulseContext(g);
  check('境界长期未报告触发境界脉搏', ctx.indexOf('【境界脉搏】') >= 0 && ctx.indexOf('35 轮没有报告') >= 0, ctx.slice(0, 200));
  g.cultivation = { realm: '炼气', realmTier: '一层', updatedAtTurn: 76 };
  ctx = buildPulseContext(g);
  check('近期报告过境界后境界脉搏解除', ctx.indexOf('【境界脉搏】') < 0, ctx.slice(0, 200));
}
{
  const g = setup(80);
  g.cultivation = { realm: '炼气', realmTier: '一层', updatedAtTurn: 10 };
  record(g, 'world', '灵气入体，瓶颈松动', { importance: 3 });
  const ctx = buildPulseContext(g);
  check('窗口内有境界要事后境界脉搏解除', ctx.indexOf('【境界脉搏】') < 0, ctx.slice(0, 200));
}
{
  const g = setup(80);
  record(g, 'quest', '例行琐事', { importance: 1 });
  const ctx = buildPulseContext(g);
  check('无境界状态不做境界检查', ctx.indexOf('【境界脉搏】') < 0);
}

// ⑨ 选项脉搏：只检查已出现的菜单结构
{
  const g = setup(PULSE_WINDOW);
  g.phase = 'life';
  record(g, 'quest', '例行琐事', { importance: 1 });
  g.messages.push({ role: 'assistant', content: '# 幕\n正文一段。\n'
    + '[选] 追问铜管下落 :: 当面质问周执事 :: risky\n'
    + '[选] 连夜查名簿 :: 翻旧档找林远山 :: steady\n'
    + '[选] 另作打算 :: 耗时视行动而定 :: steady :: input\n' });
  let ctx = buildPulseContext(g);
  check('合格选项卡不触发选项脉搏', ctx.indexOf('【选项脉搏】') < 0, ctx.slice(0, 300));
  g.messages.push({ role: 'assistant', content: '# 幕\n[选] 追问铜管下落 :: 再次逼问 :: warm\n[选] 追问铜管下落 :: 私下去问 :: warm\n' });
  ctx = buildPulseContext(g);
  check('缺开放项触发选项脉搏', ctx.includes('【选项脉搏】') && ctx.includes('缺「另作打算」'), ctx);
  check('同轮重复标题被点名', ctx.includes('同轮标题重复'), ctx);
}
{
  const g2 = setup(PULSE_WINDOW);
  g2.phase = 'life';
  record(g2, 'quest', '例行琐事', { importance: 1 });
  g2.messages.push({ role: 'assistant', content: '# 幕\n正文收尾，没有选项。\n' });
  check('无选项卡不触发选项脉搏', !buildPulseContext(g2).includes('【选项脉搏】'));
}

// ⑩ 纯函数性：连续构建结果一致
{
  const g = setup(PULSE_WINDOW);
  record(g, 'quest', '例行取样并登记造册', { importance: 1 });
  const a = buildPulseContext(g);
  const b = buildPulseContext(g);
  check('纯函数：重复构建结果一致', a === b);
}

console.log('pulse: ' + pass + ' passed, ' + failCount + ' failed');
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
