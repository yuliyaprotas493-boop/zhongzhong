// EVENT-03 事件写入与持久化测试（Node 直跑，零测试框架依赖）
// 覆盖：正常写入、重复事件处理（同轮重复/实体合并/跨幕同文不判重）、非法参数、
//       自动事件生成（任务完成/失败 + 大境界突破 + 回放守卫）、存档持久化、失败如实报告、原有工具行为回归。
// 运行：npx esbuild tests/eventWrite.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { appendEvent } from '../src/wanshi/core/eventLog';
import { execTool } from '../src/wanshi/core/tools';
import { parseLine, newCtx } from '../src/wanshi/protocol/parser';
import { loadSaves, loadState, newSlot, saveState } from '../src/wanshi/core/storage';
import { KEY } from '../src/wanshi/text/storageKeys';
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

console.log('== 1. 正常写入（统一接口） ==');
{
  const st = newGameState();
  const r = appendEvent(st, { kind: 'relief', summary: '王管事赠止血丹', turn: 3, source: 'ai', entities: ['王管事'], importance: 2 });
  check('1a 写入成功且字段完整', r.ok && r.event!.kind === 'relief' && r.event!.source === 'ai' && r.event!.importance === 2 && r.event!.status === 'active', r);
  check('1b GameState 容器正确更新', st.eventLog!.events.length === 1 && st.eventLog!.events[0].id === r.event!.id);
}

console.log('== 2. 重复事件处理 ==');
{
  const st = newGameState();
  appendEvent(st, { kind: 'relief', summary: '王管事赠止血丹', turn: 3, source: 'ai', entities: ['王管事'] });
  const dup = appendEvent(st, { kind: 'relief', summary: '王管事赠止血丹', turn: 3, source: 'ai' });
  check('2a 同轮同事件重复调用 → 幂等不落新条', dup.ok && dup.deduped === true && st.eventLog!.events.length === 1);
  const enrich = appendEvent(st, { kind: 'relief', summary: '王管事赠止血丹', turn: 3, source: 'ai', entities: ['止血丹'] });
  check('2b 同幂等键补报实体 → 合并不丢信息', enrich.deduped === true && st.eventLog!.events[0].entities!.join(',') === '王管事,止血丹', st.eventLog!.events[0]);
  const crossTurn = appendEvent(st, { kind: 'relief', summary: '王管事赠止血丹', turn: 9, source: 'ai' });
  check('2c 相同内容不同幕 → 独立事件（不按文本判重）', crossTurn.ok && !crossTurn.deduped && st.eventLog!.events.length === 2);
  const crossKind = appendEvent(st, { kind: 'promise', summary: '王管事赠止血丹', turn: 3, source: 'ai' });
  check('2d 相同文本不同类型同幕 → 独立事件', crossKind.ok && !crossKind.deduped && st.eventLog!.events.length === 3);
}

console.log('== 3. 非法参数 ==');
{
  const st = newGameState();
  const bad = appendEvent(st, { kind: 'relief', summary: '  ', turn: 1, source: 'ai' });
  check('3a 非法事件拒绝且不留半条', !bad.ok && !!bad.reason && bad.event === undefined && st.eventLog!.events.length === 0);
}

console.log('== 4. v1.3.67：任务不再走 tj_upsert_state，工具只登修行页上的值 ==');
{
  const g = newGameState();
  g.messages = [{ role: 'user', content: 'x' }, { role: 'user', content: 'y' }];
  // P2-9：v1.3.67 起 tj_upsert_state 只认 name/value（kind/state/relations 作废），缺 value 会在参数校验就被拦，
  // 到不了“只登记修行页上的项”的拒收分支；补 value 才能走到拒收逻辑。
  const r1 = execTool(g, 'tj_upsert_state', { name: '护送药材', value: '进行' });
  check('4a 任务登记被拒：不写图鉴、不落事件', r1.includes('只登记修行页上的项') && !g.tujian?.tasks?.['护送药材'] && (g.eventLog === undefined || g.eventLog.events.length === 0), r1);
  const r2 = execTool(g, 'tj_upsert_state', { name: '护送药材', value: '完成' });
  check('4b 迁入完成也被拒：不落 quest 事件', r2.includes('只登记修行页上的项') && (g.eventLog === undefined || g.eventLog.events.length === 0), r2);
  const r3 = execTool(g, 'tj_upsert_state', { name: '身体', value: '62' });
  check('4c 五维登记写进 stats', r3 === '已登记：身体 = 62（修行页五维已更新）' && g.stats.health === 62, r3);
  const r4 = execTool(g, 'tj_upsert_state', { name: '境界', value: '筑基·中期' });
  check('4d 境界登记写进 cultivation', r4 === '已登记：境界 = 筑基·中期（修行页已更新）' && g.cultivation?.realm === '筑基' && g.cultivation?.realmTier === '中期', r4);
  const r5 = execTool(g, 'tj_upsert_state', { name: '灵石', value: '20' });
  check('4e 灵石不走这个工具：指去 [账]，不写状态', r5.includes('灵石余额由 [账] 记') && g.stats.wealth === 30, r5);
  const r6 = execTool(g, 'tj_upsert_state', { name: '人脉', value: '广' });
  check('4f 不在修行页上的项被拒', r6.includes('只登记修行页上的项') && !g.tujian?.status?.['人脉'], r6);
}

