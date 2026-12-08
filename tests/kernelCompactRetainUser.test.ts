// v1.3.92 第 8 项：压缩时最近用户消息原样保留（按 Codex compact.rs:build_compacted_history_with_limit 搬）。
// 验收：最近用户消息原样留在摘要后、按原顺序；多条从新到旧按预算留；
// 超预算只留文本部分（留头尾 + 截断标记，标不完整）；预算为 0 不留；非文本内容不克隆。
import { expect, test } from 'bun:test';
import { budgetRequest, measureText } from '../src/wanshi/core/requestBudget';
import {
  COMPACTION_SUMMARY_PREFIX,
  COMPACT_USER_MESSAGE_MAX_TOKENS,
  selectRetainedUserMessages,
  truncateUserTextToTokens,
  tryCompactHistory,
} from '../src/wanshi/core/kernel/compaction';

const LONG = '很长的一段旧剧情，沈衡在山门前与守门人对峙。'.repeat(120);
const STANCE = '\n[状] 身体:+1';

function historyWithUserMessages(): object[] {
  return [
    { role: 'user', content: '第一轮：去山门' },
    { role: 'assistant', content: LONG + STANCE },
    { role: 'user', content: '第二轮：跟上去看看' },
    { role: 'assistant', content: LONG + STANCE },
    { role: 'user', content: '第三轮：先问价' },
    { role: 'assistant', content: LONG + STANCE },
    { role: 'user', content: '第四轮：出剑' },
    { role: 'assistant', content: LONG + STANCE },
    { role: 'user', content: '本轮新输入' },
  ];
}

test('最近用户消息原样留在摘要后、按原顺序，本轮新输入仍在末尾', async () => {
  const history = historyWithUserMessages();
  const result = await tryCompactHistory({
    history,
    limit: 1000,
    measureHistory: candidate => measureText(candidate),
    summarize: async () => '旧剧情摘要：去了山门，又跟上去看了看。',
  });
  expect(result.applied).toBe(true);
  const compacted = result.history as { role: string; content: string }[];
  // [0] 摘要，[1][2] 原样保留的用户消息（被影子区间里的两条），之后是后缀，末尾是本轮新输入。
  expect(compacted[0]?.content.startsWith(COMPACTION_SUMMARY_PREFIX)).toBe(true);
  expect(compacted[1]).toEqual({ role: 'user', content: '第一轮：去山门' });
  expect(compacted[2]).toEqual({ role: 'user', content: '第二轮：跟上去看看' });
  expect(compacted.at(-1)).toEqual({ role: 'user', content: '本轮新输入' });
  expect(result.retainedUserMessages).toEqual([
    { index: 0, chars: '第一轮：去山门'.length, truncated: false },
    { index: 2, chars: '第二轮：跟上去看看'.length, truncated: false },
  ]);
  expect(result.retainedUserIncomplete).toBe(false);
  expect(result.retainedUserChars).toBe('第一轮：去山门'.length + '第二轮：跟上去看看'.length);
});

test('多条从新到旧按预算留：预算只够最新一条时，旧的不留', () => {
  const history = historyWithUserMessages();
  // 被影子区间是 [0,4)：两条用户消息；预算 11 token：最新一条占 10 token（9 字 + JSON 引号），
  // 剩 1 token，旧的那条截了也没地放（标记本身就超预算），标不完整。
  const retained = selectRetainedUserMessages(history, { start: 0, end: 4, replacedChars: 1 }, 11);
  expect(retained.messages.map(message => message.index)).toEqual([2]);
  expect(retained.messages[0]?.truncated).toBe(false);
  expect(retained.incomplete).toBe(true);
});

