// 迁移 scan 发生键位置 + crisis/cultivation/timeline 确定性 repeat 区分符防回潮。
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/migration-occurrence.mjs
import assert from 'node:assert/strict';
const load = path => import(new URL('../src/wanshi/' + path, import.meta.url));
const { scanSlotForMigration } = await load('core/migration/scan.ts');
const { appendEvent, eventOccurrenceKey } = await load('core/eventLog.ts');
const { commitConsequences } = await load('core/crisis.ts');
const { applyCultivation } = await load('core/cultivation.ts');
const { commitTimeline } = await load('core/timeline.ts');
const { newGameState } = await load('types.ts');

const slotJsonOf = events => {
  const state = newGameState('xianxia');
  state.phase = 'life';
  state.messages = [];
  state.eventLog = { events };
  return JSON.stringify({ id: 'slot-m', name: '迁移档', state, savedAt: '2026-01-01T00:00:00.000Z' });
};
const eventMappings = plan => plan.mappings.filter(m => m.kind === 'event');
const eventQuarantine = plan => plan.quarantined.filter(q => q.kind === 'event');

// —— scan：同三元组两次真实发生（异发生键）→ 两条异 w1 身份，位置是发生键 ——
{
  const st = { messages: [], eventLog: { events: [] } };
  appendEvent(st, { kind: 'promise', summary: '答应赴约', turn: 1, source: 'ai' });
  appendEvent(st, { kind: 'promise', summary: '答应赴约', turn: 1, source: 'ai', occurrence: '第二次赴约' });
  const json = slotJsonOf(st.eventLog.events);
  const plan = await scanSlotForMigration('slot-m', json);
  const maps = eventMappings(plan);
  assert.equal(maps.length, 2, '两次发生两条映射');
  assert.notEqual(maps[0].id, maps[1].id, '异发生异 w1 身份，不双映射');
  assert.deepEqual(maps.map(m => m.position[2]).sort(),
    st.eventLog.events.map(e => e.occurrenceKey).sort(), '映射位置是 occurrenceKey 不是旧 id');
  assert.equal(eventQuarantine(plan).length, 0, '异发生不隔离');
  const again = await scanSlotForMigration('slot-m', json);
  assert.deepEqual(eventMappings(again).map(m => m.id), maps.map(m => m.id), '同档重扫映射确定性');
}

// —— scan：同键重复落档（三条全同）→ 不双映射，重复条隔离原样保留 ——
{
  const row = { id: 'Edup', turn: 2, at: 1, kind: 'world', summary: '大事', importance: 3, source: 'auto' };
  const plan = await scanSlotForMigration('slot-m', slotJsonOf([{ ...row }, { ...row }, { ...row }]));
  const maps = eventMappings(plan);
  assert.equal(new Set(maps.map(m => m.id)).size, maps.length, '映射身份不重复');
  assert.equal(new Set(maps.map(m => m.position.join('/'))).size, maps.length, '映射位置不重复');
  assert.equal(maps.length + eventQuarantine(plan).length, 3, '三条全有去向：映射或隔离，不丢');
  assert.ok(eventQuarantine(plan).every(q => q.raw && q.raw.summary === '大事'), '隔离条原样保留');
  assert.equal(plan.state.eventLog.events.length, maps.length, '落盘 state 只留已映射条');
}

// —— scan：32 位旧 id 碰撞的两条真事件 → 靠发生键分开映射，别名不声明不连坐 ——
{
  const plan = await scanSlotForMigration('slot-m', slotJsonOf([
    { id: 'Ecollide', turn: 1, at: 1, kind: 'world', summary: '甲事', importance: 2, source: 'auto' },
    { id: 'Ecollide', turn: 2, at: 2, kind: 'world', summary: '乙事', importance: 2, source: 'auto' },
  ]));
  const maps = eventMappings(plan);
  assert.equal(maps.length, 2, 'id 碰撞两条都映射');
  assert.notEqual(maps[0].id, maps[1].id);
  assert.ok(maps.every(m => m.sourceAlias === undefined), '非唯一旧 id 不声明别名');
  assert.equal(eventQuarantine(plan).length, 0, 'id 碰撞不隔离真事件');
}

