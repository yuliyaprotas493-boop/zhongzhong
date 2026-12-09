// TUJIAN-GC 图鉴清账测试（Node 直跑，零测试框架依赖）
// 覆盖：同名更新不增卡、相似名拦截与 confirm_similarity 放行、tj_delete 条目归档/重注册回架、
//       删状态/任务硬删、容量软上限提醒、expandEntityTerm 跳过归档条目。
// 运行：npx -y tsx --test tests/tujianGc.test.ts（或随 tests/*.test.ts 一起跑）
import { getTools, execTool } from '../src/wanshi/core/tools';
import { expandEntityTerm } from '../src/wanshi/core/eventLog';
import { TUJIAN_MAX_ENTRIES, ensureTujian, upsertStatus, upsertTask } from '../src/wanshi/core/tujian';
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

/** 建局并立好「物品·凡品」「人物·凡品」档位，返回可注册条目的局 */
function setup(): ReturnType<typeof newGameState> {
  const g = newGameState();
  execTool(g, 'tj_upsert_ladder', { category: '物品', name: '凡品', rank: 1, color: '#9aa' });
  execTool(g, 'tj_upsert_ladder', { category: '人物', name: '凡品', rank: 1, color: '#9aa' });
  return g;
}
function entryCount(g: ReturnType<typeof newGameState>): number {
  return Object.keys(ensureTujian(g).entries).length;
}

console.log('== 1. 工具注册 ==');
{
  const names = getTools().map(t => t.function.name);
  // v1.3.14 中等档：tj_delete 与 tj_generate_image 改按需，不再常驻；tool_search 可取回
  check('1a tj_delete 不再常驻', !names.includes('tj_delete'));
  check('1b tj_generate_image 不再常驻', !names.includes('tj_generate_image'));
  const loaded = new Set<string>();
  for (const tool of ['tj_delete', 'tj_generate_image']) {
    const found = JSON.parse(execTool(newGameState(), 'tool_search', { query: tool }, loaded));
    check('1c tool_search 取回 ' + tool, found.some((t: { function: { name: string } }) => t.function.name === tool));
  }
}

console.log('== 2. 同名更新不增卡 ==');
{
  const g = setup();
  execTool(g, 'tj_upsert_entry', { name: '聚气丹', kind: '丹药', grade: '凡品', desc: '炼气辅助丹药' });
  execTool(g, 'tj_upsert_entry', { name: '聚气丹', kind: '丹药', grade: '凡品', desc: '炼气辅助丹药，改：加了薄荷味' });
  check('2a 同名重发仍是一张卡', entryCount(g) === 1, entryCount(g));
  check('2b 内容为最新版', ensureTujian(g).entries['聚气丹'].desc.includes('薄荷味'));
}

console.log('== 3. 相似名拦截与确认放行 ==');
{
  const g = setup();
  execTool(g, 'tj_upsert_entry', { name: '赵继安', kind: '人物', grade: '凡品', desc: '药材铺掌柜' });
  const blocked = execTool(g, 'tj_upsert_entry', { name: '赵继', kind: '人物', grade: '凡品', desc: '疑似重复' });
  check('3a 相似名被拦截且未保存', blocked.includes('疑似已有相近条目') && blocked.includes('未保存') && entryCount(g) === 1, blocked);
  const ok = execTool(g, 'tj_upsert_entry', { name: '赵继', kind: '人物', grade: '凡品', desc: '确属新对象', confirm_similarity: true });
  check('3b 带确认后放行', ok.startsWith('已注册') && entryCount(g) === 2, ok);
  const aliasOk = execTool(g, 'tj_upsert_entry', { name: '青云剑诀', kind: '功法', grade: '凡品', desc: '剑诀', aliases: ['赵继安2'] });
  check('3c 别名近名命中同样拦截', aliasOk.includes('疑似已有相近条目'), aliasOk);
}

