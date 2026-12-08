import { expect, test } from 'bun:test';
import { requestContext } from '../src/wanshi/core/prompt';
import { budgetRequest } from '../src/wanshi/core/requestBudget';
import { execTool } from '../src/wanshi/core/tools';
import { kindToCategory, peekTujian, TUJIAN_CATEGORIES } from '../src/wanshi/core/tujian';
import { scanProse } from '../src/wanshi/protocol/tujianScan';
import { newGameState } from '../src/wanshi/types';

const entries = [
  { kind: '宗门', name: '听潮宗', aliases: ['听潮一脉'], desc: '以潮声磨剑的宗门。末句不回流。' },
  { kind: '地点', name: '白苇渡', aliases: ['旧苇津'], desc: '山北的{渡口|#a9a59b}。' },
  { kind: '功法', name: '照影诀', aliases: ['照影心诀'], desc: '借水面倒影调息。' },
];

function registerWorld() {
  const state = newGameState();
  for (const category of ['宗门', '地点', '物品']) {
    expect(execTool(state, 'tj_upsert_ladder', { category, name: '凡品', rank: 1, color: '#a9a59b' })).toStartWith('已立档位');
  }
  for (const entry of entries) {
    expect(execTool(state, 'tj_upsert_entry', { ...entry, grade: '凡品' })).toStartWith(`已注册：${entry.name}`);
  }
  return state;
}

test('宗门与地点各在本架立档，功法仍归物品架', () => {
  const registry = peekTujian(registerWorld());
  const shelves = TUJIAN_CATEGORIES.map(category => Object.values(registry.entries)
    .filter(entry => kindToCategory(entry.kind) === category).map(entry => entry.name));
  expect(shelves[TUJIAN_CATEGORIES.indexOf('宗门')]).toEqual(['听潮宗']);
  expect(shelves[TUJIAN_CATEGORIES.indexOf('地点')]).toEqual(['白苇渡']);
  expect(shelves[TUJIAN_CATEGORIES.indexOf('物品')]).toEqual(['照影诀']);
  expect(shelves[TUJIAN_CATEGORIES.indexOf('其他')]).toEqual([]);
});

test('三类别名在正文命中同一登记条目', () => {
  const registry = peekTujian(registerWorld());
  const hits = scanProse('听潮一脉的弟子到了旧苇津，坐下运起照影心诀。', registry).filter(segment => segment.entry);
  expect(hits.map(segment => segment.t)).toEqual(entries.flatMap(entry => entry.aliases));
  hits.forEach((segment, index) => expect(segment.entry).toBe(registry.entries[entries[index].name]));
});

test('普通请求和无工具请求都注入图鉴正名、别名和首句介绍，且不写回状态', () => {
  const state = registerWorld();
  state.phase = 'life';
  state.chronicle.世界账 = '未登记宗门：纸上宗';
  execTool(state, 'tj_upsert_entry', { kind: '材料', name: '青藤', grade: '凡品', desc: '普通药材。' });
  const snapshot = JSON.stringify(state);
  for (const [full, workflow] of [[false, 'A'], [false, 'B'], [true, 'A']] as const) {
    const context = requestContext(state, full, workflow, '继续', '', []);
    const { injected, body } = budgetRequest({}, context, [{ role: 'user', content: '继续' }], []);
    const section = injected.registeredWorld;
    expect(body.messages[0]).toEqual({ role: 'system', content: expect.stringContaining(section) });
    expect(section.split('\n').slice(1)).toEqual([
      '【宗门】听潮宗（别名：听潮一脉）：以潮声磨剑的宗门。',
      '【地点】白苇渡（别名：旧苇津）：山北的渡口。',
      '【功法】照影诀（别名：照影心诀）：借水面倒影调息。',
    ]);
  }
  expect(JSON.stringify(state)).toBe(snapshot);
});
