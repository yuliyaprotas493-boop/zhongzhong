// MEMORY-02 事件生命周期与纠错机制测试（Node 直跑，零测试框架依赖）
// 覆盖：正常关闭 / 重复关闭 / 重复作废 / 作废后查询 / 修订后查询 / 修订链断裂 /
//       非法事件 ID / 非法状态转换 / 旧存档迁移 / 中断请求中的纠错操作 / 幂等共存
// 运行：npx esbuild tests/eventLifecycle.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import {
  appendEvent, beginEventRequest, closeEvent, correctEvent,
  endEventRequest, markInterruptedEvents, renderEventLine, voidEvent,
} from '../src/wanshi/core/eventLog';
import { buildEventContext } from '../src/wanshi/core/factCheck';
import { execTool } from '../src/wanshi/core/tools';
import { migrateState } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（与既有测试同口径；本套用例不落盘，仅防误触） —— */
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
function setup(): GameState {
  return newGameState();
}
function addTurn(st: GameState) {
  st.messages.push({ role: 'assistant', content: '（主持的一幕）' });
}

console.log('== 1. 正常关闭 ==');
{
  const st = setup();
  const e = appendEvent(st, { kind: 'promise', summary: '玩家答应三日内归还青霜剑', importance: 3, source: 'ai', turn: st.messages.length }).event!;
  const r = closeEvent(st, e.id, '已如约归还');
  check('1a active→closed 成功', r.ok && r.event!.status === 'closed');
  check('1b closedAt 为数值时间戳', typeof r.event!.closedAt === 'number' && isFinite(r.event!.closedAt as number));
  check('1c closeNote 写入', r.event!.closeNote === '已如约归还');
  const ctx = buildEventContext(st);
  check('1d 注入行首带事件 id', ctx.indexOf(e.id) >= 0, ctx);
  check('1e 关闭事件注入保留并带〔已了结〕（关闭≠删除）', ctx.indexOf('〔已了结〕') >= 0 && ctx.indexOf('青霜剑') >= 0);
}

console.log('== 2. 重复关闭（幂等无副作用） ==');
{
  const st = setup();
  const e = appendEvent(st, { kind: 'quest', summary: '送信委托', source: 'auto', turn: 1 }).event!;
  const r1 = closeEvent(st, e.id, '信已送到');
  const r2 = closeEvent(st, e.id, '第二次关闭尝试');
  check('2a 重复关闭幂等成功', r2.ok && r2.deduped === true);
  check('2b closedAt 保留首次', r2.event!.closedAt === r1.event!.closedAt);
  check('2c closeNote 保留首次', r2.event!.closeNote === '信已送到');
}

console.log('== 3. 重复作废（保留首次原因） ==');
{
  const st = setup();
  const e = appendEvent(st, { kind: 'betrayal', summary: '误记王五背叛', source: 'ai', turn: 1 }).event!;
  const r1 = voidEvent(st, e.id, '记录有误，实为误传');
  const r2 = voidEvent(st, e.id, '另一个原因');
  check('3a 首次作废成功', r1.ok && r1.event!.status === 'void');
  check('3b 重复作废幂等成功', r2.ok && r2.deduped === true);
  check('3c 保留首次原因', r2.event!.voidReason === '记录有误，实为误传');
}

console.log('== 4. 作废后查询与注入 ==');
{
  const st = setup();
  const e1 = appendEvent(st, { kind: 'item_transfer', summary: '玩家将灵剑交给 NPC A', source: 'ai', turn: 1 }).event!;
  appendEvent(st, { kind: 'promise', summary: '与 NPC B 约定练剑', source: 'ai', turn: 2 });
  const v = execTool(st, 'ev_revise', { id: e1.id, action: '作废', reason: '实际接收者是 NPC B' });
  check('4a ev_revise（作废）回执含原因', v.indexOf('已作废') >= 0 && v.indexOf('实际接收者是 NPC B') >= 0, v);
  const q1 = execTool(st, 'ev_query', {});
  check('4b 普通召回不含 void 事件', q1.indexOf('交给 NPC A') < 0 && q1.indexOf('约定练剑') >= 0, q1);
  const q2 = execTool(st, 'ev_query', { with_void: true });
  check('4c with_void 追溯含〔已作废〕与原因', q2.indexOf('〔已作废〕') >= 0 && q2.indexOf('实际接收者是 NPC B') >= 0, q2);
  const ctx = buildEventContext(st);
  check('4d 注入同样排除 void', ctx.indexOf('交给 NPC A') < 0 && ctx.indexOf('约定练剑') >= 0);
}

