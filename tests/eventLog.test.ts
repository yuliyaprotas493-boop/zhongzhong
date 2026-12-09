// EVENT-02 Event Log 数据结构与存档兼容测试（Node 直跑，零测试框架依赖）
// 覆盖：新存档初始化、旧存档缺 eventLog 兼容、事件字段合法性、事件 ID 唯一性/幂等、
//       存档与读取后的数据完整性（JSON 往返 + 坏条目降级）、容量上限裁剪。
// 运行：npx esbuild tests/eventLog.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { appendEvent, ensureEventLog, eventId, normalizeEvent, MAX_EVENTS, EVENT_ENTITY_MAX_COUNT } from '../src/wanshi/core/eventLog';
import { loadSaves, loadState, migrateState, newSlot, saveState } from '../src/wanshi/core/storage';
import { KEY } from '../src/wanshi/text/storageKeys';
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
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); }
}
function stored(): { slots: Array<{ id: string; state: GameState | null }>; activeId: string | null } {
  return JSON.parse(mem.get(KEY.saves) || 'null');
}

console.log('== 1. 新存档初始化 ==');
{
  const fresh = newGameState();
  check('1a 新档 eventLog 懒初始化（undefined，对齐 ledger 模式，写入方经 ensureEventLog 兜底）', fresh.eventLog === undefined);
  const migrated = migrateState(newGameState());
  check('1b migrateState 后补空表', !!migrated.eventLog && Array.isArray(migrated.eventLog.events) && migrated.eventLog.events.length === 0, migrated.eventLog);
  const log = ensureEventLog(migrated);
  check('1c ensureEventLog 返回同一容器引用', log === migrated.eventLog);
  check('1d 重复调用不重建', ensureEventLog(migrated) === log && migrated.eventLog.events.length === 0);
}

console.log('== 2. 旧存档缺少 eventLog 时的兼容 ==');
{
  // 旧档形状：A02 之前字段的典型结构，无 eventLog
  const legacy = {
    phase: 'life', step: 8, ended: false, updatedAt: null,
    character: { 姓名: '赵继安' },
    stats: { health: 70, wealth: 40, mood: 55, wisdom: 35, bond: 45 },
    messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: 'y' }],
    decisions: [{ type: 'state', text: '身体+5', at: 1 }],
    dash: { items: [], people: [] },
    chronicle: { 人物志: '某' }, chronicleTurns: 2,
  } as unknown as GameState;
  const messagesBefore = JSON.stringify(legacy.messages);
  const m = migrateState(legacy);
  check('2a 旧档补空 eventLog', !!m.eventLog && m.eventLog.events.length === 0, m.eventLog);
  check('2b 原有字段不被改动', JSON.stringify(m.messages) === messagesBefore && m.decisions.length === 1 && m.chronicle['人物志'] === '某');

  const badContainer = migrateState({ ...newGameState(), eventLog: 3 as unknown as GameState['eventLog'] } as GameState);
  check('2c eventLog 非对象 → 重置空表', Array.isArray(badContainer.eventLog?.events) && badContainer.eventLog!.events.length === 0);
  const badEvents = migrateState({ ...newGameState(), eventLog: { events: 'x' } as unknown as GameState['eventLog'] } as GameState);
  check('2d events 非数组 → 重置空表', Array.isArray(badEvents.eventLog?.events) && badEvents.eventLog!.events.length === 0);

  // 条目级降级（口径同 ledger）：结构不合法剔除、合法原样保留
  const mixed = migrateState({ ...newGameState(), eventLog: { events: [
    { id: 'E1', turn: 3, at: 1, kind: 'promise', summary: '护送约定', importance: 2, status: 'active', source: 'ai' },
    { id: '', turn: 1, at: 1, kind: 'quest', summary: 'id为空', source: 'auto' },
    { id: 'E2', turn: 1, at: 1, kind: 'quest', source: 'auto' },
    { id: 'E3', turn: 'x', at: 1, kind: 'quest', summary: 'turn非数值', source: 'auto' },
    { id: 'E4', turn: 1, at: 1, kind: 'quest', summary: 'source非法', source: 'who' },
  ] } as unknown as GameState['eventLog'] } as GameState);
  check('2e 好条目保留、坏条目剔除', mixed.eventLog!.events.length === 1 && mixed.eventLog!.events[0].summary === '护送约定', mixed.eventLog);

  // 前向兼容：kind 不做枚举收紧，未知类型字符串保留
  const future = migrateState({ ...newGameState(), eventLog: { events: [{ id: 'E9', turn: 1, at: 1, kind: 'future_kind', summary: '新类型', source: 'ai' }] } } as GameState);
  check('2f 未知 kind 保留（前向兼容）', future.eventLog!.events.length === 1 && future.eventLog!.events[0].kind === 'future_kind');

  // EVENT-FIX-02：旧档存量实体不做迁移改写（读取兼容优先，写入边界才规范化）
  const legacyEnts = Array.from({ length: 20 }, (_, i) => '旧实体' + i);
  legacyEnts.push('甲'.repeat(40));
  const legacyEnt = migrateState({ ...newGameState(), eventLog: { events: [{ id: 'EL1', turn: 2, at: 1, kind: 'relief', summary: '旧档多人相助', source: 'ai', entities: legacyEnts }] } } as GameState);
  check('2g 旧档超界实体原样保留（21 个含 40 字名，迁移不改写存量）',
    legacyEnt.eventLog!.events.length === 1 && legacyEnt.eventLog!.events[0].entities!.length === 21 && legacyEnt.eventLog!.events[0].entities![20]!.length === 40, legacyEnt.eventLog!.events[0].entities);
}

