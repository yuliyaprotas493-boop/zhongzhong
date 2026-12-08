// v1.3.117：世界和玩法分开选。
// 题材就是世界（世界观），只留世界；无限流、快穿、时间循环、穿越、重生、系统不是世界，
// 是故事在世界里怎么走的玩法，从题材里剥离出来，单独选。先选一个世界（必须），
// 再选一个玩法（可选，不选就是在那个世界里按正常路子走）。世界要完整，玩法是玩法，
// 两个不混在一起。绽 2026-12-05 22:25 选 A（世界和玩法分开选）。
import { expect, test } from 'bun:test';
import { requestContext } from '../src/wanshi/core/prompt';
import { migrateState } from '../src/wanshi/core/storage';
import { findGenre, GENRES, genreGroups } from '../src/wanshi/text/genres';
import { MECHANISMS, MECHANISM_ORDER, getMechanism, mechanismRules } from '../src/wanshi/text/mechanisms';
import { getIdentityPool } from '../src/wanshi/text/identityPools';
import { newGameState } from '../src/wanshi/types';
import { APP_VERSION } from '../src/wanshi/text/versionNotes';

// 0. 版本号是 1.3.121
test('版本号是 1.3.121（APP_VERSION）', () => {
  expect(APP_VERSION).toBe('1.3.132');
});

test('玩法已从题材里剥离：7 个机制 id 找不到，题材只剩 31 个世界', () => {
  for (const id of ['infinite', 'transmigration', 'time-loop', 'time-travel', 'rebirth', 'system', 'harem'] as const) {
    expect(findGenre(id)).toBeUndefined();
    expect(Object.hasOwn(GENRES, id)).toBe(false);
  }
  expect(Object.keys(GENRES)).toHaveLength(31);
  expect(genreGroups('').some(group => group.label === '特殊叙事')).toBe(false);
});

test('玩法是单独的列表：7 个玩法齐全，每个都有规则', () => {
  expect(MECHANISM_ORDER).toEqual(['infinite', 'transmigration', 'time-loop', 'time-travel', 'rebirth', 'system', 'harem']);
  expect(Object.keys(MECHANISMS)).toHaveLength(7);
  const labels = MECHANISM_ORDER.map(id => MECHANISMS[id].label);
  expect(labels).toEqual(['无限流', '快穿', '时间循环', '穿越', '重生', '系统', '后宫']);
  for (const id of MECHANISM_ORDER) {
    const mechanism = MECHANISMS[id];
    expect(mechanism.description.length).toBeGreaterThan(0);
    expect(mechanism.rules.length).toBeGreaterThan(0);
    // 玩法只写结构、不写世界：规则里不出现具体世界的名字（穿越规则里“换成古代、仙侠、科幻、末世，这条都要成立”是跨世界断言，不是绑死某个世界，先去掉再查）
    const rulesWithoutUniversality = mechanism.rules.replace('换成古代、仙侠、科幻、末世，这条都要成立', '');
    expect(rulesWithoutUniversality).not.toContain('仙侠');
    expect(rulesWithoutUniversality).not.toContain('武侠');
  }
  expect(getMechanism('rebirth')?.label).toBe('重生');
  expect(getMechanism('harem')?.label).toBe('后宫');
  expect(getMechanism('no-such-mechanism')).toBeUndefined();
  expect(getMechanism(undefined)).toBeUndefined();
});

test('新局：世界和玩法分开存，不选玩法就是 undefined', () => {
  const plain = newGameState('xianxia');
  expect(plain.genre).toBe('xianxia');
  expect(plain.mechanism).toBeUndefined();
  const withMechanism = newGameState('xianxia', 'rebirth');
  expect(withMechanism.genre).toBe('xianxia');
  expect(withMechanism.mechanism).toBe('rebirth');
});