console.log('== 5. 追加式修订 ==');
{
  const st = setup();
  addTurn(st); addTurn(st);
  const orig = appendEvent(st, { kind: 'item_transfer', summary: '玩家将灵剑交给 NPC A', source: 'ai', turn: st.messages.length }).event!;
  const r = correctEvent(st, orig.id, { kind: 'item_transfer', summary: '玩家将灵剑交给 NPC B', reason: '记忆有误' });
  check('5a 修订成功且原事件作废', r.ok && r.event!.status === 'void');
  check('5b 原事件 voidReason 含追溯（指向新事件）', (r.event!.voidReason || '').indexOf('已修订：由事件 ' + r.revised!.id) >= 0 && (r.event!.voidReason || '').indexOf('记忆有误') >= 0);
  check('5c 原事件 revisedBy 指向新事件', r.event!.revisedBy === r.revised!.id);
  check('5d 新事件 revises 指回原事件', r.revised!.revises === orig.id);
  check('5e 新事件内容正确', r.revised!.summary === '玩家将灵剑交给 NPC B');
  check('5f importance 缺省沿用原事件', r.revised!.importance === orig.importance);
  const q = execTool(st, 'ev_query', {});
  check('5g 查询只见新事实并带（修订自 …）标记', q.indexOf('交给 NPC B') >= 0 && q.indexOf('（修订自 ' + orig.id + '）') >= 0 && q.indexOf('交给 NPC A') < 0, q);
  const corr = execTool(st, 'ev_revise', { id: appendEvent(st, { kind: 'promise', summary: '旧承诺记录', source: 'ai', turn: st.messages.length }).event!.id, action: '修订', summary: '正确的新承诺' });
  check('5h ev_revise（修订）工具回执含双向链', corr.indexOf('已修订：') >= 0 && corr.indexOf('保留追溯') >= 0, corr);
}

console.log('== 6. 修订链断裂（链上旧事件被裁剪的等效场景） ==');
{
  const st = setup();
  addTurn(st);
  const orig = appendEvent(st, { kind: 'item_transfer', summary: '玩家将灵剑交给 NPC A', source: 'ai', turn: st.messages.length }).event!;
  const r = correctEvent(st, orig.id, { summary: '玩家将灵剑交给 NPC B' });
  st.eventLog!.events = st.eventLog!.events.filter(e => e.id !== orig.id);
  let ctx = '';
  try { ctx = buildEventContext(st); } catch { ctx = ''; }
  check('6a 注入不断链崩溃', ctx.length > 0 && ctx.indexOf('交给 NPC B') >= 0, ctx);
  check('6b 注入保留可见的引用标记', ctx.indexOf('（修订自 ' + orig.id + '）') >= 0);
  let q = '';
  try { q = execTool(st, 'ev_query', {}); } catch { q = ''; }
  check('6c 查询不断链崩溃且保留引用', q.indexOf('（修订自 ' + orig.id + '）') >= 0, q);
}

console.log('== 7. 非法事件 ID 与参数 ==');
{
  const st = setup();
  check('7a close 未知 id 打回', closeEvent(st, 'Edeadbeef', '').ok === false);
  check('7b void 未知 id 打回', voidEvent(st, 'Edeadbeef', '原因').ok === false);
  check('7c correct 未知 id 打回', correctEvent(st, 'Edeadbeef', { summary: 'x' }).ok === false);
  check('7d ev_close 缺 id 回执', execTool(st, 'ev_close', {}).indexOf('缺少事件 id') >= 0);
  check('7e ev_revise 作废缺原因回执', execTool(st, 'ev_revise', { id: 'Ex', action: '作废' }).indexOf('作废必须给出原因') >= 0);
  check('7f ev_revise 作废未知 id 回执', execTool(st, 'ev_revise', { id: 'Ex', action: '作废', reason: '理由' }).indexOf('作废失败：事件不存在') >= 0);
  check('7g ev_revise 修订未知 id 回执', execTool(st, 'ev_revise', { id: 'Ex', action: '修订', summary: 'x' }).indexOf('修订失败：事件不存在') >= 0);
}

