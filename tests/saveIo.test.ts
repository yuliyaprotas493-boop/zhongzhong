// B02 存档校验与导入安全测试（Node 直跑，零测试框架依赖，不新增项目依赖）
// 运行：npx esbuild tests/saveIo.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { parseImportText, importToNewSlot } from '../src/wanshi/core/saveIo';
import { loadSaves, getSaves } from '../src/wanshi/core/storage';
import { settleTurn } from '../src/wanshi/core/settlement';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import type { GameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
let failWrites = false;
/* P2-6：记存档键的写盘次数，导入成功应只写一次。 */
let savesWrites = 0;
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => {
    if (failWrites) throw new Error('QuotaExceeded');
    if (k === 'wanshi.saves.v1') savesWrites++;
    mem.set(String(k), String(v));
  },
  removeItem: (k: string) => { mem.delete(String(k)); },
};

let pass = 0;
let failCount = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); }
}

/* —— 夹具 —— */
function validState(): Record<string, unknown> {
  return {
    phase: 'life', step: 6,
    character: { '姓名': '测试道人' },
    stats: { health: 60, wealth: 30, mood: 60, wisdom: 30, bond: 30 },
    messages: [
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '[正文]山门开启' },
    ],
    decisions: [{ type: 'state', text: '结算', at: 1 }],
    dash: { items: [{ name: '清心符', qty: 2, desc: '安神' }], people: [{ name: '张师兄', role: '同门', val: 5, note: '稳' }] },
    chronicle: { '功法账': '无' },
    chronicleTurns: 2,
    ended: false,
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}
function envelope(state: unknown, version: unknown = 1, format: unknown = 'wanshi-xiuzhen-save'): Record<string, unknown> {
  return { format, version, exportedAt: '2026-01-02T00:00:00.000Z', state };
}

loadSaves(); // 建立基线：默认一个槽