console.log('== 5. 自动事件：大境界突破（[境]）与回放守卫 ==');
{
  const c = newGameState();
  c.messages = [{ role: 'user', content: 'x' }];
  c.cultivation = { realm: '炼气', realmTier: '三层', updatedAtTurn: 1 };
  parseLine('[境] 境界::筑基·中期', newCtx(c)); // 流式路径（无 replayTurn）
  const ev = c.eventLog!.events[0];
  check('5a 大境界变化 → world 事件 importance=3', c.eventLog!.events.length === 1 && ev.kind === 'world' && ev.importance === 3 && ev.source === 'auto', c.eventLog);
  check('5b 事件摘要与幕序（A03 口径）', ev.summary === '境界突破：筑基·中期' && ev.turn === c.messages.length);
  const before = c.eventLog!.events.length;
  parseLine('[境] 状态::闭关', newCtx(c));
  // 缺境界段的残段兜底是既有解析行为（realm 被改为「闭关」，本任务不改）；
  // 可信来源守卫保证这类残段不会落「境界突破：闭关」式的永久假事件
  check('5c 残段兜底改境界但不产生事件（既有怪癖不被放大）', c.eventLog!.events.length === before && c.cultivation!.realm === '闭关', { events: c.eventLog!.events.length, realm: c.cultivation!.realm });
  c.cultivation!.realm = '筑基';
  c.cultivation!.realmTier = '中期';
  parseLine('[境] 境界::筑基·后期', newCtx(c));
  check('5d 阶内小等变化 → 不算大境界突破', c.eventLog!.events.length === before);
  parseLine('[境] 境界::筑基·后期::状态::出关', newCtx(c));
  check('5d2 同境界显式重报（带状态段）→ 不产生事件', c.eventLog!.events.length === before);

  const c2 = newGameState();
  parseLine('[境] 境界::炼气·一层', newCtx(c2));
  check('5e 首次建档为基线 → 不记事件', (c2.eventLog === undefined || c2.eventLog.events.length === 0) && c2.cultivation!.realm === '炼气');

  const c3 = newGameState();
  c3.cultivation = { realm: '筑基', updatedAtTurn: 5 };
  parseLine('[境] 境界::炼气·三层', newCtx(c3, 2)); // replayTurn=2 → 回放路径
  check('5f 回放路径即使境界变化也不生成事件（守卫）', !c3.eventLog || c3.eventLog.events.length === 0);

  // 隐患复现：rebuildFeed 全量重放历史 [境] 行——旧行会以旧境界覆盖当前境界，守卫必须保证全程零事件
  const c4 = newGameState();
  c4.messages = [
    { role: 'user', content: 'u1' },
    { role: 'assistant', content: '正文\n[境] 境界::炼气·三层' },
    { role: 'user', content: 'u2' },
    { role: 'assistant', content: '[境] 境界::筑基·中期' },
  ];
  for (let i = 0; i < c4.messages.length; i++) {
    const m = c4.messages[i];
    if (m.role !== 'assistant') continue;
    const ctx = newCtx(c4, i);
    for (const line of m.content.split('\n')) parseLine(line, ctx);
  }
  check('5g 全量回放重建全程零事件', !c4.eventLog || c4.eventLog.events.length === 0, c4.eventLog);
  check('5h 回放后境界收敛到最后一行（状态恢复不受影响）', c4.cultivation!.realm === '筑基' && c4.cultivation!.realmTier === '中期');

  const c5 = newGameState();
  parseLine('[境] 境界::炼气·三层', newCtx(c5));
  parseLine('[境] 境界::筑基·中期', newCtx(c5));
  check('5i 对照：同序列流式落笔恰好 1 条突破事件', c5.eventLog!.events.length === 1 && c5.eventLog!.events[0].summary === '境界突破：筑基·中期');

  // EVENT-FIX-01：悬空「境界」标签被其他标签插队后必须复位，残段不得落假突破事件
  const c6 = newGameState();
  c6.cultivation = { realm: '炼气', updatedAtTurn: 1 };
  parseLine('[境] 境界::状态::闭关', newCtx(c6));
  check('5j 悬空境界标签+其他标签+残段 → 不落事件（realm 残段改写为既有怪癖，守卫只拦事件）',
    (c6.eventLog === undefined || c6.eventLog.events.length === 0) && c6.cultivation!.realm === '闭关',
    { events: c6.eventLog?.events.length, realm: c6.cultivation!.realm });
  parseLine('[境] 境界::寿元::二百::闭关', newCtx(c6));
  check('5k 多标签链的中间值段同样不可信', (c6.eventLog?.events.length ?? 0) === 0, c6.eventLog);
  parseLine('[境] 境界::金丹·中期', newCtx(c6));
  check('5l 连续怪异行后可信状态未被污染，合法境界行照常触发事件',
    c6.eventLog!.events.length === 1 && c6.eventLog!.events[0].summary === '境界突破：金丹·中期', c6.eventLog);
}

