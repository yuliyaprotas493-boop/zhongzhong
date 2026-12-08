import { expect, test } from 'bun:test';
import { LORE_CARDS } from '../src/wanshi/text/loreCards';
import { loreLines } from '../src/wanshi/core/loreContext';
import { accountPromptRequest, requestContext } from '../src/wanshi/core/prompt';
import { budgetRequest, REQUEST_TEXT_LIMIT } from '../src/wanshi/core/requestBudget';
import { newGameState } from '../src/wanshi/types';

const world = () => ({ ...newGameState(), phase: 'life' as const });
const input = (player = '', selectedTitles: string[] = [], previousAssistant = '') => ({ player, selectedTitles, previousAssistant });
const ids = (lines: string[]) => lines.map(line => line.slice(1, line.indexOf('】')));

test('卡片按来源、优先级与 ID 稳定去重，不扫描未选方向或协议块', () => {
  const st = world();
  expect(new Set(LORE_CARDS.map(card => card.id)).size).toBe(7);
  expect(ids(loreLines(st, input('去大城坊市', ['看看灵脉洞府'], '你看到了筑基丹。\n你又去了大城坊市。\n[选] 去升仙大会\n[卷宗] 线索::基础功法'))))
    .toEqual(['city-market', 'spirit-cave', 'foundation-pill']);
  expect(loreLines(st, input('师父说灵石可以用来炼气', [], '[选] 筑基丹\n> 去升仙大会\n[卡片] 大城坊市'))).toEqual([]);
  expect(loreLines(st, input('', [], ['你看到了筑基丹。', '灯火亮了。', '你推门而出。', '你向前走。'].join('\n')))).toEqual([]);
});

test('泛称需同句限定，创角不投卡', () => {
  const st = world();
  expect(loreLines(st, input('问执事试式木牌'))).toEqual([]);
  expect(loreLines(st, input('问执事。试式木牌在哪里？'))).toEqual([]);
  expect(loreLines(st, input('问贡献点', ['回宗门']))).toEqual([]);
  expect(ids(loreLines(st, input('问宗门的贡献点')))).toEqual(['sect-contribution']);
  expect(loreLines(newGameState(), input('问筑基丹'))).toEqual([]);
});

test('工具与保底共用整卡预算，报告命中与裁剪；必备段和玩家授权保留', () => {
  for (const full of [false, true]) {
    const st = world();
    const context = requestContext(st, full, 'A', '', '', [], input('问筑基丹和升仙大会'));
    const keys = context.tiers.map(tier => tier.key);
    expect(keys.indexOf('memoryFacts')).toBeLessThan(keys.indexOf('lore'));
    expect(keys.indexOf('lore')).toBeLessThan(keys.indexOf('chronicle'));
    const budget = (content: string) => budgetRequest({}, context, [{ role: 'user', content }], []);
    const base = budget('继续');
    expect(base.injected.lore).toContain('【foundation-pill】');
    expect(base.injected.lore).toContain('【sect-enrollment】');
    const requiredOnly = budgetRequest({}, { required: context.required, tiers: [] }, [{ role: 'user', content: '' }], []);
    const last = '字'.repeat(REQUEST_TEXT_LIMIT - requiredOnly.total.chars - 12);
    const limited = budget(last);
    expect(limited.injected.lore).toBeUndefined();
    expect(accountPromptRequest(limited.systemText, limited.injected, limited.rejected)?.lore).toEqual({
      matchedIds: ['foundation-pill', 'sect-enrollment'], budgetDroppedIds: ['foundation-pill', 'sect-enrollment'],
    });
    expect(limited.injected.contract).toBe(context.required.contract);
    expect(limited.body.messages.at(-1)).toEqual({ role: 'user', content: last });
  }
});
