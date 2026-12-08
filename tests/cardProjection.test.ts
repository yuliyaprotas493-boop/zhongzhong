import { expect, test } from 'bun:test';
import { appendEvent } from '../src/wanshi/core/eventLog';
import { requestContext } from '../src/wanshi/core/prompt';
import { budgetRequest } from '../src/wanshi/core/requestBudget';
import { execTool } from '../src/wanshi/core/tools';
import { newGameState } from '../src/wanshi/types';

test('事件区只注入三段卡片，按指针精确读取未截断的事件', () => {
  const state = newGameState();
  state.messages.push({ role: 'user', content: '继续' });
  const summary = '青石门重新开启。' + '守门人详录钥匙转交过程'.repeat(15) + '末尾细节。';
  const event = appendEvent(state, { kind: 'world', summary, source: 'ai', turn: 0 }).event!;
  const other = appendEvent(state, { kind: 'world', summary: '另一件事。', source: 'ai', turn: 0 }).event!;
  const context = requestContext(state, false, 'B', event.id, '', []);
  const { injected, systemText } = budgetRequest({}, context, [{ role: 'user', content: '继续' }], []);

  const card = `${event.id}｜消息下标 0 [大事] 青石门重新开启。｜ev_query(${JSON.stringify({ event_id: event.id })})`;
  expect(injected.prefetch.split('\n').slice(1)).toEqual([card]);
  expect(injected.memoryEvents.split('\n')).toContain(card);
  expect(systemText).not.toContain('守门人详录');

  const reply = execTool(state, 'ev_query', { event_id: event.id });
  expect(reply).toContain(summary);
  expect(reply).not.toContain(other.id);
});

test('卷宗索引与读取使用同一册内行号，含交接筛选和旧分隔符', () => {
  const state = newGameState();
  state.phase = 'life';
  const middle = '中段：' + '补充与石门有关的线索'.repeat(8);
  state.chronicle = { 悬钩册: `阶段交接：先核对地图｜\n 首段 \n\n${middle}｜ 次段 \n 尾段` };
  const context = requestContext(state, false, 'A', '', '', []);
  const index = context.tiers.find(tier => tier.key === 'chronicle')!.lines;
  expect(index).toContain('· 【悬钩册】第 2 行｜' + middle.slice(0, 40) + '…');
  expect(execTool(state, 'read_chronicle', { book: '悬钩册', line_from: 2, line_to: 3 }))
    .toBe(`【悬钩册】第 2–3 行\n${middle}\n次段`);
  for (const range of [{}, { line_from: 3, line_to: 2 }, { line_from: 1, line_to: 5 }]) {
    expect(execTool(state, 'read_chronicle', { book: '悬钩册', ...range })).toContain('共 4 行');
    expect(execTool(state, 'read_chronicle', { book: '悬钩册', ...range })).not.toContain(middle);
  }
});

test('待确认冲突全文作为必备上下文，超出召回冲突条数仍保留', () => {
  const state = newGameState();
  for (let index = 0; index < 14; index++) {
    const name = `灵剑${index}`;
    appendEvent(state, { kind: 'item_transfer', summary: `玩家重新持有${name}。已确认账据${index}。`, entities: [name], turn: 1, source: 'auto', importance: 3 });
    appendEvent(state, { kind: 'item_transfer', summary: `${name}已碎裂。待核对账据${index}。`, entities: [name], turn: 2, source: 'ai', importance: 1 });
  }
  const pending = execTool(state, 'ev_conflict').split('\n').filter(line => line.includes('待确认事件'));
  expect(pending).toHaveLength(14);
  for (const full of [false, true]) {
    const context = requestContext(state, full, 'A', '', '', []);
    const { injected } = budgetRequest({}, context, [{ role: 'user', content: '继续' }], []);
    expect(injected.pendingConflicts.split('\n').slice(1)).toEqual(pending);
  }
});
