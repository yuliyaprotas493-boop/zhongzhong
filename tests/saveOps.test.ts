// B05 多槽安全操作测试（Node 直跑，零测试框架依赖；失败恢复用 failWrites 模拟存储写入失败）
// 运行：npx esbuild tests/saveOps.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { createSlotSafe, removeSlotSafe, renameSlotSafe, switchSlotSafe } from '../src/wanshi/core/saveIo';
import { activeSlot, getSaves, loadSaves } from '../src/wanshi/core/storage';
import { newGameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
let failWrites = false;
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => {
    if (failWrites) throw new Error('QuotaExceeded');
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
function stored(): { slots: Array<{ id: string; name: string }>; activeId: string | null } {
  return JSON.parse(localStorage.getItem('wanshi.saves.v1') || 'null');
}

loadSaves(); // 基线：默认一个槽

async function main() {

console.log('== 1. 创建多个存档 ==');
{
  const before = getSavesCount();
  const a = await createSlotSafe('多槽一');
  const b = await createSlotSafe('多槽一'); // 同名自动去重
  check('1a 两次创建均成功', a.ok && b.ok && !!a.slot && !!b.slot, a.error || b.error);
  check('1b 槽位数 +2 且 id 不同', getSavesCount() === before + 2 && a.slot!.id !== b.slot!.id);
  check('1c 同名去重（多槽一 / 多槽一·2）', a.slot!.name === '多槽一' && b.slot!.name === '多槽一·2', [a.slot!.name, b.slot!.name]);
  check('1d 新建即切当前槽（既有语义）', activeSlot()?.id === b.slot!.id);
  check('1e 已持久化到 localStorage', stored()?.slots?.length === getSavesCount());
}
function getSavesCount(): number { return (localStorage.getItem('wanshi.saves.v1') ? JSON.parse(localStorage.getItem('wanshi.saves.v1') as string).slots.length : 0); }

console.log('== 2. 切换不同存档（含切换前 flush 当前进度） ==');
{
  const target = getSaves().slots[0]; // 最早的槽
  const beforeActive = activeSlot()!.id;
  const st = newGameState();
  st.messages.push({ role: 'assistant', content: '未保存的进度' });
  st.updatedAt = '2026-11-22T12:00:00.000Z';
  const r = await switchSlotSafe(st, target);
  check('2a 切换成功', r.ok && activeSlot()?.id === target.id, r.error);
  check('2b 原当前槽已 flush 本次进度（同一引用写入）', getSaves().slots.find(s => s.id === beforeActive)?.state === st);
  check('2c 已持久化', stored()?.activeId === target.id);
}

console.log('== 4. 重命名 ==');
{
  const slot = activeSlot()!;
  const r = await renameSlotSafe(slot, '改名后的槽位');
  check('4a 重命名成功并持久化', r.ok && slot.name === '改名后的槽位' && stored()?.slots?.some(s => s.name === '改名后的槽位'), r.error);
  const r2 = await renameSlotSafe(slot, '   ');
  check('4b 空白名被重命名函数拒止逻辑由调用方处理（此处直接拒绝空串→恢复原名）', r2.ok && slot.name === '改名后的槽位', r2);
}

console.log('== 6. 删除非当前槽位 ==');
{
  const before = getSavesCount();
  const nonCurrent = getSaves().slots.find(s => s.id !== activeSlot()!.id)!;
  const r = await removeSlotSafe(nonCurrent);
  check('6a 删除成功且列表更新', r.ok && getSavesCount() === before - 1 && !getSaves().slots.some(s => s.id === nonCurrent.id), r.error);
  check('6b 当前槽不受影响', activeSlot()!.id !== nonCurrent.id);
}

console.log('== 7. 删除当前槽位 ==');
{
  const before = getSavesCount();
  const current = activeSlot()!;
  const r = await removeSlotSafe(current);
  check('7a 删除成功', r.ok && getSavesCount() === before - 1, r.error);
  check('7b activeId 回退到剩余槽位，无无效引用', activeSlot() !== null && activeSlot()!.id !== current.id && getSaves().slots.some(s => s.id === activeSlot()!.id));
}

console.log('== 8. 删除最后一个槽位（storage 层既有语义） ==');
{
  while (getSaves().slots.length > 1) await removeSlotSafe(getSaves().slots[0]);
  const last = getSaves().slots[0];
  const r = await removeSlotSafe(last);
  check('8a 最后一个槽位可被摘除（storage 层语义）', r.ok && getSaves().slots.length === 0, r.error);
  check('8b activeId 置空且无无效引用', stored()?.activeId === null && activeSlot() === null);
}

console.log('== 10. 存档操作失败时的状态恢复 ==');
{
  // 重建基线
  failWrites = false;
  const a = await createSlotSafe('恢复基线甲');
  const b = await createSlotSafe('恢复基线乙');
  if (!a.ok || !b.ok) throw new Error('基线建立失败');
  const beforeCount = getSavesCount();
  const beforeActive = activeSlot()!.id;
  const snapshot = JSON.stringify(stored());

  failWrites = true;
  const c = await createSlotSafe('配额中新建');
  check('10a 新建失败被拒绝且提示回滚', !c.ok && (c.error || '').includes('回滚'), c.error);
  failWrites = false;
  check('10b 槽位数与 activeId 完全恢复', JSON.stringify(stored()) === snapshot);

  failWrites = true;
  const target = getSaves().slots[0];
  const rn = await renameSlotSafe(target, '失败的名字');
  check('10c 重命名失败恢复原名', !rn.ok && target.name !== '失败的名字', rn.error);
  failWrites = false;

  failWrites = true;
  const victim = getSaves().slots[1];
  const victimIndex = getSaves().slots.indexOf(victim);
  const rm = await removeSlotSafe(victim);
  failWrites = false;
  check('10d 删除失败恢复槽位与位置', !rm.ok && getSaves().slots[victimIndex]?.id === victim.id && getSaves().slots.length === beforeCount, rm.error);
  check('10e activeId 恢复', activeSlot()?.id === beforeActive);

  failWrites = true;
  const sw = await switchSlotSafe(newGameState(), getSaves().slots[1]);
  check('10f flush 失败 → 切换被中止，停留在原存档', !sw.ok && (sw.error || '').includes('取消切换') && activeSlot()?.id === beforeActive, sw.error);
  failWrites = false;

  const parseOk = (() => { try { JSON.parse(localStorage.getItem('wanshi.saves.v1') as string); return true; } catch { return false; } })();
  check('10g 全程后存档数据仍为合法 JSON（兼容性未破坏）', parseOk);
}

}
main().then(() => {
  console.log(`
结果：通过 ${pass}，失败 ${failCount}`);
  if (failCount > 0) throw new Error(failCount + ' 项断言失败');
});
