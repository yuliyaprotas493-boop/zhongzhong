import { expect, test } from 'bun:test';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { newGameState } from '../src/wanshi/types';

function parseChoices(content: string) {
  const state = newGameState();
  state.messages.push({ role: 'user', content: '继续' });
  const ctx = newCtx(state);
  const parser = new BlockParser(ctx);
  parser.push(content, true);
  parser.commitTx();
  const block = ctx.blocks.find(b => b.type === 'choices') as { items: { title: string; detail: string; tone: string }[] } | undefined;
  return block?.items ?? [];
}

test('[选] 用破折号代替 :: 时，标题与说明照样拆开，按钮不再整段挤在一起', () => {
  const items = parseChoices('[选] 让出名额重抽，并请蒲映共同盯着核验——失去现有名额，重抽胜负未定；公开核验有助于双方看清存根');
  expect(items).toHaveLength(1);
  expect(items[0].title).toBe('让出名额重抽，并请蒲映共同盯着核验');
  expect(items[0].detail).toBe('失去现有名额，重抽胜负未定；公开核验有助于双方看清存根');
});

test('[选] 正常 :: 写法不受影响', () => {
  const items = parseChoices('[选] 认下分派 :: 保住入道机会 :: warm');
  expect(items).toHaveLength(1);
  expect(items[0].title).toBe('认下分派');
  expect(items[0].detail).toBe('保住入道机会');
  expect(items[0].tone).toBe('warm');
});
