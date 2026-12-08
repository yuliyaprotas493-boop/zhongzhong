import { expect, test } from 'bun:test';
import { checkDirectorCompliance, type DirectorComplianceInput } from '../src/wanshi/core/directorCompliance';
import { auditDirectorTurn } from '../src/wanshi/core/directorLog';
import { BlockParser, newCtx, readNarrativeBlocks } from '../src/wanshi/protocol/parser';
import { DIRECTOR_LOG_KEY, KEY } from '../src/wanshi/text/storageKeys';
import { newGameState } from '../src/wanshi/types';

const rupture = '沈青与陆明断绝了师徒关系。';
const recollection = '三年前那件新衣、那碗蜜饯粥，沈青都记得。';
const characterCores = { 沈青: { known: { experiences: ['在渡口替陆明挡了一刀'] } }, 陆明: {} };

function parse(raw: string) {
  const context = newCtx({ ...newGameState(), phase: 'life' });
  new BlockParser(context).push(raw, true);
  return context.blocks;
}

function check(raw: string, cores: DirectorComplianceInput['characterCores'] = characterCores) {
  return checkDirectorCompliance({ raw, narrative: readNarrativeBlocks(raw), blocks: parse(raw), characterCores: cores })
    .find(result => result.id === 'settlement-counting');
}

test.each([
  `${recollection}\n${rupture}`,
  `沈青提起三年前那件新衣，随后与陆明一刀两断。`,
  `沈青开口：“去年是我在渡口背你回来的。”随后，${rupture}`,
  '沈青走出山门，陆明朝另一条路走了。',
  '沈青说：“你忘恩负义。\n从今往后你再也不是我的弟子。”他放下茶杯。',
  '沈青问：「此后我们恩断义绝？」陆明没有应声。',
  '沈青想，如果陆明再来，二人就一刀两断。',
  '沈青并未与陆明断绝师徒关系。',
  '商队断绝了敌营的粮草供应。',
])('具体往事、引语及不明确的决裂均通过：%s', raw => {
  expect(check(raw)?.status).toBe('passed');
});

test('正文复述内核里的具体经历时，无需再写一遍时间', () => {
  const raw = `沈青在渡口替陆明挡了一刀。${rupture}`;
  expect(check(raw)?.status).toBe('passed');
  expect(check(raw, {})?.status).toBe('failed');
});

test.each([
  ['“你忘恩负义。”沈青合上门。', rupture, ''],
  ['从前他自认对陆明很好。', rupture, ''],
  ['', rupture, recollection],
  ['', '从今往后沈青和陆明再也不是师徒。', ''],
])('空泛指责或拍板后的回忆无法替代先数账，记录原句', (before, sentence, after) => {
  const result = check(`${before}${sentence}${after}`);
  expect(result).toMatchObject({ status: 'failed', evidence: sentence });
  expect(result?.reason).toInclude('沈青、陆明');
  expect(result?.reason).toInclude(sentence);
  expect(result?.reason).toInclude('拍板前未数具体往事');
});

test('观察审计记录数账失败且不触发 wouldBlock', () => {
  const values = new Map([[KEY.saves, 'saved-game']]);
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  const raw = `${rupture}\n${Array.from({ length: 5 }, (_, index) =>
    `[选] 方向${index + 1} :: 代价 :: steady`).join('\n')}`;
  const blocks = parse(raw);
  const original = JSON.stringify(blocks);
  auditDirectorTurn({ turnId: 'settlement', raw, blocks, characterCores: () => characterCores }, storage);
  const [entry] = JSON.parse(values.get(DIRECTOR_LOG_KEY)!);
  expect(entry.wouldBlock).toBe(false);
  expect(entry.checks).toContainEqual(expect.objectContaining({ id: 'settlement-counting', status: 'failed', evidence: rupture }));
  expect(values.get(KEY.saves)).toBe('saved-game');
  expect(JSON.stringify(blocks)).toBe(original);
});