console.log('== 3. 事件字段合法性（normalizeEvent） ==');
{
  check('3a 缺 summary → 拒绝', normalizeEvent({ kind: 'relief', turn: 1, at: 1, source: 'ai' }) === null);
  check('3b kind 不在白名单 → 拒绝', normalizeEvent({ kind: 'magic', summary: 'x', turn: 1, at: 1, source: 'ai' }) === null);
  check('3c 缺 source → 拒绝', normalizeEvent({ kind: 'relief', summary: 'x', turn: 1 }) === null);
  check('3d turn 非法 → 拒绝', normalizeEvent({ kind: 'relief', summary: 'x', turn: 'a', at: 1, source: 'auto' }) === null);
  check('3k 非对象输入 → 拒绝', normalizeEvent('x') === null && normalizeEvent(null) === null);

  const full = normalizeEvent({ kind: 'promise', summary: ' 携赵继安护送药材 ', turn: 7, source: 'ai', entities: [' 赵继安 ', '', '赵继安', '青石坊'] });
  check('3e 规范化：summary trim + 实体去空白去重', !!full && full.summary === '携赵继安护送药材' && full.entities!.length === 2 && full.entities![0] === '赵继安', full);
  check('3f 缺省：importance=2、status=active、at 为数值', !!full && full.importance === 2 && full.status === 'active' && typeof full.at === 'number');
  check('3g id 为确定性幂等键', !!full && full.id === eventId(7, 'promise', '携赵继安护送药材'));

  const hi = normalizeEvent({ kind: 'world', summary: '突破筑基', turn: 9, source: 'auto', importance: 3 });
  check('3h importance 显式采纳', !!hi && hi.importance === 3);
  const closed = normalizeEvent({ kind: 'quest', summary: '委托完成', turn: 9, source: 'auto', status: 'void' });
  check('3i status=void 显式采纳', !!closed && closed.status === 'void');
  const noEnt = normalizeEvent({ kind: 'death', summary: '某人殒落', turn: 2, source: 'auto', entities: [] });
  check('3j 空 entities → 字段缺省不落空数组', !!noEnt && noEnt.entities === undefined);

  // EVENT-FIX-02：实体边界
  const fine = normalizeEvent({ kind: 'relief', summary: 'x', turn: 1, source: 'ai', entities: [' 赵继安 ', '短剑'] });
  check('3l 正常实体列表 trim 后原样保留', !!fine && fine.entities!.join(',') === '赵继安,短剑');
  const many = normalizeEvent({ kind: 'relief', summary: 'x', turn: 1, source: 'ai', entities: Array.from({ length: 15 }, (_, i) => '实体' + i) });
  check('3m 超过 12 个实体 → 按插入序保留前 12', !!many && many.entities!.length === EVENT_ENTITY_MAX_COUNT && many.entities![0] === '实体0' && many.entities![11] === '实体11', many?.entities);
  const mixed = normalizeEvent({ kind: 'relief', summary: 'x', turn: 1, source: 'ai', entities: ['赵继安', '甲'.repeat(31), '', '   ', '短剑', '赵继安'] });
  check('3n 混合合法与非法：超长名整名丢弃、空名/重复去除', !!mixed && mixed.entities!.join(',') === '赵继安,短剑', mixed?.entities);
  check('3o 单名长度恰好 30 字保留', !!normalizeEvent({ kind: 'relief', summary: 'x', turn: 1, source: 'ai', entities: ['甲'.repeat(30)] }));
}

