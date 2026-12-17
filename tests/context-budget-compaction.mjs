// 上下文预算压缩还原回归：required 降级、checkpoint 指纹对齐/跨模型/坏回退/推进/CAS、
// 历史跳行与窗外明说、图片 token、窗口输出预留、read_history 分页代理对。
// 运行：bun tests/context-budget-compaction.mjs
import assert from 'node:assert/strict';

// localStorage 桩（checkpoint 用）
const store = new Map();
globalThis.localStorage = {
  getItem: k => store.has(k) ? store.get(k) : null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
};

const { budgetRequest, measureText } = await import('../src/wanshi/core/requestBudget.ts');
const { loadCheckpoint, saveCheckpoint, readCheckpointRaw } = await import('../src/wanshi/core/kernel/adapters/summaryCheckpoint.ts');
const { tryCompactHistory } = await import('../src/wanshi/core/kernel/compaction.ts');
const { windowGuardShrinkLimit, windowOutputReserve } = await import('../src/wanshi/core/kernel/windowGuard.ts');

const hist = (...texts) => texts.map((t, i) => ({ role: i % 2 ? 'assistant' : 'user', content: t }));
const base = { model: 'm' };

// 1 required 超限降级：must 留、should 截断明说、optional 丢并明说，不整轮死
{
  const required = {
    contract: '合同'.repeat(200), creation: '创角'.repeat(100), genui: '组件'.repeat(100),
    genreRules: '题材'.repeat(3000), adaptation: '适配'.repeat(3000),
    bookIndex: '目录'.repeat(2000), situation: '情境'.repeat(1000),
    contractFinal: '末段',
  };
  const out = budgetRequest(base, { required, tiers: [] }, hist('当前输入'), [], 6000);
  assert.ok(out.systemText.includes('合同'.repeat(200)), 'must contract kept');
  assert.ok(out.systemText.includes('创角'.repeat(100)), 'must creation kept');
  assert.ok(out.systemText.includes('因上下文预算截断'), 'should truncation noted');
  assert.ok(out.systemText.includes('段次要资料未列'), 'optional drop noted');
  assert.ok(out.total.chars <= 6000);
  console.log('required-degrade OK');
}
// 2 must 本身超限：抛错点名段名，不误导缩短输入
{
  assert.throws(() => budgetRequest(base,
    { required: { contract: '合'.repeat(9000), contractFinal: '末' }, tiers: [] },
    hist('输入'), [], 6000), /必需段：contract 9000字/);
  console.log('required-must-overflow OK');
}
// 3 正常装得下逐字不变（顺序与文本）
{
  const required = { contract: '甲', genreRules: '乙', bookIndex: '丙', contractFinal: '丁' };
  const out = budgetRequest(base, { required, tiers: [] }, hist('输入'), [], 50000);
  assert.equal(out.systemText, '甲\n\n乙\n\n丙\n\n丁');
  console.log('required-normal-verbatim OK');
}
// 4 历史一条过大跳过、更旧小消息入选；窗外条数明说
{
  const history = [
    { role: 'user', content: '旧小一' }, { role: 'assistant', content: '旧小二' },
    { role: 'user', content: '巨'.repeat(30000) }, { role: 'assistant', content: '近' },
    { role: 'user', content: '当前' },
  ];
  const out = budgetRequest(base, { required: { contract: '甲' }, tiers: [], omittedHistoryBefore: 37 }, history, [], 20000);
  const contents = out.body.messages.map(m => m.content);
  assert.ok(contents.includes('旧小一'), 'older small kept past huge');
  assert.ok(out.systemText.includes('另有38条较早消息未列入'), out.systemText);
  console.log('history-skip-omitted OK');
}
// 5 图片计 token 不计字数
{
  const withImg = measureText({ role: 'user', content: [{ type: 'text', text: '看' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,' + 'A'.repeat(100000) } }] });
  const noImg = measureText({ role: 'user', content: '看' });
  assert.ok(withImg.estimatedTokens >= noImg.estimatedTokens + 1024, 'image token counted');
  assert.ok(withImg.chars < 500, 'image chars exempt');
  console.log('image-token OK');
}
// 6 窗口守卫输出预留
{
  assert.equal(windowOutputReserve(32768), 8192);
  assert.equal(windowGuardShrinkLimit(20000, 32768, 20000), undefined);
  assert.ok(windowGuardShrinkLimit(30000, 32768, 30000) < 30000, 'shrink when input+reserve over window');
  assert.equal(windowGuardShrinkLimit(999999, undefined, 999999), undefined);
  console.log('window-reserve OK');
}
// 7 checkpoint 指纹对齐：窗口滑动 + 跨模型复用
{
  const msgs = hist('一'.repeat(500), '二'.repeat(500), '三'.repeat(500), '四'.repeat(500), '五'.repeat(500), '六'.repeat(500));
  assert.equal(await saveCheckpoint('slot1', 'model-a', 'xianxia', msgs, 4, '摘要内容'), true);
  // 窗口滑动两条：当前 history 从第三条开始，后接新消息
  const slid = [...msgs.slice(2), { role: 'user', content: '新'.repeat(100) }, { role: 'assistant', content: '答'.repeat(100) }, { role: 'user', content: '当前' }];
  const cp = await loadCheckpoint('slot1', 'model-b-different', 'xianxia', slid, 6);
  assert.ok(cp, 'checkpoint survives slide + model switch');
  assert.equal(cp.end, 2);
  assert.equal(cp.summary, '摘要内容');
  assert.equal(cp.replacedChars, 2000);
  // genre 变了不复用
  assert.equal(await loadCheckpoint('slot1', 'model-a', 'modern', slid, 6), null);
  // 内容改了对不齐
  const edited = slid.map((m, i) => i === 0 ? { ...m, content: '改'.repeat(500) } : m);
  assert.equal(await loadCheckpoint('slot1', 'model-a', 'xianxia', edited, 6), null);
  console.log('checkpoint-align OK');
}
// 8 CAS：存储被改过不覆盖
{
  const msgs = hist('甲'.repeat(300), '乙'.repeat(300));
  const rawBefore = readCheckpointRaw('slot1');
  await saveCheckpoint('slot1', 'm', 'xianxia', msgs, 2, '别人先存的');
  assert.equal(await saveCheckpoint('slot1', 'm', 'xianxia', msgs, 2, '我的', rawBefore), false);
  const cp = await loadCheckpoint('slot1', 'm', 'xianxia', msgs, 2);
  assert.equal(cp.summary, '别人先存的');
  console.log('checkpoint-cas OK');
}
// 9 坏 checkpoint fresh 回退；复用后仍超线 fresh 推进
{
  const msgs = [];
  for (let i = 0; i < 10; i++) msgs.push({ role: i % 2 ? 'assistant' : 'user', content: `第${i}条` + '文'.repeat(800) });
  msgs.push({ role: 'user', content: '当前输入' });
  const measure = h => measureText(h);
  let freshCalls = 0;
  const summarize = async ({ fresh }) => { if (fresh) freshCalls++; return '新摘要：发生了这些事，钩子未兑现。'; };
  // 坏摘要（超长/含协议块）-> fresh
  const bad = await tryCompactHistory({
    history: msgs, limit: 3000, measureHistory: measure, summarize,
    checkpoint: { end: 4, summary: '[账] 坏摘要', replacedChars: 3200 },
  });
  assert.equal(bad.applied, true);
  assert.equal(bad.summarySource, 'fresh');
  assert.ok(freshCalls >= 1);
  // 好 checkpoint 但覆盖小、复用后仍超线 -> fresh 推进到全量
  freshCalls = 0;
  const adv = await tryCompactHistory({
    history: msgs, limit: 3000, measureHistory: measure, summarize,
    checkpoint: { end: 2, summary: '旧摘要短。', replacedChars: 1600 },
  });
  assert.equal(adv.applied, true);
  assert.equal(adv.summarySource, 'fresh', 'advances when still over limit');
  assert.ok(adv.shadowedRange.end > 2);
  // 好 checkpoint 且复用后不超线 -> 直接复用不调模型
  freshCalls = 0;
  const reuse = await tryCompactHistory({
    history: msgs, limit: 7500, measureHistory: measure, summarize,
    checkpoint: { end: 8, summary: '旧摘要短。', replacedChars: 6400 },
  });
  assert.equal(reuse.applied, true);
  assert.equal(reuse.summarySource, 'checkpoint');
  assert.equal(freshCalls, 0);
  console.log('checkpoint-fallback-advance OK');
}
console.log('context-budget-compaction ALL OK');