console.log('== 8. 非法状态转换 ==');
{
  const st = setup();
  const e = appendEvent(st, { kind: 'quest', summary: '送信', source: 'auto', turn: 1 }).event!;
  check('8a 作废缺原因拒绝', voidEvent(st, e.id, '').ok === false);
  voidEvent(st, e.id, '重复登记');
  check('8b void 为终态：不可关闭', closeEvent(st, e.id, '').ok === false);
  check('8c void 不可作为修订基准', correctEvent(st, e.id, { summary: '送信修正' }).ok === false);
  const st2 = setup();
  addTurn(st2);
  const o = appendEvent(st2, { kind: 'quest', summary: '送信', source: 'auto', turn: st2.messages.length }).event!;
  check('8d 同幕同类型同简述修订（幂等键自环）拒绝', correctEvent(st2, o.id, { summary: '送信' }).ok === false);
  const ok = correctEvent(st2, o.id, { summary: '送信给山下张屠户' });
  check('8e 同幕不同简述：合法修订', ok.ok === true);
}

console.log('== 9. 旧存档迁移与幂等共存 ==');
{
  const st = setup();
  st.eventLog = { events: [
    { id: 'Eold1', turn: 1, at: 111, kind: 'promise', summary: '旧档事件一', source: 'auto' },
    { id: 'Eold2', turn: 2, at: 222, kind: 'quest', summary: '旧档事件二', source: 'ai', status: 'closed', closedAt: '不是数字' },
    { id: 'Eold3', turn: 3, at: 333, kind: 'foreshadow', summary: '旧档事件三', source: 'ai', status: 'void', voidReason: 42 },
  ] as never };
  const migrated = migrateState(st);
  const [a, b, c] = migrated.eventLog!.events;
  check('9a 旧档缺新字段合法保留（缺省=从未关闭/作废/修订）', a.closedAt === undefined && a.revisedBy === undefined);
  check('9b 畸形可选字段字段级清除，整条保留', b.status === 'closed' && b.closedAt === undefined);
  check('9c void 缺原因补占位（追溯字段完整）', c.voidReason === '（旧档作废，原因未记录）' && c.voidAt === undefined);
  const st2 = setup();
  addTurn(st2);
  const e = appendEvent(st2, { kind: 'promise', summary: '承诺 X', source: 'ai', turn: st2.messages.length }).event!;
  closeEvent(st2, e.id, '兑现');
  const dup = appendEvent(st2, { kind: 'promise', summary: '承诺 X', source: 'ai', turn: st2.messages.length, entities: ['NPC C'] });
  check('9d appendEvent 幂等不因关闭失效（重报不复活）', dup.ok && dup.deduped === true && dup.event!.status === 'closed');
  check('9e 幂等合并补报实体且关闭信息不丢', (dup.event!.entities || []).indexOf('NPC C') >= 0 && dup.event!.closeNote === '兑现');
}

console.log('== 10. 中断请求中的纠错操作 ==');
{
  const st = setup();
  addTurn(st);
  const orig = appendEvent(st, { kind: 'promise', summary: '原承诺', source: 'ai', turn: st.messages.length }).event!;
  beginEventRequest('Rtest1');
  const r = correctEvent(st, orig.id, { summary: '修正后的承诺' });
  check('10a 修订新事件携带本轮 reqId', r.ok && r.revised!.reqId === 'Rtest1');
  check('10b 原事件不带本轮 reqId', orig.reqId === undefined && orig.interrupted === undefined);
  const marked = markInterruptedEvents(st, 'Rtest1');
  check('10c 中断标记命中本轮事件', marked === 1);
  endEventRequest();
  check('10d 中断不影响注入（工具变更真实）', buildEventContext(st).indexOf('修正后的承诺') >= 0);
}

console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