console.log('== 4. 事件 ID 唯一性与幂等 ==');
{
  check('4a eventId 确定性（同参同键）', eventId(1, 'relief', 'a') === eventId(1, 'relief', 'a'));
  check('4b 不同 turn/kind/summary 得不同 id',
    eventId(1, 'relief', 'a') !== eventId(2, 'relief', 'a')
    && eventId(1, 'relief', 'a') !== eventId(1, 'promise', 'a')
    && eventId(1, 'relief', 'a') !== eventId(1, 'relief', 'b'));

  const st = newGameState();
  const raw = { kind: 'relief', summary: '王管事赠止血丹', turn: 4, source: 'ai' };
  const r1 = appendEvent(st, raw);
  check('4c 首次落条', r1.ok && st.eventLog!.events.length === 1, st.eventLog);
  const r2 = appendEvent(st, raw);
  check('4d 重复上报幂等不重复落条', r2.ok && r2.deduped === true && st.eventLog!.events.length === 1 && r2.event!.id === r1.event!.id);
  const r3 = appendEvent(st, { ...raw, turn: 5 });
  check('4e 不同幕各自落条', r3.ok && !r3.deduped && st.eventLog!.events.length === 2);
  const bad = appendEvent(st, { kind: 'relief', summary: '', turn: 6, source: 'ai' });
  check('4f 非法事件拒绝且不留半条', !bad.ok && !!bad.reason && st.eventLog!.events.length === 2);
  check('4g 幂等键 E 前缀与账目 L 前缀隔离', r1.event!.id.charAt(0) === 'E');

  // EVENT-FIX-02：实体合并受个数上限约束（既有实体优先，新增按序补足）
  const st2 = newGameState();
  appendEvent(st2, { kind: 'relief', summary: '多人相助', turn: 1, source: 'ai', entities: Array.from({ length: EVENT_ENTITY_MAX_COUNT }, (_, i) => '人' + i) });
  appendEvent(st2, { kind: 'relief', summary: '多人相助', turn: 1, source: 'ai', entities: ['新人甲'] });
  check('4h 同幂等键补报实体合并后仍 ≤12（既有优先）',
    st2.eventLog!.events[0].entities!.length === EVENT_ENTITY_MAX_COUNT && st2.eventLog!.events[0].entities![0] === '人0' && !st2.eventLog!.events[0].entities!.includes('新人甲'),
    st2.eventLog!.events[0].entities);
}

console.log('== 5. 存档和读取后的数据完整性 ==');
{
  loadSaves(); // 基线：默认一个槽
  const slot = newSlot('事件测试');
  const st = newGameState();
  appendEvent(st, { kind: 'promise', summary: '裴先生应允三日内交付符纸', turn: 11, source: 'ai', entities: ['裴先生'] });
  appendEvent(st, { kind: 'item_transfer', summary: '短剑交赵继安保管', turn: 12, source: 'auto', entities: ['赵继安'], importance: 3 });
  (st.eventLog!.events as unknown[]).push({ id: 'EBAD', kind: 'quest' }); // 混入坏条目模拟历史损坏数据
  slot.state = st;
  saveState(st);

  const saved = stored();
  const savedSlot = saved.slots.find((s: { id: string }) => s.id === slot.id);
  check('5a 存档 JSON 含事件数据（保存前不丢不滤）', !!savedSlot?.state?.eventLog && savedSlot.state.eventLog.events.length === 3, savedSlot?.state?.eventLog);

  loadSaves(); // 模拟应用重启：从 localStorage 重新解析（真实 JSON 往返）
  const loaded = loadState();
  check('5b 重启读取后 eventLog 存在', !!loaded?.eventLog);
  check('5c 坏条目在加载迁移时被剔除', loaded!.eventLog!.events.length === 2, loaded?.eventLog);
  const orig = st.eventLog!.events.filter(e => e.id !== 'EBAD');
  check('5d 合法事件字段逐字节一致往返', JSON.stringify(loaded!.eventLog!.events) === JSON.stringify(orig));
}

console.log('== 6. 容量上限与裁剪 ==');
{
  const st = newGameState();
  for (let t = 1; t <= MAX_EVENTS; t++) appendEvent(st, { kind: 'world', summary: '例行' + t, turn: t, source: 'auto', importance: 1 });
  check('6a 满容量不裁剪', st.eventLog!.events.length === MAX_EVENTS);
  appendEvent(st, { kind: 'death', summary: '何文礼殒落', turn: MAX_EVENTS + 1, source: 'ai', importance: 3 });
  check('6b 超限后保持上限条数', st.eventLog!.events.length === MAX_EVENTS);
  check('6c importance=3 保留（最后丢弃）', st.eventLog!.events.some(e => e.summary === '何文礼殒落'));
  check('6d 最低重要性的最旧事件先被裁', !st.eventLog!.events.some(e => e.summary === '例行1'));
  check('6e 低重要性的新事件保留', st.eventLog!.events.some(e => e.summary === '例行' + MAX_EVENTS));
}

console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
