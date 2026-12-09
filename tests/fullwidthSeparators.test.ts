// 全角分隔符解析测试（2026-12-01 职场局存档复现）
// 覆盖：模型用全角｜写列表/选项时解析器不得丢项——
//       [背包] 五样并成一样、[单选] 三项只剩一项（乙丙直接丢了）。
// 另覆盖：半角分隔符回归、逐项带 tone 的选项（标题 :: 选项 :: tone｜选项 :: tone）。
// 运行：npx -y tsx --test tests/fullwidthSeparators.test.ts（或随 tests/*.test.ts 一起跑）
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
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

function parseLine(line: string) {
  const g = newGameState();
  g.genre = 'workplace';
  const ctx = newCtx(g);
  const p = new BlockParser(ctx);
  p.push(line + '\n', true);
  return { g, ctx };
}

console.log('== 1. [背包] 全角｜分隔 ==');
{
  const { g } = parseLine('[背包] 行囊:: 工牌:1:本人照片，权限待验｜公司旧笔记本:1:风扇响，D 盘有半年底稿｜手机:1:交接群 99+ 未读｜体检单:1:上月刚出｜加班餐收据:5:留着当证据');
  check('1a 五样全解析', g.dash.items.length === 5, g.dash.items.map(i => i.name));
  check('1b 名字顺序对', g.dash.items.map(i => i.name).join('/') === '工牌/公司旧笔记本/手机/体检单/加班餐收据');
  check('1c 数量对', g.dash.items[4].qty === 5);
  check('1d 说明不串项', g.dash.items[0].desc === '本人照片，权限待验' && g.dash.items[2].desc === '交接群 99+ 未读');
}
{
  const { g } = parseLine('[背包] 行囊:: 灵剑:1:长剑,丹药:2:回气');
  check('1e 半角逗号仍解析', g.dash.items.length === 2 && g.dash.items[1].name === '丹药');
}

console.log('== 2. [单选] 全角｜+ 逐项 tone ==');
{
  const { ctx } = parseLine('[单选] 签署权限 :: 甲 只能要求留痕：签栏里没你的名字，只能催人补签、递话、盯修订记录 :: steady｜乙 可提交证据待审：小组长，能把证据链递到复核人桌上，推动别人签，自己签不了终字 :: steady｜丙 有权签验收确认：验收单上有你一栏，能签验收，但签不了上线放行 :: steady');
  const opts = (ctx.blocks[0] as unknown as { payload: { options: string[] } }).payload.options;
  check('2a 三项全解析', opts.length === 3, opts);
  check('2b 乙丙没丢', opts[1].startsWith('乙') && opts[2].startsWith('丙'));
  check('2c 末尾 tone 去掉', opts.every(o => !/::\s*(bold|steady|warm|risky)\s*$/.test(o)));
}
{
  const { ctx } = parseLine('[单选] 岗位 :: 组长|组员|实习');
  const opts = (ctx.blocks[0] as unknown as { payload: { options: string[] } }).payload.options;
  check('2d 半角 | 仍解析', opts.join('/') === '组长/组员/实习');
}

console.log('== 3. 其余表单块全角分隔 ==');
{
  const { ctx } = parseLine('[多选] 随身带 :: 剑｜符｜丹 :: bold｜水 :: steady');
  const opts = (ctx.blocks[0] as unknown as { payload: { options: string[] } }).payload.options;
  check('3a [多选] 全角｜+ tone', opts.join('/') === '剑/符/丹/水', opts);
}
{
  const { ctx } = parseLine('[下拉] 出身 :: 农户｜商贾｜书香');
  const opts = (ctx.blocks[0] as unknown as { payload: { options: string[] } }).payload.options;
  check('3b [下拉] 全角｜', opts.join('/') === '农户/商贾/书香');
}
{
  const { ctx } = parseLine('[关系] 艾芸:同事:60:催进度｜周牧:组长:40:失联');
  const people = (ctx.blocks[0] as unknown as { payload: { name: string }[] }).payload;
  check('3c [关系] 全角｜', Array.isArray(people) && people.length === 2 && people[1].name === '周牧', people);
}
{
  const { ctx } = parseLine('[任务] 交接:进行:七十小时内｜验药:待办:等结果');
  const quests = (ctx.blocks[0] as unknown as { payload: { name: string }[] }).payload;
  check('3d [任务] 全角｜', Array.isArray(quests) && quests.length === 2 && quests[1].name === '验药', quests);
}
{
  const { ctx } = parseLine('[抉择] 今晚怎么办 :: 先找周牧:打电话｜去他家｜等明天;先签自己的:签｜不签');
  const steps = (ctx.blocks[0] as unknown as { payload: { steps: { q: string; opts: string[] }[] } }).payload.steps;
  check('3e [抉择] 全角｜选项', steps.length === 2 && steps[0].opts.length === 3 && steps[1].opts.length === 2, steps);
}
{
  const { ctx } = parseLine('[滑块] 押注 :: 0｜100｜1｜50');
  const pl = (ctx.blocks[0] as unknown as { payload: { min: number; max: number; step: number; val: number } }).payload;
  check('3f [滑块] 全角｜数字', pl.min === 0 && pl.max === 100 && pl.step === 1 && pl.val === 50, pl);
}

console.log(`\n== 结果：${pass} 通过，${failCount} 失败 ==`);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