test('超预算只留文本部分：留头尾 + 截断标记，标不完整，且不超预算', () => {
  const text = '甲'.repeat(500);
  const truncated = truncateUserTextToTokens(text, 100);
  expect(truncated).not.toBeNull();
  expect(truncated?.startsWith('甲'.repeat(10))).toBe(true);
  expect(truncated?.endsWith('甲'.repeat(10))).toBe(true);
  expect(truncated).toContain('中间已截去 400 字');
  expect(measureText(truncated).estimatedTokens).toBeLessThanOrEqual(100);
  // 预算太小连标记都放不下时不留。
  expect(truncateUserTextToTokens(text, 1)).toBeNull();
  // 本来就放得下时原样返回。
  expect(truncateUserTextToTokens('短', 100)).toBe('短');
});

test('整条超 20k token 预算的用户消息：压缩照常采用，留下的那条标截断', async () => {
  const history = historyWithUserMessages();
  (history[2] as { content: string }).content = '乙'.repeat(COMPACT_USER_MESSAGE_MAX_TOKENS + 1000);
  const result = await tryCompactHistory({
    history,
    limit: 1000,
    measureHistory: candidate => measureText(candidate),
    summarize: async () => '旧剧情摘要：去了山门。',
  });
  expect(result.applied).toBe(true);
  expect(result.retainedUserIncomplete).toBe(true);
  const truncated = result.retainedUserMessages.find(message => message.index === 2);
  expect(truncated?.truncated).toBe(true);
  // 巨消息占满了 20k 预算，旧的那条没地放，只留这一条：摘要之后第一位就是它。
  expect(result.retainedUserMessages.map(message => message.index)).toEqual([2]);
  const compacted = result.history as { role: string; content: string }[];
  expect(compacted[1]?.content).toContain('中间已截去 1000 字');
  // 截完仍在 20k token 预算内（标记 token 数按 measureText 的 JSON 口径算，不硬编码字数）。
  expect(measureText(compacted[1]?.content).estimatedTokens).toBeLessThanOrEqual(COMPACT_USER_MESSAGE_MAX_TOKENS);
  expect(truncated?.chars).toBeGreaterThan(19000);
});

test('预算为 0 不留；非文本内容不克隆、标不完整', () => {
  const history = historyWithUserMessages();
  const none = selectRetainedUserMessages(history, { start: 0, end: 4, replacedChars: 1 }, 0);
  expect(none.messages).toEqual([]);
  expect(none.incomplete).toBe(false);
  const mixed: object[] = [
    { role: 'user', content: { images: ['data:image/png;base64,xxx'] } },
    { role: 'assistant', content: '正文。' },
  ];
  const skipped = selectRetainedUserMessages(mixed, { start: 0, end: 2, replacedChars: 1 });
  expect(skipped.messages).toEqual([]);
  expect(skipped.incomplete).toBe(true);
});

test('预算再紧，压缩摘要也不被裁掉：循环在半路断开时，摘要仍在请求最前', () => {
  const LONGMSG = '很长的一段旧剧情。'.repeat(200);
  const history = [
    { role: 'user', content: COMPACTION_SUMMARY_PREFIX + '\n旧剧情摘要：去了山门。' },
    { role: 'user', content: '第一轮：去山门' },
    { role: 'assistant', content: LONGMSG },
    { role: 'user', content: '第二轮：跟上去看看' },
    { role: 'assistant', content: LONGMSG },
    { role: 'user', content: '本轮新输入' },
  ];
  // 12000 档：必备段占 1500 字后，历史循环加到第二条长正文时就撞上 7000 字保留线断开，
  // 摘要（history[0]）按旧口径根本轮不到；有了补位，摘要仍在。
  const { body } = budgetRequest({ model: 'm' }, { required: { contract: '合同。'.repeat(500) }, tiers: [] }, history, [], 12000);
  const messages = (body as { messages: { role: string; content: string }[] }).messages;
  expect(messages[1]?.content.startsWith(COMPACTION_SUMMARY_PREFIX)).toBe(true);
  expect(messages.at(-1)).toEqual({ role: 'user', content: '本轮新输入' });
});