async function main() {

console.log('== 1. 合法新版存档（envelope） ==');
{
  const r = parseImportText(JSON.stringify(envelope(validState())));
  check('1a 校验通过且识别为 envelope', r.ok && r.mode === 'envelope' && !!r.state, r.error);
  check('1b summary 提取名号与幕数', r.summary?.charName === '测试道人' && r.summary?.msgCount === 2, r.summary);
  check('1c 无警告', r.warnings.length === 0, r.warnings);
}

console.log('== 2. 合法旧版裸 GameState（bare） ==');
{
  const r = parseImportText(JSON.stringify(validState()));
  check('2a 校验通过且识别为 bare', r.ok && r.mode === 'bare' && !!r.state, r.error);
  const a = await importToNewSlot(r, '旧档裸档');
  check('2b bare 可导入新槽', a.ok && !!a.slot, a.error);
}

console.log('== 3. 缺失必需字段（硬拒绝） ==');
for (const key of ['stats', 'messages', 'phase', 'ended'] as const) {
  const s = validState();
  delete s[key];
  const r = parseImportText(JSON.stringify(envelope(s)));
  check(`3 缺 ${key} 被拒绝且提示明确`, !r.ok && !!r.error && r.error.includes(key), r.error);
}

console.log('== 4. 错误的数据类型（软修复） ==');
{
  const s = validState();
  s.messages = [{ role: 'system', content: 'x' }, 'junk', { role: 'user', content: 'ok' }];
  s.dash = 'bad';
  s.decisions = [{ type: 'state', text: 'ok', at: 1 }, { nope: 1 }];
  const r = parseImportText(JSON.stringify(envelope(s)));
  const st = r.state as Record<string, unknown> | null;
  check('4a 整体仍通过（不硬拒）', r.ok && !!st, r.error);
  check('4b 非法消息元素被丢弃', st?.messages?.length === 1 && r.warnings.some(w => w.includes('对话历史中 2 条')), r.warnings);
  check('4c dash 类型异常重置并由迁移补齐', r.warnings.some(w => w.includes('dash')) && Array.isArray((st?.dash as Record<string, unknown>)?.items), r.warnings);
  check('4d 非法决策元素被丢弃', r.warnings.some(w => w.includes('决策记录中 1 条')), r.warnings);
}

console.log('== 5. 非法 stats 数值 ==');
{
  const s = validState();
  s.stats = { health: '高', wealth: 150, mood: 60, wisdom: null, bond: 30 };
  const r = parseImportText(JSON.stringify(envelope(s)));
  const st = r.state as { stats: Record<string, number> } | null;
  check('5a 非法五维修复后整体通过', r.ok && !!st, r.error);
  check('5b health 字符串修复为 60 并告警', st?.stats.health === 60 && r.warnings.some(w => w.includes('health') && w.includes('补齐')), r.warnings);
  check('5c wisdom null 修复为 30 并告警', st?.stats.wisdom === 30 && r.warnings.some(w => w.includes('wisdom')), r.warnings);
  check('5d wealth=150 超范围保留并告警', st?.stats.wealth === 150 && r.warnings.some(w => w.includes('wealth') && w.includes('0-100')), r.warnings);
}

console.log('== 6. 错误版本 ==');
{
  const tooNew = parseImportText(JSON.stringify(envelope(validState(), 2)));
  check('6a 版本过新被明确拒绝', !tooNew.ok && (tooNew.error || '').includes('更新版本'), tooNew.error);
  const badType = parseImportText(JSON.stringify(envelope(validState(), '1')));
  check('6b 版本非数字被拒绝', !badType.ok && (badType.error || '').includes('版本'), badType.error);
  const zero = parseImportText(JSON.stringify(envelope(validState(), 0)));
  check('6c 版本 <1 被拒绝', !zero.ok && (zero.error || '').includes('版本'), zero.error);
  const wrongFormat = parseImportText(JSON.stringify(envelope(validState(), 1, 'other-save')));
  check('6d format 标识不符被拒绝', !wrongFormat.ok && (wrongFormat.error || '').includes('format'), wrongFormat.error);
  const noState = parseImportText(JSON.stringify({ format: 'wanshi-xiuzhen-save', version: 1 }));
  check('6e 信封缺 state 被拒绝', !noState.ok && (noState.error || '').includes('state'), noState.error);
}

console.log('== 7. JSON 解析失败 ==');
{
  const broken = parseImportText('not-json{{{');
  check('7a 非法 JSON 明确报错', !broken.ok && (broken.error || '').includes('JSON 格式错误'), broken.error);
  check('7b 空内容被拒绝', !parseImportText('   ').ok);
  check('7c 超大文件被拒绝', !parseImportText('x'.repeat(20 * 1024 * 1024 + 1)).ok);
  check('7d 顶层数组被拒绝', !parseImportText('[1,2,3]').ok && (parseImportText('[1,2,3]').error || '').includes('顶层'));
}

console.log('== 8. 导入失败时当前存档不变（配额写入失败 → 回滚） ==');
{
  const snap = JSON.stringify({ slots: getSaves().slots, activeId: getSaves().activeId });
  const r = parseImportText(JSON.stringify(envelope(validState())));
  failWrites = true;
  const a = await importToNewSlot(r, '配额档');
  check('8a 写入失败被拒绝且提示回滚', !a.ok && (a.error || '').includes('回滚'), a.error);
  failWrites = false;
  const after = JSON.stringify({ slots: getSaves().slots, activeId: getSaves().activeId });
  check('8b 槽位与 activeId 完全恢复', after === snap);
  check('8c 未通过校验的结果不会写入', !(await importToNewSlot({ ok: false, mode: null, warnings: [], state: null, summary: null }, 'x')).ok);
}

console.log('== 9. 导入成功后新建槽位（当前槽保留） ==');
{
  const countBefore = getSaves().slots.length;
  const firstBefore = JSON.stringify(getSaves().slots[0]);
  const r = parseImportText(JSON.stringify(envelope(validState())));
  const a = await importToNewSlot(r, 'B02测试档.json');
  check('9a 新槽创建成功', a.ok && !!a.slot, a.error);
  check('9b 槽位数 +1 且 activeId 已切至新槽', getSaves().slots.length === countBefore + 1 && getSaves().activeId === a.slot?.id);
  check('9c 槽名清洗自文件名且不含扩展名', a.slot?.name === 'B02测试档', a.slot?.name);
  check('9d 新槽 state 即校验后的导入 state', a.slot?.state === r.state);
  check('9e savedAt 取自存档自身 updatedAt', a.slot?.savedAt === '2026-01-01T00:00:00.000Z', a.slot?.savedAt);
  check('9f 原槽位数据未被改动', JSON.stringify(getSaves().slots[0]) === firstBefore);
}

console.log('== 10. 旧字段缺失时的兼容处理 ==');
{
  const minimal = {
    phase: 'character', ended: false,
    stats: { health: 60, wealth: 30, mood: 60, wisdom: 30, bond: 30 },
    messages: [{ role: 'user', content: '开局' }],
  };
  const r = parseImportText(JSON.stringify(minimal));
  const st = r.state as Record<string, unknown> | null;
  check('10a 最简旧档通过校验', r.ok && !!st, r.error);
  check('10b 缺失容器由迁移补齐', Array.isArray(st?.decisions) && Array.isArray((st?.dash as Record<string, unknown>)?.items) && st?.chronicleTurns === 0, r.warnings);
  check('10c tujian 由迁移补齐为对象', !!(st?.tujian as Record<string, unknown>)?.ladders);
  check('10d A02 字段缺省不伪造', st?.cultivation === undefined && st?.ledger?.entries?.length === 0, { cul: st?.cultivation, ledger: st?.ledger });
  check('10e 缺 step 补 0 并告警', (st?.step === 0) && r.warnings.some(w => w.includes('step')), r.warnings);
  // P0-1 回归：旧档缺 chronicle 必须迁移成空对象而不是 null 哨兵，
  // 否则首个 [卷宗]/[报] 行会直接抛 TypeError，整档永久卡死。
  check('10f 缺 chronicle 迁移为空对象而非 null', !!st?.chronicle && typeof st.chronicle === 'object' && !Array.isArray(st.chronicle), st?.chronicle);
  {
    const gs = st as unknown as GameState;
    let parseErr = '';
    try { new BlockParser(newCtx(gs)).push('[卷宗] 大事记 :: 旧档卷宗可写\n', true); }
    catch (e) { parseErr = String(e); }
    check('10g 缺 chronicle 的旧档解析 [卷宗] 不抛且写入空对象', !parseErr && gs.chronicle['大事记'] === '旧档卷宗可写', parseErr || gs.chronicle);
    let settleErr = '';
    let settled = false;
    try { settled = settleTurn(gs, '[报]\n决定|前往山门', { turn: 1 }).candidate.chronicle['大事记']?.includes('决定') === true; }
    catch (e) { settleErr = String(e); }
    check('10h 缺 chronicle 的旧档结算 [报] 不抛且写入大事记', !settleErr && settled, settleErr);
  }
}

console.log('== 11. P2-6：导入成功只写盘一次（空槽不先落盘） ==');
{
  const r = parseImportText(JSON.stringify(envelope(validState())));
  const before = savesWrites;
  const a = await importToNewSlot(r, 'P2-6写盘计数');
  check('11a 导入成功', a.ok && !!a.slot, a.error);
  check('11b 存档键只写一次（原为 3 次：空槽 + 填好 + 回滚）', savesWrites - before === 1, { before, after: savesWrites });
  check('11c 写盘内容就是带状态的新槽、不是 state:null 空槽', (JSON.parse(mem.get('wanshi.saves.v1') || '{}').slots as { state: unknown }[]).some(s => s.state !== null));
}

console.log('== 附：v59 全量档 settings/worlds 识别 ==');
{
  const e = envelope(validState());
  e.settings = { url: 'https://api.example.com/v1', key: 'sk-test', model: 'test-model' };
  e.worlds = [{ name: '自定义设定', content: '正文' }, { bad: 1 }];
  const r = parseImportText(JSON.stringify(e));
  check('A1 settings 被识别', r.ok && r.settings?.url === 'https://api.example.com/v1', r.settings);
  check('A2 worlds 过滤后识别', r.worlds?.length === 1 && r.worlds[0].name === '自定义设定', r.worlds);
}

}
main().then(() => {
  console.log(`
结果：通过 ${pass}，失败 ${failCount}`);
  if (failCount > 0) throw new Error(failCount + ' 项断言失败');
});
