import { expect, test } from 'bun:test';
import { requestContext } from '../src/wanshi/core/prompt';
import { powerLines, realmPower } from '../src/wanshi/core/powerTable';
import { newGameState, type GameState } from '../src/wanshi/types';

function life(): GameState {
  const st = newGameState();
  st.phase = 'life';
  st.character = { 姓名: '阿元' };
  st.cultivation = { realm: '炼气', realmTier: '九层', updatedAtTurn: 0 };
  return st;
}

test('战力映射覆盖正典阶梯，大境界之间拉开差距', () => {
  expect(realmPower('凡人')?.value).toBe(1);
  expect(realmPower('炼气')?.value).toBe(10);
  expect(realmPower('筑基')?.value).toBe(100);
  expect(realmPower('结丹')?.value).toBe(1000);
  expect(realmPower('元婴')?.value).toBe(10000);
  expect(realmPower('化神')?.value).toBe(100000);
  expect(realmPower('炼气', '九层')?.value).toBeGreaterThan(realmPower('炼气', '一层')?.value ?? 0);
  expect(realmPower('筑基', '初期')?.value).toBeGreaterThan(realmPower('炼气', '十三层')?.value ?? 0);
  expect(realmPower('炼气', '九层')?.label).toBe('炼气·九层');
  expect(realmPower('未知境界')).toBeUndefined();
});

test('只在打斗或突破相关时出现，不写回状态', () => {
  const st = life();
  const idle = { player: '继续赶路', selectedTitles: [], previousAssistant: '' };
  expect(powerLines(st, idle)).toEqual([]);
  const snapshot = JSON.stringify(st);
  expect(powerLines(st, { ...idle, player: '与他比试一场' })).toEqual(['主角：炼气·九层，参考值 17']);
  expect(JSON.stringify(st)).toBe(snapshot);
  st.phase = 'character';
  expect(powerLines(st, { ...idle, player: '与他比试一场' })).toEqual([]);
});

test('突破目标与比对人物只在相关时带入', () => {
  const st = life();
  st.cultivation = { realm: '炼气', realmTier: '九层', updatedAtTurn: 0, breakthrough: { target: '筑基', note: '', turn: 0 } };
  expect(powerLines(st, { player: '准备突破', selectedTitles: [], previousAssistant: '' })).toEqual([
    '主角：炼气·九层，参考值 17', '已记突破目标：筑基，参考值 100',
  ]);
  st.tujian = { ladders: {}, entries: {
    赵继安: { name: '赵继安', kind: '人物', grade: '筑基·中期', desc: '' },
  } };
  expect(powerLines(st, { player: '与赵继安斗法', selectedTitles: [], previousAssistant: '' })).toEqual([
    '主角：炼气·九层，参考值 17', '比对人物（赵继安）：筑基·中期，参考值 133',
  ]);
});

test('战力档进请求、预算 240，只在相关时注入', () => {
  const st = life();
  const tiers = (player: string) =>
    requestContext(st, false, 'A', '', '', [], { player, selectedTitles: [], previousAssistant: '' }).tiers;
  expect(tiers('继续赶路').find(tier => tier.key === 'power')?.lines).toEqual([]);
  const hit = tiers('与他比试一场').find(tier => tier.key === 'power');
  expect(hit?.max).toBe(240);
  expect(hit?.lines).toEqual(['主角：炼气·九层，参考值 17']);
  const keys = tiers('与他比试一场').map(tier => tier.key);
  expect(keys.indexOf('anchor')).toBeLessThan(keys.indexOf('power'));
  expect(keys.indexOf('power')).toBeLessThan(keys.indexOf('registeredWorld'));
});