console.log('== 4. tj_delete 条目：归档与回架 ==');
{
  const g = setup();
  execTool(g, 'tj_upsert_entry', { name: '赤铜剑', kind: '剑', grade: '凡品', desc: '第一件法器', aliases: ['赤铜'], tags: ['法器'], quote: '削铁如泥' });
  const r1 = execTool(g, 'tj_delete', { name: '赤铜剑', type: '条目' });
  const reg = ensureTujian(g);
  check('4a 下架回执且数据保留', r1.includes('已下架归档') && entryCount(g) === 1 && reg.entries['赤铜剑'].archived === true, r1);
  const r2 = execTool(g, 'tj_delete', { name: '赤铜剑', type: '条目' });
  check('4b 重复下架幂等无害', r2.includes('已下架归档') && reg.entries['赤铜剑'].archived === true, r2);
  const r3 = execTool(g, 'tj_upsert_entry', { name: '赤铜剑', kind: '剑', grade: '凡品', desc: '重新得回' });
  const back = reg.entries['赤铜剑'];
  check('4c 同名重注册即回架', r3.includes('重新上架') && back.archived === false && entryCount(g) === 1, r3);
  // P0-FIX-03：回架/更新保留未重报的原资料（别名、标签、铭文）
  check('4c-2 回架保留原资料（P0-FIX-03）', Array.isArray(back.aliases) && back.aliases[0] === '赤铜' && Array.isArray(back.tags) && back.tags[0] === '法器' && back.quote === '削铁如泥', JSON.stringify(back).slice(0, 200));
  const r4 = execTool(g, 'tj_delete', { name: '不存在的东西', type: '条目' });
  check('4d 下架不存在的条目报错', r4.includes('未执行'), r4);
}

console.log('== 5. tj_delete 状态与任务：硬删 ==');
{
  const g = setup();
  upsertStatus(ensureTujian(g), { name: '灵力', value: '62' });
  upsertTask(ensureTujian(g), { name: '护送药材', state: '进行' });
  const r1 = execTool(g, 'tj_delete', { name: '灵力', type: '状态' });
  check('5a 删状态硬删', r1.includes('已删除状态') && !ensureTujian(g).status?.['灵力'], r1);
  const r2 = execTool(g, 'tj_delete', { name: '护送药材', type: '任务' });
  check('5b 删任务硬删', r2.includes('已删除任务') && !ensureTujian(g).tasks?.['护送药材'], r2);
  const r3 = execTool(g, 'tj_delete', { name: '灵力', type: '状态' });
  check('5c 重复删报无此项', r3.includes('未执行'), r3);
  const r4 = execTool(g, 'tj_delete', { name: 'x', type: '法宝' });
  check('5d 非法 type 打回', r4.includes('条目/状态/任务'), r4);
}

console.log('== 6. 容量软上限提醒 ==');
{
  const g = setup();
  execTool(g, 'tj_upsert_ladder', { category: '其他', name: '凡品', rank: 1, color: '#9aa' });
  for (let i = 0; i < TUJIAN_MAX_ENTRIES - 2; i++) {
    execTool(g, 'tj_upsert_entry', { name: '占' + i + '号器物', kind: '材料', grade: '凡品', desc: '占位' });
  }
  const before = execTool(g, 'tj_upsert_entry', { name: '第 299 张', kind: '材料', grade: '凡品', desc: '未到上限' });
  check('6a 未到上限不提醒', !before.includes('上限'), before.slice(0, 80));
  const at = execTool(g, 'tj_upsert_entry', { name: '第 300 张', kind: '材料', grade: '凡品', desc: '到上限' });
  check('6b 达上限回执带提醒', at.includes('上限') && at.includes('tj_delete'), at.slice(0, 120));
  const update = execTool(g, 'tj_upsert_entry', { name: '第 300 张', kind: '材料', grade: '凡品', desc: '同名更新不重复提醒' });
  check('6c 同名更新不再提醒', !update.includes('上限'), update.slice(0, 80));
}

console.log('== 7. expandEntityTerm 跳过归档条目 ==');
{
  const g = setup();
  execTool(g, 'tj_upsert_entry', { name: '王铁匠', kind: '人物', grade: '凡品', desc: '铁匠', aliases: ['王师傅'] });
  execTool(g, 'tj_upsert_entry', { name: '王掌柜', kind: '人物', grade: '凡品', desc: '掌柜' });
  const before = expandEntityTerm(ensureTujian(g), '王铁匠');
  check('7a 在册条目别名正常展开', before.indexOf('王师傅') >= 0, before);
  execTool(g, 'tj_delete', { name: '王铁匠', type: '条目' });
  const after = expandEntityTerm(ensureTujian(g), '王铁匠');
  check('7b 归档条目不再展开别名', after.length === 1 && after[0] === '王铁匠', after);
  const byAlias = expandEntityTerm(ensureTujian(g), '王师傅');
  check('7c 归档条目不再被别名反查', byAlias.indexOf('王铁匠') < 0, byAlias);
}

console.log('\n共 ' + (pass + failCount) + ' 项，通过 ' + pass + '，失败 ' + failCount);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