test('旧存档迁移：旧机制题材拆回世界 + 玩法，旧预设题材也一样', () => {
  // 旧机制题材：世界落回默认仙侠，玩法保留
  for (const [genre, mechanism] of [
    ['infinite', 'infinite'],
    ['transmigration', 'transmigration'],
    ['time-loop', 'time-loop'],
    ['time-travel', 'time-travel'],
    ['rebirth', 'rebirth'],
    ['system', 'system'],
  ] as const) {
    const state = { ...newGameState(), genre } as ReturnType<typeof newGameState>;
    migrateState(state);
    expect(state.genre).toBe('xianxia');
    expect(state.mechanism).toBe(mechanism);
  }
  // 旧预设题材：本来就是“世界 + 玩法”的组合，拆回两样
  const travel = { ...newGameState(), genre: 'history-court-drama' } as ReturnType<typeof newGameState>;
  travel.genre = 'preset-history-travel';
  migrateState(travel);
  expect(travel.genre).toBe('history-court-drama');
  expect(travel.mechanism).toBe('time-travel');
  const farm = { ...newGameState(), genre: 'history-farming' } as ReturnType<typeof newGameState>;
  farm.genre = 'preset-farm-management';
  migrateState(farm);
  expect(farm.genre).toBe('history-farming');
  expect(farm.mechanism).toBe('system');
  // 旧后宫题材：后宫是玩法，世界落回架空王朝（有朝堂有宫廷），玩法保留
  const palace = { ...newGameState(), genre: 'xianxia' } as ReturnType<typeof newGameState>;
  palace.genre = 'palace';
  migrateState(palace);
  expect(palace.genre).toBe('history-imagined-dynasty');
  expect(palace.mechanism).toBe('harem');
  // 底已删的年代重生不动
  const rebirth = { ...newGameState(), genre: 'xianxia' } as ReturnType<typeof newGameState>;
  rebirth.genre = 'preset-era-rebirth';
  migrateState(rebirth);
  expect(rebirth.genre).toBe('preset-era-rebirth');
  expect(rebirth.mechanism).toBeUndefined();
});

test('后宫玩法有身份池：入宫身份跟着玩法走，不跟着世界走', () => {
  // 玩法身份池：只有后宫玩法有（入宫身份），其余玩法没有，身份由世界定。
  expect(getIdentityPool('xianxia', 'harem')).toEqual({ field: '入宫身份', options: ['嫔', '宫女', '太监', '侍卫'] });
  expect(getIdentityPool('history-imagined-dynasty', 'harem')).toEqual({ field: '入宫身份', options: ['嫔', '宫女', '太监', '侍卫'] });
  // 没选后宫玩法，世界自己的池子照旧；后宫题材已不在题材列表里
  expect(getIdentityPool('xianxia')).toEqual({ field: '出身', options: ['宗门嫡传', '世家旁系', '散修', '凡俗入道'] });
  expect(getIdentityPool('palace')).toBeUndefined();
  expect(getIdentityPool(undefined, 'harem')).toEqual({ field: '入宫身份', options: ['嫔', '宫女', '太监', '侍卫'] });
  expect(getIdentityPool(undefined, 'rebirth')).toBeUndefined();
});

test('每轮上下文：选了玩法就有 mechanism tier，没选就没有', () => {
  const plain = { ...newGameState('xianxia'), phase: 'life' as const };
  const plainContext = requestContext(plain, false, 'A', '', '', []);
  expect(plainContext.tiers.find(item => item.key === 'mechanism')?.lines).toEqual([]);
  const withMechanism = { ...newGameState('xianxia', 'rebirth'), phase: 'life' as const };
  const context = requestContext(withMechanism, false, 'A', '', '', []);
  const tier = context.tiers.find(item => item.key === 'mechanism');
  expect(tier).toBeDefined();
  expect(tier!.lines.join('\n')).toContain('带着已写完的前半生重写后半生');
  expect(mechanismRules('rebirth')).toContain('带着已写完的前半生重写后半生');
  expect(mechanismRules(undefined)).toBe('');
  expect(mechanismRules('no-such-mechanism')).toBe('');
});
