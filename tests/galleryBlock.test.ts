import { expect, test } from 'bun:test';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { newGameState } from '../src/wanshi/types';

function parseGallery(content: string) {
  const state = newGameState();
  state.messages.push({ role: 'user', content: '继续' });
  const ctx = newCtx(state);
  const parser = new BlockParser(ctx);
  parser.push(content, true);
  parser.commitTx();
  return ctx.blocks.find(b => b.type === 'gallery') as { names: string[] } | undefined;
}

test('[图集] 一行多个条目名按顿号/逗号拆开，纯展示不写状态', () => {
  const block = parseGallery('[图集] 青玉佩、张飞，玄微真人');
  expect(block?.names).toEqual(['青玉佩', '张飞', '玄微真人']);
});

test('[图集] 空名单不产生块', () => {
  expect(parseGallery('[图集] ')).toBeUndefined();
});