console.log('== 6. 写入失败处理 ==');
{
  const st = newGameState();
  const f = appendEvent(st, { kind: 'nope', summary: 'x', turn: 1, source: 'auto' });
  check('6a 非法输入如实失败（ok:false + 原因，无 event）', !f.ok && !!f.reason && f.event === undefined && f.deduped === undefined, f);
  check('6b 失败不落任何条目（容器存在但为空）', !!st.eventLog && st.eventLog.events.length === 0);
}

console.log('== 7. 自动事件存档持久化（JSON 往返） ==');
{
  loadSaves();
  const slot = newSlot('自动事件测试');
  const g7 = newGameState();
  g7.messages = [{ role: 'user', content: 'u' }];
  // v1.3.67：任务完成事件不再由工具自动记（任务不再走这个工具）；直接记一条同字段的事件，测的仍是存档往返。
  appendEvent(g7, { kind: 'quest', summary: '任务「护送药材」完成', entities: ['赵继安'], importance: 2, source: 'auto', turn: g7.messages.length });
  g7.cultivation = { realm: '炼气', updatedAtTurn: 0 };
  parseLine('[境] 境界::筑基·中期', newCtx(g7));
  slot.state = g7;
  saveState(g7);
  loadSaves(); // 模拟应用重启：从 localStorage 重新解析
  const loaded = loadState();
  check('7a 两类自动事件经存档往返完整保留', !!loaded?.eventLog && loaded.eventLog.events.length === 2, loaded?.eventLog);
  check('7b 任务完成与境界突破事件都在',
    !!loaded!.eventLog!.events.some(e => e.summary === '任务「护送药材」完成')
    && !!loaded!.eventLog!.events.some(e => e.summary === '境界突破：筑基·中期'));
  check('7c 字段逐字节无损往返', JSON.stringify(loaded!.eventLog!.events) === JSON.stringify(g7.eventLog!.events));
}

console.log('== 8. 原有工具与解析行为回归 ==');
{
  const r8 = newGameState();
  const ladder = execTool(r8, 'tj_upsert_ladder', { category: '物品', name: '凡品', rank: 1, color: '#a9a59b' });
  // P2-9：回执后半句是现行行为——该类别已有同名档位时一并告知（toolRegistry.ts:578）；新档默认已有 物品·凡品，故带此句。
  check('8a tj_upsert_ladder 回执不变', ladder === '已立档位：物品·凡品（rank 1）；该类别已有档位：凡品（rank 1）', ladder);
  const entry = execTool(r8, 'tj_upsert_entry', { name: '止血丹', kind: '丹药', grade: '凡品', desc: '疗伤' });
  check('8b tj_upsert_entry 回执不变', entry.startsWith('已注册：止血丹（物品·凡品）'), entry);
  const status = execTool(r8, 'tj_upsert_state', { name: '身体', value: '62' });
  check('8c tj_upsert_state（修行页）回执与写回不变', status === '已登记：身体 = 62（修行页五维已更新）' && r8.stats.health === 62, status);

  const s8 = newGameState();
  parseLine('[状] 身体+5', newCtx(s8));
  check('8d [状] 行为不变', s8.stats.health === 65 && s8.decisions.length === 1 && s8.decisions[0].type === 'state');
  parseLine('[账] 收 10 :: 卖药', newCtx(s8));
  check('8e [账] 行为不变', s8.ledger!.entries.length === 1 && s8.decisions.length === 2 && s8.decisions[1].type === 'ledger');

  const ctx8 = newCtx(s8);
  s8.cultivation = { realm: '炼气', updatedAtTurn: 1 };
  parseLine('[境] 境界::筑基·中期', ctx8);
  check('8f [境] 入档但不显示状态条', s8.cultivation.realm === '筑基' && s8.cultivation.realmTier === '中期' && !ctx8.blocks.some(b => b.type === 'state'));
  check('8g [境] 突破事件照常生成（流式）', s8.eventLog!.events.length === 1 && s8.eventLog!.events[0].summary === '境界突破：筑基·中期');
}

console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
