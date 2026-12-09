// v1.3.93 第 10 项：模型自查剩余额度工具 get_context_remaining
// （Codex tools/handlers/get_context_remaining.rs 的移植）。
// 验收：提供方未登记时返回 unknown（不编数字）；登记后返回剩余额度数字；
// 工具走现有三字段注册 + 三档曝光（direct、创角/人生两阶段、非修仙局可见）；
// 读工具输出契约（非空字符串）照常过。
import { expect, test } from 'bun:test';
import { execTool, runToolBody, TOOL_DEFINITIONS } from '../src/wanshi/core/tools';
import { toolRegistry, genreTools } from '../src/wanshi/core/kernel/toolRegistry';
import { formatContextRemaining, readContextRemainingTokens, setContextRemainingProvider } from '../src/wanshi/core/kernel/contextRemaining';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { newGameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
const ls = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};
(globalThis as unknown as Record<string, unknown>).localStorage = ls;
(globalThis as unknown as Record<string, unknown>).window = { localStorage: ls };
saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

test('未知返回 unknown：提供方未登记、返回 null、抛错时都不编数字', () => {
  setContextRemainingProvider(null);
  expect(readContextRemainingTokens()).toBeNull();
  expect(formatContextRemaining(null)).toContain('unknown');
  setContextRemainingProvider(() => null);
  expect(readContextRemainingTokens()).toBeNull();
  expect(formatContextRemaining(readContextRemainingTokens())).toContain('unknown');
  setContextRemainingProvider(() => { throw new Error('boom'); });
  expect(readContextRemainingTokens()).toBeNull();
  setContextRemainingProvider(null);
});

test('剩余额度正确：提供方给多少，工具就报多少', () => {
  setContextRemainingProvider(() => 12345);
  expect(readContextRemainingTokens()).toBe(12345);
  expect(formatContextRemaining(12345)).toBe('本轮上下文还剩 12345 token。');
  const st = newGameState();
  const out = runToolBody(st, 'get_context_remaining', {});
  expect(out.invalidOutput).toBe(false);
  expect(out.receipt).toBe('本轮上下文还剩 12345 token。');
  setContextRemainingProvider(null);
});

test('工具经 execTool 可调：有剩余额度报数字，没剩余额度报 unknown', () => {
  const st = newGameState();
  setContextRemainingProvider(() => 6000);
  expect(execTool(st, 'get_context_remaining', {})).toContain('6000');
  setContextRemainingProvider(null);
  expect(execTool(st, 'get_context_remaining', {})).toContain('unknown');
});

test('注册走现有三字段 + 三档曝光：direct、两阶段、非修仙局可见、输出契约非空字符串', () => {
  const reg = toolRegistry.get('get_context_remaining');
  expect(reg).toBeDefined();
  expect(reg!.exposure).toBe('direct');
  expect(reg!.phases).toEqual(['character', 'life']);
  expect(reg!.spec.parameters).toEqual({ type: 'object', properties: {}, required: [] });
  expect(reg!.outputSchema).toEqual({ type: 'string', minLength: 1 });
  expect(genreTools.has('get_context_remaining')).toBe(true);
  expect(toolRegistry.view('wuxia').has('get_context_remaining')).toBe(true);
  expect(TOOL_DEFINITIONS.some(def => def.name === 'get_context_remaining')).toBe(true);
  expect(TOOL_DEFINITIONS.length).toBe(26);
});
