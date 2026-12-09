// 图鉴程序侧注册测试（2026-11-30 治本修图鉴不注册）
// 覆盖：新档预置六类凡品梯子、主角定案自动注册、亲友顺手登记、
//       每轮提取（[关系]/[背包]/[卷宗] 三册）、幂等不覆盖、非仙侠题材放行 tj_*。
// 运行：npx -y tsx --test tests/tujianExtract.test.ts（或随 tests/*.test.ts 一起跑）
import { directToolScopes, execTool, getTools } from '../src/wanshi/core/tools';
import { ensureTujian, peekTujian } from '../src/wanshi/core/tujian';
import { registerFamilyFromRelations, registerProtagonist } from '../src/wanshi/core/characterRegistration';
import { extractTurnRegistrations } from '../src/wanshi/core/tujianExtract';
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

console.log('== 1. 新档预置梯子 ==');
{
  const g = newGameState();
  const reg = ensureTujian(g);
  for (const cat of ['人物', '物品', '货币', '宗门', '地点', '其他']) {
    const ladder = reg.ladders[cat] || [];
    check('1a ' + cat + '有凡品档', ladder.some(x => x.name === '凡品'));
    check('1b ' + cat + '凡品有四层细分', (ladder.find(x => x.name === '凡品')?.tiers || []).join('/') === '下品/中品/上品/极品');
  }
  check('1c 凡品·上品能通过品级校验', !!reg.ladders['物品']?.find(x => x.name === '凡品'));
}
{
  // 旧档补档：已有自定义梯子的类别不动，只补缺的凡品档
  const g = newGameState();
  const reg = ensureTujian(g);
  reg.ladders['人物'] = [{ name: '仙真', rank: 9, color: '#fff' }];
  ensureTujian(g);
  check('1d 旧档自定义梯子保留', reg.ladders['人物'].some(x => x.name === '仙真'));
  check('1e 旧档缺的凡品档补上', reg.ladders['人物'].some(x => x.name === '凡品'));
  check('1f 其余五类也补上', ['物品', '货币', '宗门', '地点', '其他'].every(c => reg.ladders[c]?.some(x => x.name === '凡品')));
}

console.log('== 2. 主角自动注册 ==');
{
  const g = newGameState();
  g.character = { 姓名: '戚柏', 性别: '男', 年龄: '二十岁', 出身: '落魄小贩后人', 灵根: '天灵根（土）', 天赋: ['算账'], 容貌: '挑担走街，手上有老茧', 补充设定: '母亲在世，家道中落' };
  check('2a 定案前主角未注册', !peekTujian(g).entries['戚柏']);
  check('2b 注册主角返回 true', registerProtagonist(g) === true);
  const e = peekTujian(g).entries['戚柏'];
  check('2c 主角已注册为人物·凡品', !!e && e.kind === '人物' && e.grade === '凡品');
  check('2d 介绍含长相与出身', !!e && e.desc.includes('挑担走街') && e.desc.includes('落魄小贩后人'));
  check('2e 属性表含九项', Array.isArray(e.stats) && e.stats.length === 9);
  check('2f 内核驱动含出身', Array.isArray(e.core?.known?.drive) && (e.core?.known?.drive as string[]).some(x => x.includes('落魄小贩后人')));
  check('2g 第二次注册返回 false', registerProtagonist(g) === false);
  e.desc = '旧介绍';
  check('2h 重复注册不覆盖旧介绍', registerProtagonist(g) === false && peekTujian(g).entries['戚柏'].desc === '旧介绍');
}
{
  const g = newGameState();
  check('2i 没名字不注册', registerProtagonist(g) === false);
}
{
  // 只有名字 + 岗位（不进介绍与属性表的字段）不注册：创角没填完就落册，
  // 只会留下一句“主角：名字”+ 九项“未记录”（2026-12-01 职场局）
  const g = newGameState();
  g.character = { 姓名: '张飞', 岗位: '五虎上将' };
  check('2j 只有名字岗位不注册', registerProtagonist(g) === false);
  check('2k 主角未落册', !peekTujian(g).entries['张飞']);
  g.character = { 姓名: '张飞', 岗位: '五虎上将', 出身: '换岗来的老员工' };
  check('2l 有出身就注册', registerProtagonist(g) === true);
}
{
  // 占位值不算细节：出身只写了“坊市人家（待玩家确认）”不注册（2026-12-04 坊市局）
  const g = newGameState();
  g.character = { 姓名: '张飞', 出身: '坊市人家（待玩家确认）' };
  check('2m 出身只有待玩家确认不注册', registerProtagonist(g) === false);
  check('2n 主角未落册', !peekTujian(g).entries['张飞']);
}
{
  // 姓名本身就是占位值也不注册
  const g = newGameState();
  g.character = { 姓名: '待定', 出身: '坊市人家', 灵根: '金灵根' };
  check('2o 姓名待定不注册', registerProtagonist(g) === false);
}
{
  // 有真细节时注册，但介绍里不带占位出身
  const g = newGameState();
  g.character = { 姓名: '张飞', 出身: '坊市人家（待玩家确认）', 灵根: '金灵根', 天赋: ['算账'] };
  check('2p 有真细节就注册', registerProtagonist(g) === true);
  const e = peekTujian(g).entries['张飞'];
  check('2q 介绍不含待玩家确认', !!e && !e.desc.includes('待玩家确认'));
  check('2r 介绍含真灵根', !!e && e.desc.includes('金灵根'));
}

