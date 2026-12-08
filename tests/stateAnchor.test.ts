import { expect, test } from 'bun:test';
import { buildUserContext, requestContext } from '../src/wanshi/core/prompt';
import { budgetRequest, REQUEST_TEXT_LIMIT } from '../src/wanshi/core/requestBudget';
import { newGameState } from '../src/wanshi/types';

test('锚点只读取已登记状态，不写回档案或历史', () => {
  const st = newGameState();
  st.phase = 'life';
  const read = () => requestContext(st, false, 'A', '', '', []).tiers.find(tier => tier.key === 'anchor')?.lines;
  expect(read()).toEqual([]);
  st.character = { 姓名: '张三', 目标: '未核实内容' };
  st.cultivation = { realm: '炼气', realmTier: '九层', updatedAtTurn: 0 };
  const snapshot = JSON.stringify(st);
  expect(read()).toEqual(['姓名：张三｜境界：炼气·九层']);
  expect(buildUserContext('继续', st)).not.toContain('炼气');
  expect(JSON.stringify(st)).toBe(snapshot);
});

test('核对交接目标、标明冲突；结构化突破目标另作标识', () => {
  const st = newGameState();
  st.phase = 'life';
  const first = '阶段交接：已确认目标：寻修炼地；持续授权及停点：只问路';
  const second = '阶段交接：已确认目标：返乡；持续授权及停点：只备行李';
  const read = () => requestContext(st, true, 'A', '', '', []).tiers.find(tier => tier.key === 'anchor')?.lines;
  st.chronicle.悬钩册 = first;
  expect(read()).toEqual([]);
  st.messages.push({ role: 'assistant', content: `[卷宗] 悬钩册 :: ${first}` });
  expect(read()).toEqual(['已确认目标：寻修炼地']);
  st.chronicle.悬钩册 = `${first}｜${second}`;
  st.messages.push({ role: 'assistant', content: `[卷宗] 悬钩册 :: ${second}` });
  expect(read()).toEqual(['目标：待查（记录冲突）']);
  st.chronicle.悬钩册 = '';
  st.cultivation = { realm: '炼气', updatedAtTurn: 0, breakthrough: { target: '筑基', note: '', turn: 0 } };
  expect(read()).toEqual(['境界：炼气｜突破目标：筑基']);
});

test('锚点排在证据之后和低优先资料之前，授权预算吃紧时整条让位', () => {
  const st = newGameState();
  st.phase = 'life';
  st.cultivation = { realm: '炼气', realmTier: '九层', updatedAtTurn: 0 };
  const context = requestContext(st, false, 'A', '', '', []);
  const keys = context.tiers.map(tier => tier.key);
  expect(keys.indexOf('memoryFacts')).toBeLessThan(keys.indexOf('anchor'));
  expect(keys.indexOf('anchor')).toBeLessThan(keys.indexOf('chronicle'));
  const budget = (content: string) => budgetRequest({}, context, [{ role: 'user', content }], []);
  const base = budget('继续');
  expect(base.injected.anchor).toContain('炼气·九层');
  const requiredOnly = budgetRequest({}, { required: context.required, tiers: [] }, [{ role: 'user', content: '' }], []);
  const last = '字'.repeat(REQUEST_TEXT_LIMIT - requiredOnly.total.chars - 12);
  const limited = budget(last);
  expect(limited.rejected.anchor).toEqual(['境界：炼气·九层']);
  expect(limited.injected.contract).toBe(context.required.contract);
  expect(limited.body.messages.at(-1)).toEqual({ role: 'user', content: last });
});
