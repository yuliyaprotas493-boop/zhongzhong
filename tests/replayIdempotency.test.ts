import { expect, test } from 'bun:test';
import { ledgerBalance } from '../src/wanshi/core/ledger';
import { migrateState } from '../src/wanshi/core/storage';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { newGameState, type GameState } from '../src/wanshi/types';

const stateLine = '[状] 身体+2 财产-3 心性+4 见识+5 关系-6';
const ledgerLine = '[账] 收 5 :: 工钱';

function settleTurn(state: GameState, content: string) {
  state.messages.push({ role: 'user', content: '继续' });
  const parser = new BlockParser(newCtx(state));
  parser.push(content, true);
  state.messages.push({ role: 'assistant', content });
  parser.commitTx();
}

function replayHistory(state: GameState) {
  return state.messages.flatMap((message, turn) => {
    if (message.role !== 'assistant') return [];
    const context = newCtx(state, turn);
    new BlockParser(context).push(message.content, true);
    return context.blocks.flatMap(block => {
      if (block.type === 'state') return [block.text];
      if (block.type === 'ledger') return [...block.rows];
      return [];
    });
  });
}

function snapshot(state: GameState) {
  return JSON.stringify({ stats: state.stats, lastDeltas: state.lastDeltas, decisions: state.decisions, ledger: state.ledger });
}

test('两次历史回放保持五维、决策和现代账本，同幕独立账块仍分别结算', () => {
  const state = newGameState();
  const tagged = '[账] @pay 收 3 :: 奖金';
  settleTurn(state, [stateLine, stateLine, ledgerLine, ledgerLine, tagged, tagged].join('\n'));
  settleTurn(state, [stateLine, tagged].join('\n'));
  const restored = migrateState(JSON.parse(JSON.stringify(state)));
  expect(restored.stats).toEqual({ health: 66, wealth: 21, mood: 72, wisdom: 45, bond: 12 });
  expect(restored.decisions.map(decision => decision.type)).toEqual(['state', 'state', 'ledger', 'ledger', 'ledger', 'state', 'ledger']);
  expect(restored.ledger?.entries.map(entry => entry.id)).toEqual(['L2:1:#1', 'L2:1:#2', 'L2:1:@pay', 'L2:3:@pay']);
  expect(ledgerBalance(restored.ledger!.entries)['下品灵石']).toBe(16);

  const settled = snapshot(restored);
  const first = replayHistory(restored);
  expect(snapshot(restored)).toBe(settled);
  expect(first).toHaveLength(8);
  expect(replayHistory(restored)).toEqual(first);
  expect(snapshot(restored)).toBe(settled);
});

test('无块标识的已入账旧流水保留，缺失的账块只回填一次', () => {
  const state = newGameState();
  const missing = '[账] 收 2 :: 添补';
  state.messages.push({ role: 'assistant', content: [stateLine, ledgerLine, missing, missing].join('\n') });
  state.stats = { health: 62, wealth: 27, mood: 64, wisdom: 35, bond: 24 };
  state.decisions.push({ type: 'state', text: stateLine.slice(4), at: 1 }, { type: 'ledger', text: ledgerLine.slice(4), at: 2 });
  const oldEntry = { kind: 'income', amount: 5, currency: '下品灵石', desc: '工钱', turn: 0, at: 2, raw: ledgerLine.slice(4) };
  const restored = migrateState(JSON.parse(JSON.stringify({ ...state, ledger: { entries: [oldEntry] } })));
  const first = replayHistory(restored);
  expect(restored.stats).toEqual(state.stats);
  expect(restored.decisions).toEqual(state.decisions);
  const entries = restored.ledger!.entries;
  expect(entries[0]).toEqual(oldEntry);
  expect(entries.slice(1).map(entry => entry.id)).toEqual(['L1:0:#2', 'L1:0:#3']);
  expect(ledgerBalance(entries)['下品灵石']).toBe(9);

  const settled = snapshot(restored);
  expect(replayHistory(restored)).toEqual(first);
  expect(snapshot(restored)).toBe(settled);
  const reloaded = migrateState(JSON.parse(JSON.stringify(restored)));
  expect(replayHistory(reloaded)).toEqual(first);
  expect(snapshot(reloaded)).toBe(settled);
});

test('已有内容哈希的旧账保留原归并口径', () => {
  const state = newGameState();
  const oldEntry = { id: 'L4kf7q7', kind: 'income' as const, amount: 5, currency: '下品灵石', desc: '工钱', turn: 0, at: 2, raw: ledgerLine.slice(4) };
  state.ledger = { entries: [oldEntry] };
  state.messages.push({ role: 'assistant', content: [ledgerLine, ledgerLine].join('\n') });
  const settled = snapshot(state);
  expect(replayHistory(state)).toHaveLength(2);
  expect(replayHistory(state)).toHaveLength(2);
  expect(snapshot(state)).toBe(settled);
});