console.log('== 3. 亲友顺手登记 ==');
{
  const g = newGameState();
  g.character = { 姓名: '戚柏' };
  g.dash.people = [
    { name: '戚母', role: '母亲', val: 80, note: '病重在床' },
    { name: '戚柏', role: '主角', val: 0, note: '' },
    { name: '赵德山', role: '山门管事', val: 40, note: '为人精明' },
  ];
  const added = registerFamilyFromRelations(g);
  check('3a 登记戚母与赵德山', added.join('/') === '戚母/赵德山', added);
  check('3b 戚母介绍含身份', peekTujian(g).entries['戚母']?.desc.includes('母亲') === true);
  check('3c 主角本人不重复登记', Object.keys(peekTujian(g).entries).filter(n => n === '戚柏').length === 0);
  check('3d 第二次登记返回空', registerFamilyFromRelations(g).length === 0);
}

console.log('== 4. 每轮提取：[关系]/[背包]/[卷宗] ==');
{
  const g = newGameState();
  g.character = { 姓名: '戚柏', 出身: '落魄小贩后人', 灵根: '天灵根（土）', 天赋: ['算账'], 容貌: '挑担走街' };
  g.dash.people = [{ name: '赵德山', role: '山门管事', val: 40, note: '为人精明' }];
  g.dash.items = [
    { name: '青冥剑', qty: 1, desc: '三尺青锋', grade: '凡品·上品', source: '山门所赠' },
    { name: '破布', qty: 1, desc: '', grade: '玄品', source: '' },
  ];
  g.chronicle['人物志'] = '赵德山：山门管事，为人精明\n范峻：坊市摊主，精于算计\n今天天气不错\n主角：我';
  g.chronicle['物权账'] = '青冥剑：三尺青锋，在戚柏手里\n灵石袋：二十枚下品灵石';
  g.chronicle['功法账'] = '吐纳诀：入门功法，山门所授';
  const added = extractTurnRegistrations(g);
  check('4a 主角已补注册', !!peekTujian(g).entries['戚柏']);
  check('4b [关系] 赵德山已注册', added.includes('赵德山') && peekTujian(g).entries['赵德山']?.kind === '人物');
  check('4c [背包] 青冥剑品级保留凡品·上品', peekTujian(g).entries['青冥剑']?.grade === '凡品·上品');
  check('4d [背包] 坏品级落回凡品', peekTujian(g).entries['破布']?.grade === '凡品');
  check('4e [卷宗] 范峻已注册', peekTujian(g).entries['范峻']?.kind === '人物');
  check('4f [卷宗] 灵石袋已注册为物品', peekTujian(g).entries['灵石袋']?.kind === '物品');
  check('4g [卷宗] 吐纳诀已注册为功法', peekTujian(g).entries['吐纳诀']?.kind === '功法');
  check('4h 无分隔的行与泛称不注册', !peekTujian(g).entries['今天天气不错'] && !peekTujian(g).entries['主角']);
  check('4i 第二次提取不再新增', extractTurnRegistrations(g).length === 0);
}
{
  // 已在册的不覆盖
  const g = newGameState();
  g.chronicle['人物志'] = '赵德山：新介绍';
  ensureTujian(g).entries['赵德山'] = { name: '赵德山', kind: '人物', grade: '凡品', desc: '旧介绍' };
  extractTurnRegistrations(g);
  check('4j 已在册的介绍不被卷宗覆盖', peekTujian(g).entries['赵德山'].desc === '旧介绍');
}
{
  // 旧档补主角：character 有姓名、注册表是空的，提取一轮就补上
  const g = newGameState();
  g.character = { 姓名: '戚柏', 出身: '落魄小贩后人' };
  g.phase = 'life';
  const added = extractTurnRegistrations(g);
  check('4k 旧档提取补注册主角', added.includes('戚柏') && !!peekTujian(g).entries['戚柏']);
}
{
  // 提取永不抛错
  const added = extractTurnRegistrations({} as never);
  check('4l 脏数据也不抛错', Array.isArray(added));
}
{
  // [背包] 没标品级/来源的不自动进图鉴（2026-12-01 职场局）
  const g = newGameState();
  g.dash.items = [
    { name: '工牌', qty: 1, desc: '本人照片，权限待验' },
    { name: '青冥剑', qty: 1, desc: '三尺青锋', grade: '凡品·上品', source: '山门所赠' },
  ];
  const added = extractTurnRegistrations(g);
  check('4m 没标品级的行囊物不进图鉴', !peekTujian(g).entries['工牌'] && !added.includes('工牌'));
  check('4n 标了品级来源的仍进图鉴', added.includes('青冥剑') && peekTujian(g).entries['青冥剑']?.grade === '凡品·上品');
}

