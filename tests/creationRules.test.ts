// 创角格式块（v1.3.26）：只在创角轮发给模型，人生轮一字不花。
import { expect, test } from 'bun:test';
import { CREATION_RULES } from '../src/wanshi/text/creationRules';
import { buildSystemPrompt, requestContext } from '../src/wanshi/core/prompt';
import { newGameState } from '../src/wanshi/types';

test('创角格式块写清四件事：原名、选项格式、滑块范围、适配表单行', () => {
  expect(CREATION_RULES).toContain('创角字段沿用题材原名');
  expect(CREATION_RULES).toContain('[单选] 字段名 :: 选项A|选项B');
  expect(CREATION_RULES).toContain('不用 `*` 列表');
  expect(CREATION_RULES).toContain('`[滑块]` 写明 最小|最大|步长|默认值');
  expect(CREATION_RULES).toContain('默认值依[主角起点]（少年约16）');
  expect(CREATION_RULES).toContain('[卷宗] 适配表 :: 题材：');
  expect(CREATION_RULES).toContain('不用Markdown表格');
  expect(CREATION_RULES).toContain('[定] 落笔定命');
});

test('修仙创角轮拿到创角格式，人生轮拿不到', () => {
  const creating = newGameState();
  creating.phase = 'character';
  expect(buildSystemPrompt(creating, [])).toContain('# 创角格式');
  const living = newGameState();
  living.phase = 'life';
  expect(buildSystemPrompt(living, [])).not.toContain('# 创角格式');
});

test('非修仙创角轮也拿到创角格式，人生轮拿不到', () => {
  const creating = newGameState('wuxia');
  creating.phase = 'character';
  expect(requestContext(creating, false, 'A', '', '', []).required.creation).toContain('# 创角格式');
  const living = newGameState('wuxia');
  living.phase = 'life';
  expect(requestContext(living, false, 'A', '', '', []).required.creation).toBe('');
});
