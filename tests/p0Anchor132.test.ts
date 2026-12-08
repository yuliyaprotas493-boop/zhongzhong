// v1.3.132 P0 修复（绽 2026-12-06 18:31 定）：首轮事实锚定、交易方向校验、沉默不构成授权。
import { expect, test } from 'bun:test';
import { buildFactAnchor } from '../src/wanshi/core/factAnchor';
import { isObservationOnlyInput, OBSERVATION_GUARD_TEXT } from '../src/wanshi/core/observationGuard';
import { ABLATION_PRESETS } from '../src/wanshi/core/ablation';
import { requestContext } from '../src/wanshi/core/prompt';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { newGameState, type GameState } from '../src/wanshi/types';

function zhangfeiState(): GameState {
  const st = newGameState();
  st.genre = 'xianxia';
  st.phase = 'life';
  st.character = { 姓名: '张飞', 性别: '男', 年龄: '二十', 灵根: '火灵根', 天赋: '过目不忘', 出身: '凡俗入道' };
  st.identityDraw = '外门杂役';
  st.cultivation = { realm: '炼气', realmTier: '一层', ageYears: 20, updatedAtTurn: 1 };
  st.ledger = { entries: [{ id: 'L2:1:@1', kind: 'income', amount: 3, currency: '下品灵石', desc: '二叔给的', turn: 1, at: 0, raw: '@1 收 3 下品灵石 :: 二叔给的' }] };
  st.dash = {
    items: [{ name: '包裹', qty: 1, desc: '二叔给的包裹' }],
    people: [{ name: '二叔', role: '二叔', val: 0, note: '' }],
  };
  return st;
}

function parse(st: GameState, text: string, turn?: number) {
  const ctx = newCtx(st, turn);
  const parser = new BlockParser(ctx);
  parser.push(text.slice(0, 9));
  parser.push(text.slice(9), true);
  parser.commitTx();
  return ctx.blocks.flatMap(block => block.type === 'ledger' ? block.rows : []);
}

// —— 事实锚点：只列程序已存的事实，不知道的写“未知” ——
test('事实锚点：主角、身份、境界、资产、持有物、人物全从存档里取，不编', () => {
  const anchor = buildFactAnchor(zhangfeiState());
  expect(anchor).toContain('主角：张飞，男，二十，火灵根，过目不忘，凡俗入道；抽定身份：外门杂役');
  expect(anchor).toContain('境界：炼气一层');
  expect(anchor).toContain('资产：下品灵石：余额 3；欠账 0');
  expect(anchor).toContain('持有物：包裹×1');
  expect(anchor).toContain('已登记人物：二叔（二叔）');
  expect(anchor).toContain('位置：未知（按本轮正文实际地点写，不编）');
  expect(anchor).toContain('不许补造');
});

test('事实锚点：空档只写未知，不编数；创角阶段不锚', () => {
  const st = newGameState();
  st.genre = 'xianxia';
  st.phase = 'life';
  const anchor = buildFactAnchor(st);
  expect(anchor).toContain('主角：未知');
  expect(anchor).toContain('境界：未记录');
  expect(anchor).toContain('资产：未知（结构账无明确收入，不编数）');
  expect(anchor).toContain('持有物：未登记');
  expect(anchor).toContain('已登记人物：未登记');
  const creating = newGameState();
  creating.phase = 'character';
  expect(buildFactAnchor(creating)).toBe('');
});

// —— 沉默/观察守卫：确定性判定，宁可漏判不误判 ——
test('沉默守卫：只看、没说话触发；问话、递信、行动不触发', () => {
  expect(isObservationOnlyInput('张飞只看了一眼老赵，没说话。')).toBe(true);
  expect(isObservationOnlyInput('张飞站在山门前，等着。')).toBe(true);
  expect(isObservationOnlyInput('张飞看着二叔，当面问他灵石去哪了。')).toBe(false);
  expect(isObservationOnlyInput('张飞把信递过去，请老赵一定帮忙带到。')).toBe(false);
  expect(isObservationOnlyInput('第二天一早，张飞醒来。')).toBe(false);
  expect(isObservationOnlyInput('张飞等着老赵回话。')).toBe(true);
  expect(isObservationOnlyInput('')).toBe(false);
  expect(OBSERVATION_GUARD_TEXT).toContain('未授权任何新行动');
});

// —— 交易方向：依据开头的买卖动词与记账方向矛盾时进待核对，不入账 ——
test('交易方向：卖出记支出、买入记收入，都进待核对，不入账', () => {
  const st = zhangfeiState();
  const rows = parse(st, '[账] @1 支 8 下品灵石 :: 卖灵药给贺四\n[账] @2 收 3 下品灵石 :: 买止痛药');
  expect(rows.every(row => row.includes('待核对：账目方向与交易依据矛盾'))).toBe(true);
  expect(st.ledger?.pending?.map(entry => entry.reason)).toEqual([
    '账目方向与交易依据矛盾：依据写的是卖出，记的却是支出',
    '账目方向与交易依据矛盾：依据写的是买入，记的却是收入',
  ]);
  expect(st.ledger?.entries).toHaveLength(1); // 原有 3 块未动，矛盾的两笔都没入账
});

test('交易方向：卖出记收、买入记支正常入账；对方作主语的“付”不误判', () => {
  const st = zhangfeiState();
  const rows = parse(st, '[账] @1 收 8 下品灵石 :: 卖灵药给贺四，贺四付八块\n[账] @2 支 3 下品灵石 :: 付给贺四买药钱');
  expect(rows.every(row => !row.includes('待核对'))).toBe(true);
  expect(st.ledger?.entries.map(entry => entry.amount)).toEqual([3, 8, 3]);
});

// —— 接线：requestContext 里锚点与守卫按开关与输入走 ——
test('接线：默认开锚点；E0 关锚点；沉默输入加守卫，普通输入不加', () => {
  const st = zhangfeiState();
  const focus = '张飞只看了一眼老赵，没说话。';
  const def = requestContext(st, false, 'A', focus, '', [], undefined, undefined, undefined, undefined, 'off', undefined, focus);
  expect(def.required.factAnchor).toContain('主角：张飞，男，二十，火灵根');
  expect(def.required.factAnchor).toContain('资产：下品灵石：余额 3');
  expect(def.required.authGuard).toBe(OBSERVATION_GUARD_TEXT);
  const e0 = requestContext(st, false, 'A', focus, '', [], undefined, undefined, undefined, undefined, 'off', ABLATION_PRESETS.E0, focus);
  expect(e0.required.factAnchor).toBe('');
  expect(e0.required.authGuard).toBe(''); // 绽 2026-12-06 19:05：E0–E5 不混入 E6 修复，守卫只在 factAnchor 开时出现
  const e6 = requestContext(st, false, 'A', focus, '', [], undefined, undefined, undefined, undefined, 'off', ABLATION_PRESETS.E6, focus);
  expect(e6.required.factAnchor).toContain('主角：张飞');
  const normal = requestContext(st, false, 'A', '张飞把信递过去，请老赵一定帮忙带到。', '', [], undefined, undefined, undefined, undefined, 'off', undefined, '张飞把信递过去，请老赵一定帮忙带到。');
  expect(normal.required.authGuard).toBe('');
});
