// v1.3.115：砍东方玄幻后，旧存档的题材 id 落回仙侠，别拿空规则跑。
import { expect, test } from 'bun:test';
import { findGenre, getGenre, GENRES, isXianxia } from '../src/wanshi/text/genres';
import { APP_VERSION } from '../src/wanshi/text/versionNotes';

// 1. 版本号是 1.3.121
test('版本号是 1.3.121（APP_VERSION）', () => {
  expect(APP_VERSION).toBe('1.3.132');
});

// 2. 题材总数 31，后宫也是玩法（v1.3.117 后宫从题材里剥离成玩法）
test('题材总数 31，后宫也是玩法', () => {
  expect(Object.keys(GENRES).length).toBe(31);
  expect(Object.hasOwn(GENRES, 'east-xuanhuan')).toBe(false);
});

// 3. 未知题材 id 落回仙侠（旧存档兜底）：getGenre 给整套仙侠规则，不是空壳
test('未知题材 id 落回仙侠（旧存档兜底）', () => {
  const genre = getGenre('east-xuanhuan');
  expect(genre.id).toBe('xianxia');
  expect(genre.label).toBe('仙侠');
  expect(genre.rules).toContain('引气-练气-筑基-金丹-元婴-化神');
  expect(genre.currencies).toContain('下品灵石');
  expect(genre.openings.length).toBeGreaterThan(0);
  // 别的未知 id 也一样落回仙侠
  expect(getGenre('no-such-genre').id).toBe('xianxia');
  expect(getGenre(undefined).id).toBe('xianxia');
});

// 4. findGenre 对未知 id 仍返回 undefined（导入存档时的警告还靠它）
test('findGenre 对未知 id 仍返回 undefined', () => {
  expect(findGenre('east-xuanhuan')).toBeUndefined();
  expect(findGenre('xianxia')?.id).toBe('xianxia');
  expect(isXianxia('east-xuanhuan')).toBe(false);
});

// 5. 仙侠与武侠在选材页一眼能分清：tradeoff 开头就写明身份
test('仙侠 tradeoff 开头写修仙，武侠 tradeoff 开头写江湖（没有修仙）', () => {
  expect(GENRES.xianxia.tradeoff.startsWith('修仙：')).toBe(true);
  expect(GENRES.wuxia.tradeoff.startsWith('江湖（没有修仙）：')).toBe(true);
});

// 6. 仙侠 rules 写死修仙是核心，武侠 rules 正文一个修仙词都没有
test('仙侠 rules 写明修仙世界框架，武侠 rules 正文无修仙词', () => {
  expect(GENRES.xianxia.rules).toContain('仙侠世界有境界（引气→化神）、灵根灵石、寿元上限与飞升传说');
  expect(GENRES.xianxia.rules).toContain('修仙规则约束能力与资源');
  expect(GENRES.xianxia.rules).toContain('不要求每章获得修为、资源或能力进展');
  expect(GENRES.xianxia.rules).not.toContain('每章都要有修仙的进展');
  expect(GENRES.wuxia.rules).toContain('本局的力量只有武功');
  for (const word of ['灵石', '境界', '飞升', '灵根', '仙法', '金丹', '元婴']) {
    expect(GENRES.wuxia.rules).not.toContain(word);
  }
});