// —— crisis：同批同简述两名死者 → 两条异键，实体不合并；整批重跑幂等 ——
{
  const st = { messages: [], eventLog: { events: [] } };
  const raw = [
    '[果] {"kind":"death","summary":"当场死亡","entities":["甲"]}',
    '[果] {"kind":"death","summary":"当场死亡","entities":["乙"]}',
  ].join('\n');
  const opts = { ruling: 'costly', declaredCrisis: true, reqId: 'req-1', names: ['阿青'] };
  commitConsequences(st, raw, 5, opts);
  assert.equal(st.eventLog.events.length, 2, '同简述两名死者两条');
  const [a, b] = st.eventLog.events;
  assert.equal(a.occurrenceKey, eventOccurrenceKey(5, 'death', '当场死亡'), '首条默认键兼容跨通道合并');
  assert.equal(b.occurrenceKey, eventOccurrenceKey(5, 'death', '当场死亡', 'crisis:repeat:1'), '第二条确定性 repeat 区分符');
  assert.deepEqual(a.entities, ['甲']);
  assert.deepEqual(b.entities, ['乙'], '实体不跨发生合并');
  commitConsequences(st, raw, 5, opts);
  assert.equal(st.eventLog.events.length, 2, '整批重跑幂等不翻倍');
}

// —— cultivation：同幕突破→跌境→再突破同一境界 → 第二次突破异键落新条 ——
{
  const st = { messages: [], eventLog: { events: [] }, cultivation: { realm: '筑基', realmTier: '', updatedAtTurn: 0 } };
  applyCultivation('结丹', st, 7);
  applyCultivation('筑基', st, 7);
  applyCultivation('结丹', st, 7);
  const breakthroughs = st.eventLog.events.filter(e => e.summary === '境界突破：结丹');
  assert.equal(breakthroughs.length, 2, '同幕第二次突破不被首条吞掉');
  assert.equal(breakthroughs[0].occurrenceKey, eventOccurrenceKey(7, 'world', '境界突破：结丹'), '首条默认键');
  assert.equal(breakthroughs[1].occurrenceKey,
    eventOccurrenceKey(7, 'world', '境界突破：结丹', 'cultivation:repeat:1'), '第二次确定性 repeat 区分符');
  applyCultivation('结丹', st, 7);
  assert.equal(st.eventLog.events.filter(e => e.summary === '境界突破：结丹').length, 2, '同境重报不落新条');
}

// —— timeline：同幕同理由第二次转界 → 异键落新条，首条默认键 ——
{
  const st = newGameState('xianxia');
  st.mechanism = 'time-loop';
  st.phase = 'life';
  st.messages = [];
  st.eventLog = { events: [] };
  commitTimeline(st, '[界] {"move":"anchor","reason":"进入时刻"}', 1);
  commitTimeline(st, '[界] {"move":"restart","reason":"条件已到"}', 2);
  commitTimeline(st, '[界] {"move":"restart","reason":"条件已到"}', 2);
  const transitions = st.eventLog.events.filter(e => e.summary === '局部世界转换：条件已到');
  assert.equal(transitions.length, 2, '同幕第二次转界不被首条吞掉');
  assert.equal(transitions[0].occurrenceKey, eventOccurrenceKey(2, 'world', '局部世界转换：条件已到'), '首条默认键');
  assert.equal(transitions[1].occurrenceKey,
    eventOccurrenceKey(2, 'world', '局部世界转换：条件已到', 'timeline:restart:repeat:1'), '第二次确定性 repeat 区分符');
  assert.equal(st.timeline.iteration, 3, '两次转界轮次照常推进');
}

console.log('migration-occurrence PASS');