console.log('== 5. 非仙侠题材放行 tj_* ==');
{
  // v1.3.65：direct 工具须搜后加载；清单（directToolScopes）与搜后取回两处都放行。
  const listed = directToolScopes('wuxia').map(s => s.name);
  // v1.3.14 中等档：entry/status/task 仍常驻；ladder/delete 改按需，tool_search 可取回
  for (const tool of ['tj_upsert_entry', 'tj_upsert_state']) {
    check('5a 武侠题材有 ' + tool, listed.includes(tool));
  }
  const loaded = new Set<string>();
  for (const tool of ['tj_upsert_ladder', 'tj_delete', 'tj_upsert_entry', 'tj_upsert_state']) {
    const found = JSON.parse(execTool(newGameState(), 'tool_search', { query: tool }, loaded));
    check('5a 武侠题材可取回 ' + tool, found.some((t: { function: { name: string } }) => t.function.name === tool));
  }
  const reloaded = getTools(loaded, 'wuxia').map(t => t.function.name);
  check('5a 取回后武侠题材有 tj_upsert_ladder', reloaded.includes('tj_upsert_ladder'));
  check('5a 取回后武侠题材有 tj_delete', reloaded.includes('tj_delete'));
  check('5a 取回后武侠题材有 tj_upsert_entry', reloaded.includes('tj_upsert_entry'));
  check('5a 取回后武侠题材有 tj_upsert_state', reloaded.includes('tj_upsert_state'));
  check('5b 仙侠题材仍有 tj_upsert_entry', directToolScopes('xianxia').map(s => s.name).includes('tj_upsert_entry'));
}

console.log('== 6. 注册守卫：占位名/占位介绍打回 ==');
{
  const g = newGameState();
  const r1 = execTool(g, 'tj_upsert_entry', { name: '待定', kind: '人物', grade: '凡品', desc: '主角：待定' });
  check('6a 姓名待定打回', r1.includes('待定') && !peekTujian(g).entries['待定']);
  const r2 = execTool(g, 'tj_upsert_entry', { name: '青冥剑', kind: '法宝', grade: '凡品', desc: '待玩家确认' });
  check('6b 介绍含待玩家确认打回', r2.includes('待玩家确认') && !peekTujian(g).entries['青冥剑']);
  const r3 = execTool(g, 'tj_upsert_entry', { name: '青冥剑', kind: '法宝', grade: '凡品', desc: '类型：剑；效果：破甲，穿透加 30，持续 3 招；使用条件：须持剑者有内力；背景：坊市拍得，前主是退隐剑客' });
  check('6c 六样齐全的物品正常注册', r3.includes('已注册') && !!peekTujian(g).entries['青冥剑']);
  check('6d 注册介绍保留六样', (peekTujian(g).entries['青冥剑']?.desc || '').includes('效果：破甲'));
}

console.log('\n共 ' + (pass + failCount) + ' 项，通过 ' + pass + '，失败 ' + failCount);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
