// 批 E（v1.3.61）：压缩记账三事件 + 百分比触发 + 保留标记。
// 验收：三事件在内核日志里齐全且顺序正确；百分比触发（用量到 80% 就压）；
// 字数档触发仍通过；保留标记的工具输出压缩后仍在；孤儿锁可检测；六码有归类。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import { saveApiProfile, setBudgetMode } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';
import { buildNamedSections, requestContext } from '../src/wanshi/core/prompt';
import { measureUnfitted } from '../src/wanshi/core/kernel/context';
import { getTurnTools } from '../src/wanshi/core/tools';
import { requestTextLimit } from '../src/wanshi/core/requestBudget';
import { SessionLog } from '../src/wanshi/core/kernel/sessionLog';
import {
  COMPACTION_RETAIN_MARKER,
  COMPACTION_SUMMARY_PREFIX,
  COMPACTION_THRESHOLD_RATIO,
  CompactionLedger,
  extractRetainedLines,
  isPairingBalanced,
  ManualCompactionError,
  mapCompactionFailure,
  selectCompressibleRange,
  tryCompactHistory,
} from '../src/wanshi/core/kernel/compaction';

const mem = new Map<string, string>();
const ls = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};
(globalThis as unknown as Record<string, unknown>).localStorage = ls;
(globalThis as unknown as Record<string, unknown>).window = { localStorage: ls };
saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路 :: 往灯城去 :: steady';
const LOOSE = { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 };
// v1.3.125 绽的短版把合同压到约 4 千字（原来约 2.2 万字），3 轮总量掉到 15548，
// 不到 80% 线 28000；LONG 每轮 83 段改 300 段后 3 轮回到 [28000, 35000) 带内。
// v1.3.133（R18 v35）：合同又变长，3 轮总量 44122 顶破 40000；LONG 每轮 235 段改 130 段后 3 轮回到带内（总量 37192）。
const LONG = '很长的一段旧剧情，沈衡在山门前与守门人对峙。'.repeat(130);
const SETTLED_LONG = '[状] 心性+2\n[账] 收 5 :: 卖药\n[关系] 赵继安:旧友:60:同门\n' + LONG + '\n[选] 继续 :: 往前走 :: steady';

function stateWithLongHistory(rounds: number, prose = LONG): GameState {
  const st = newGameState();
  st.genre = 'xianxia';
  st.phase = 'life';
  st.messages.push(
    { role: 'user', content: JSON.stringify({ 玩家输入: '第一轮', 当前阶段: '人生 · 自由行动' }) },
    { role: 'assistant', content: '第一轮正文。\n[选] 继续 :: 往前走 :: steady' },
  );
  for (let i = 0; i < rounds; i++) {
    st.messages.push(
      { role: 'user', content: JSON.stringify({ 玩家输入: '第' + i + '轮', 当前阶段: '人生 · 自由行动' }) },
      { role: 'assistant', content: prose + '\n[选] 继续 :: 往前走 :: steady' },
    );
  }
  return st;
}

function assembleInput(st: GameState, limit: number) {
  const turnTools = getTurnTools(new Set(), st.genre, st.phase);
  const base = { model: 'm', stream: true, reasoning_effort: 'medium', tools: turnTools.tools, tool_choice: 'auto' };
  const context = requestContext(st, false, 'A', '继续', '', [], undefined, turnTools.names);
  const required = { ruling: '', ...context.required };
  const history = [...st.messages.map(m => ({ role: m.role, content: m.content })), { role: 'user', content: JSON.stringify({ 玩家输入: '继续' }) }];
  return {
    sections: buildNamedSections(required, context.tiers),
    context: { priorityCount: context.priorityCount, required, tiers: context.tiers },
    base, history, rounds: [] as { call: { role: string; content: string; tool_calls: unknown[] }; replies: { role: string; tool_call_id: string; content: string }[] }[], limit,
  };
}

const measureFor = (input: ReturnType<typeof assembleInput>) => (candidate: object[]) =>
  measureUnfitted({ sections: input.sections, base: input.base, history: candidate, rounds: input.rounds });

// ---------- 台账 ----------

test('三事件在内核日志里齐全且顺序正确：start → summary → end，影子价格随摘要事件进日志', () => {
  const log = new SessionLog(null);
  const ledger = new CompactionLedger(log);
  const id = ledger.begin({ turn: 0 });
  ledger.recordSummary(id, {
    summary: '摘要。', shadowedRange: { start: 0, end: 4 }, shadowedSeqs: [0, 1, 2, 3],
    shadowedTokenCount: 1200, shadowedChars: 5000, retainedChars: 40, retainedLines: 3,
  });
  ledger.recordPrune(id, {
    shadowedRange: { start: 2, end: 3 }, shadowedSeqs: [2],
    shadowedTokenCount: 30, shadowedChars: 40, marker: COMPACTION_RETAIN_MARKER,
  });
  ledger.end(id);
  const types = log.events.map(e => e.type);
  expect(types).toEqual(['compaction/start', 'compaction/summary', 'compaction/prune', 'compaction/end']);
  const summary = log.events[1].data as Record<string, unknown>;
  expect(summary.compactionId).toBe(id);
  expect(summary.shadowedRange).toEqual({ start: 0, end: 4 });
  expect(summary.shadowedSeqs).toEqual([0, 1, 2, 3]);
  expect(summary.shadowedTokenCount).toBe(1200);
  expect(summary.retainedChars).toBe(40);
  const prune = log.events[2].data as Record<string, unknown>;
  expect(prune.marker).toBe(COMPACTION_RETAIN_MARKER);
  expect(prune.shadowedTokenCount).toBe(30);
  expect((log.events[3].data as Record<string, unknown>).error).toBeUndefined();
  expect(ledger.activeCompactionId).toBeNull();
});

test('孤儿锁可检测：上一笔 start 没配对 end，下一笔 begin 报 busy', () => {
  const log = new SessionLog(null);
  const first = new CompactionLedger(log);
  first.begin({ turn: 0 });
  // 没调 end：锁留在日志里。
  expect(first.findOrphanLock()?.compactionId).toBeTruthy();
  const second = new CompactionLedger(log);
  let caught: unknown;
  try {
    second.begin({ turn: 1 });
  } catch (err) {
    caught = err;
  }
  expect(caught instanceof ManualCompactionError).toBe(true);
  expect((caught as ManualCompactionError).code).toBe('busy');
  // 关掉旧锁后，新事务能开。
  first.end(first.activeCompactionId as string);
  expect(second.findOrphanLock()).toBeUndefined();
  expect(() => second.begin({ turn: 1 })).not.toThrow();
});

test('六码归类：summary / commit / cancelled / changed / busy / persistence 各有出处', () => {
  expect(mapCompactionFailure({ reason: 'summary-invalid', summaryCancelled: false, aborted: false })).toBe('summary');
  expect(mapCompactionFailure({ reason: 'no-shrink', summaryCancelled: false, aborted: false })).toBe('summary');
  expect(mapCompactionFailure({ reason: 'rebuild-failed', summaryCancelled: false, aborted: false })).toBe('commit');
  expect(mapCompactionFailure({ reason: 'summary-not-admitted', summaryCancelled: false, aborted: false })).toBe('commit');
  expect(mapCompactionFailure({ reason: 'applied', summaryCancelled: true, aborted: false })).toBe('cancelled');
  expect(mapCompactionFailure({ reason: 'summary-invalid', summaryCancelled: false, aborted: true })).toBe('cancelled');
  expect(mapCompactionFailure({ reason: 'no-compressible', summaryCancelled: false, aborted: false })).toBeUndefined();
  expect(mapCompactionFailure({ reason: 'under-limit', summaryCancelled: false, aborted: false })).toBeUndefined();
  // changed：begin 时的指纹与提交时对不上。
  const log = new SessionLog(null);
  const ledger = new CompactionLedger(log);
  const history = [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }];
  const id = ledger.begin({ turn: 0, historyDigest: 'djb2:dead:99' });
  let caught: unknown;
  try {
    ledger.assertUnchanged(history);
  } catch (err) {
    caught = err;
  }
  expect((caught as ManualCompactionError).code).toBe('changed');
  // persistence：end 带错记进日志。
  ledger.end(id, { code: 'persistence', message: 'checkpoint not saved' });
  const end = log.events[log.events.length - 1].data as { error: { code: string } };
  expect(end.error.code).toBe('persistence');
});

// ---------- 配对平衡与保留行 ----------

test('配对平衡：切在整轮边界且 [账] 有配对的 [状] 才算平衡', () => {
  const balanced = [
    { role: 'user', content: 'a' },
    { role: 'assistant', content: '正文。\n[状] 心性+2\n[账] 收 5 :: 卖药' },
    { role: 'user', content: 'b' },
    { role: 'assistant', content: '正文。\n[状] 心性+1' },
    { role: 'user', content: 'c' },
  ];
  expect(isPairingBalanced(balanced, 2)).toBe(true);
  // 切在用户消息后：不是整轮边界。
  expect(isPairingBalanced(balanced, 3)).toBe(false);
  // [账] 落单（同一消息里没有 [状]）：不平衡。
  const split = [
    { role: 'user', content: 'a' },
    { role: 'assistant', content: '正文。\n[账] 收 5 :: 卖药' },
    { role: 'user', content: 'b' },
    { role: 'assistant', content: '正文。\n[状] 心性+1' },
    { role: 'user', content: 'c' },
  ];
  expect(isPairingBalanced(split, 2)).toBe(false);
});

test('保留行抽取：取区间内最后一条 [账] 消息的余额行连同配对 [状] 行，再取最后一条 [关系] 消息的关键变化行', () => {
  const history = [
    { role: 'user', content: '第一轮' },
    { role: 'assistant', content: '旧正文。\n[状] 心性+1\n[账] 收 3 :: 旧账\n[关系] 赵继安:旧友:50:同门' },
    { role: 'user', content: '第二轮' },
    { role: 'assistant', content: '中正文。\n[关系] 赵继安:旧友:55:同门' },
    { role: 'user', content: '第三轮' },
    { role: 'assistant', content: '新正文。\n[状] 心性+2\n[账] 收 5 :: 卖药\n[关系] 赵继安:旧友:60:同门' },
    { role: 'user', content: '第四轮' },
    { role: 'assistant', content: '近正文。' },
    { role: 'user', content: '第五轮' },
    { role: 'assistant', content: '最近正文。' },
    { role: 'user', content: '继续' },
  ];
  const range = selectCompressibleRange(history);
  expect(range).not.toBeNull();
  const retained = extractRetainedLines(history, range!);
  expect(retained.lines).toEqual(['[账] 收 5 :: 卖药', '[状] 心性+2', '[关系] 赵继安:旧友:60:同门']);
  expect(retained.sourceIndices).toEqual([5, 5]);
  // 区间里没有 [账]/[关系] 时抽不到。
  const plain = [
    { role: 'user', content: 'a' },
    { role: 'assistant', content: '正文。' },
    { role: 'user', content: 'b' },
    { role: 'assistant', content: '正文。' },
    { role: 'user', content: 'c' },
    { role: 'assistant', content: '正文。' },
    { role: 'user', content: '继续' },
  ];
  expect(extractRetainedLines(plain, selectCompressibleRange(plain)!).lines).toEqual([]);
});

// ---------- tryCompactHistory ----------

test('百分比触发：用量在 80% 线与档位线之间时，按阈值压；按档位算则不压', async () => {
  // v1.3.65：工具段缩小后 4 轮总量掉到 80% 线以下，6 轮才回到 [28000, 35000) 带内。
  // v1.3.85：合同变长（规则检查后置、结算填空、转场四条、五步回锚），6 轮总量 35938 顶破 35000，5 轮回到带内。
  // v1.3.101：合同又变长（账本五法放软 8 处 + 续写骨架一节），5 轮总量 37246 顶破 35000，4 轮回到带内。
  // v1.3.103：合同又变长（创角轮固定模板一节），4 轮总量 35651 顶破 35000，3 轮回到带内（32905）。
  // v1.3.112：合同又变长（§二爽点 47 行进合同），3 轮总量 35422 顶破 35000；LONG 每轮 120 段改 90 段后 3 轮回到带内（33442）。
  const st = stateWithLongHistory(3);
  const input = assembleInput(st, requestTextLimit('35k'));
  const total = measureFor(input)(input.history).chars;
  const threshold = Math.floor(35000 * COMPACTION_THRESHOLD_RATIO);
  expect(total).toBeGreaterThanOrEqual(threshold);
  expect(total).toBeLessThan(40000);
  const summary = '沈衡在山门前对峙，拿到了盐册。';
  const byThreshold = await tryCompactHistory({
    history: input.history, limit: threshold, trigger: 'ratio', measureHistory: measureFor(input),
    summarize: async () => summary,
  });
  expect(byThreshold.applied).toBe(true);
  expect(byThreshold.reason).toBe('applied');
  expect(byThreshold.trigger).toBe('ratio');
  const byTier = await tryCompactHistory({
    history: input.history, limit: 40000, trigger: 'tier', measureHistory: measureFor(input),
    summarize: async () => summary,
  });
  expect(byTier.applied).toBe(false);
  expect(byTier.reason).toBe('under-limit');
});

test('保留行进检查点消息：摘要后面附逐字保留行，影子价格随结果带出', async () => {
  const st = stateWithLongHistory(8, SETTLED_LONG);
  const input = assembleInput(st, requestTextLimit('35k'));
  const summary = '沈衡在山门前对峙，拿到了盐册，守门人答应三日内放行。';
  const result = await tryCompactHistory({
    history: input.history, limit: requestTextLimit('35k'), measureHistory: measureFor(input),
    summarize: async () => summary,
  });
  expect(result.applied).toBe(true);
  expect(result.retainedLines).toEqual(['[账] 收 5 :: 卖药', '[状] 心性+2', '[关系] 赵继安:旧友:60:同门']);
  expect(result.retainedChars).toBeGreaterThan(0);
  expect(result.shadowedRange).toEqual({ start: 0, end: expect.any(Number) });
  expect(result.shadowedSeqs.length).toBe(result.shadowedRange!.end - result.shadowedRange!.start);
  expect(result.shadowedTokenCount).toBeGreaterThan(0);
  expect(result.shadowedChars).toBeGreaterThan(0);
  const checkpoint = (result.history as { role: string; content: string }[])[0];
  expect(checkpoint.role).toBe('user');
  expect(checkpoint.content.startsWith(COMPACTION_SUMMARY_PREFIX)).toBe(true);
  expect(checkpoint.content).toContain(summary);
  expect(checkpoint.content).toContain(COMPACTION_RETAIN_MARKER);
  expect(checkpoint.content).toContain('[账] 收 5 :: 卖药');
  expect(checkpoint.content).toContain('[关系] 赵继安:旧友:60:同门');
});

test('配对不平衡不压：区间里 [账] 落单时返回 no-compressible，用原历史', async () => {
  const history = [
    { role: 'user', content: 'a' },
    { role: 'assistant', content: '正文。\n[账] 收 5 :: 卖药' },
    { role: 'user', content: 'b' },
    { role: 'assistant', content: 'x'.repeat(300) },
    { role: 'user', content: 'c' },
    { role: 'assistant', content: 'y'.repeat(300) },
    { role: 'user', content: 'd' },
    { role: 'assistant', content: 'z'.repeat(300) },
    { role: 'user', content: JSON.stringify({ 玩家输入: '继续' }) },
  ];
  const st = stateWithLongHistory(0);
  const input = assembleInput(st, requestTextLimit('35k'));
  const result = await tryCompactHistory({
    history, limit: 1000, measureHistory: measureFor(input),
    summarize: async () => '摘要。',
  });
  expect(result.applied).toBe(false);
  expect(result.reason).toBe('no-compressible');
  expect(result.history).toEqual(history);
});

// ---------- 引擎 ----------

function mockFetch(summaryContent: string | null) {
  const encoder = new TextEncoder();
  const requestBodies: string[] = [];
  let summaryCalls = 0;
  const frame = (choice: object) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`;
  const streamOf = (payload: string) => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close(); } });
  (globalThis as unknown as Record<string, unknown>).fetch = async (_url: unknown, init?: { body?: unknown }) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    if (body.stream === false) {
      summaryCalls++;
      return { ok: true, status: 200, body: null, text: async () => '', json: async () => ({ choices: [{ message: { content: summaryContent } }] }) };
    }
    requestBodies.push(init?.body as string);
    const payload = frame({ delta: { content: PROSE }, index: 0 }) + frame({ delta: {}, finish_reason: 'stop' }) + 'data: [DONE]\n\n';
    return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
  };
  return { requestBodies, get summaryCalls() { return summaryCalls; } };
}

type CompactionMetric = { applied?: boolean; replacedChars?: number; reason?: string; beforeChars?: number; afterChars?: number; trigger?: string; failureCode?: string; retainedChars?: number };

async function runEngine(st: GameState, slotId: string, summaryContent: string | null, turns = 1) {
  const net = mockFetch(summaryContent);
  const errors: string[] = [];
  let done = false;
  const metrics: CompactionMetric[] = [];
  const preCompact: string[] = [];
  const postCompact: string[] = [];
  const eng = new Engine({
    onAttempt() {}, onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) { if (complete) { done = true; noteSaved?.(); } },
    onPlanChange() {},
    onMetrics(m) { metrics.push(...m.requests.filter(r => r.purpose === 'generation').map(r => r.compaction as CompactionMetric)); },
  }, { budgetConfig: LOOSE });
  eng.getWorlds = () => [];
  eng.kernelHookBus.onPreCompact(info => { preCompact.push(info.phase); });
  eng.kernelHookBus.onPostCompact(info => { postCompact.push(info.phase); });
  const originalMessages = st.messages.map(m => ({ ...m }));
  // v1.3.78 异步压缩：一轮 send 只等正文，后台压缩可能还在跑；等 PostCompact
  // 发出来（后台任务收尾，检查点已存下）再看结果、再跑下一轮。
  const waitBackground = async (count: number) => {
    for (let i = 0; i < 100 && postCompact.length < count; i++) await new Promise(r => setTimeout(r, 50));
  };
  for (let turn = 0; turn < turns; turn++) {
    done = false;
    await eng.send(st, '继续', { slotId, logicalId: Symbol() });
    await waitBackground(turn + 1);
  }
  return { net, errors, done, metrics, preCompact, postCompact, originalMessages };
}

test('引擎（v1.3.78 异步压缩）：用量到 80% 就压（ratio 触发），第 1 轮正文不等压缩先出，第 2 轮带上后台压好的摘要', async () => {
  setBudgetMode('35k');
  // v1.3.75：合同长了约 1400 字，6 轮会冲过 35k 走 tier，改 5 轮仍在 80% 线内。
  // v1.3.101：合同又变长（账本五法放软 8 处 + 续写骨架一节），4 轮时测试量到的总量 34500 仍在带内，
  // 但引擎第 2 轮量到的 beforeChars 是 35621（多一轮用户输入 + 正文 + 引擎组装差约 1121 字），
  // 顶破 35000 走 tier；改 3 轮（测试总量 31754，第 2 轮约 32875）才回到 ratio。
  // v1.3.112：合同又变长（§二爽点 47 行进合同），3 轮测试总量 35422 顶破 35000；
  // LONG 每轮 120 段改 90 段后 3 轮测试总量 33442，第 2 轮约 34563，回到 ratio。
  // v1.3.121：合同又变长（核对式细一句进合同四处），3 轮总量又顶破 35000 走 tier；
  // LONG 每轮 90 段改 88 段，回到 ratio 带内。
  // v1.3.122：合同又变长（创角模板两处修死，约 148 字），3 轮总量又顶破 35000 走 tier；
  // LONG 每轮 88 段改 85 段，回到 ratio 带内。
  // v1.3.124：stateWithLongHistory 的用户消息补了当前阶段字段（供 completedLifeRounds 计数，
  // 否则开局极简合同会误判到有 8 轮历史的压测态上），3 轮总量又顶破 35000 走 tier；
  // LONG 每轮 85 段改 83 段，回到 ratio 带内。
  // v1.3.125：绽的短版把合同压到约 4 千字，3 轮总量掉到 15548，不到 80% 线；
  // LONG 每轮 83 段改 300 段，回到 ratio 带内。
  // v1.3.130：三层加载（L1 情境注入约 1700 字 + L2 目录约 600 字）与读工具预加载（5 个 schema 约 2500 字）
  // 让 runEngine 路径 3 轮总量 35997 顶破 35000 走 tier；LONG 每轮 300 段改 270 段，回到 ratio 带内。
  // v1.3.131：文风范例 tier（无命中时通用范例约 500 字）又把第 2 轮顶破 35000 走 tier；
  // LONG 每轮 270 段改 250 段，回到 ratio 带内。
  // v1.3.132（R13）：核心合同开头插创作主任务块、仙侠 rules 改写，第 2 轮 beforeChars 35007 顶破 35000 走 tier；
  // LONG 每轮 250 段改 235 段，3 轮测试总量 31166、第 2 轮约 34017，回到 ratio 带内。
  const st = stateWithLongHistory(3);
  const input = assembleInput(st, requestTextLimit('35k'));
  const total = measureFor(input)(input.history).chars;
  expect(total).toBeGreaterThanOrEqual(Math.floor(35000 * COMPACTION_THRESHOLD_RATIO));
  expect(total).toBeLessThan(40000);
  const r = await runEngine(st, 'batchE-ratio', '沈衡在山门前对峙，拿到了盐册，守门人答应三日内放行。', 2);
  expect(r.errors).toEqual([]);
  expect(r.done).toBe(true);
  expect(r.net.summaryCalls).toBe(1);
  expect(r.net.requestBodies).toHaveLength(2);
  expect(r.metrics).toHaveLength(2);
  // 第 1 轮：正文不等压缩，先用未压缩历史发出去，不记 applied。
  expect(r.metrics[0]).toBeUndefined();
  const firstSent = JSON.parse(r.net.requestBodies[0]);
  const firstHistory = (firstSent.messages as { role: string; content: string }[]).slice(1);
  expect(firstHistory[0].content.startsWith(COMPACTION_SUMMARY_PREFIX)).toBe(false);
  // 第 2 轮：后台压好的摘要经检查点复用进请求，不再调模型。
  expect(r.metrics[1].applied).toBe(true);
  expect(r.metrics[1].reason).toBe('checkpoint-reused');
  expect(r.metrics[1].trigger).toBe('tier');
  expect(r.metrics[1].beforeChars).toBeGreaterThanOrEqual(28000);
  expect(r.metrics[1].afterChars).toBeLessThan(r.metrics[1].beforeChars!);
  const sent = JSON.parse(r.net.requestBodies[1]);
  const sentHistory = (sent.messages as { role: string; content: string }[]).slice(1);
  expect(sentHistory[0].content.startsWith(COMPACTION_SUMMARY_PREFIX)).toBe(true);
  expect(st.messages.slice(0, r.originalMessages.length)).toEqual(r.originalMessages);
  expect(st.messages.some(m => m.content.includes(COMPACTION_SUMMARY_PREFIX))).toBe(false);
  expect(r.preCompact).toEqual(['before', 'before']);
  expect(r.postCompact).toEqual(['after', 'after']);
  setBudgetMode('50k');
}, 30000);

test('引擎（v1.3.78 异步压缩）：超档仍走 tier 触发，第 2 轮请求里保留行进请求、PreCompact/PostCompact 各发一次', async () => {
  setBudgetMode('35k');
  const st = stateWithLongHistory(8, SETTLED_LONG);
  const r = await runEngine(st, 'batchE-tier-retain', '沈衡在山门前对峙，拿到了盐册，守门人答应三日内放行。', 2);
  expect(r.errors).toEqual([]);
  expect(r.done).toBe(true);
  expect(r.net.summaryCalls).toBe(1);
  expect(r.metrics).toHaveLength(2);
  expect(r.metrics[0]).toBeUndefined();
  expect(r.metrics[1].applied).toBe(true);
  expect(r.metrics[1].reason).toBe('checkpoint-reused');
  expect(r.metrics[1].trigger).toBe('tier');
  expect(r.metrics[1].retainedChars).toBeGreaterThan(0);
  const sent = JSON.parse(r.net.requestBodies[1]);
  const sentHistory = (sent.messages as { role: string; content: string }[]).slice(1);
  expect(sentHistory[0].content).toContain(COMPACTION_RETAIN_MARKER);
  expect(sentHistory[0].content).toContain('[账] 收 5 :: 卖药');
  expect(sentHistory[0].content).toContain('[状] 心性+2');
  expect(sentHistory[0].content).toContain('[关系] 赵继安:旧友:60:同门');
  expect(r.preCompact).toEqual(['before', 'before']);
  expect(r.postCompact).toEqual(['after', 'after']);
  expect(st.messages.slice(0, r.originalMessages.length)).toEqual(r.originalMessages);
  setBudgetMode('50k');
}, 30000);

test('引擎（v1.3.78 异步压缩）：摘要无效不采用新历史，正文仍出，下一轮重压一次仍无效', async () => {
  setBudgetMode('35k');
  const st = stateWithLongHistory(8);
  const r = await runEngine(st, 'batchE-summary-invalid', '', 2);
  expect(r.errors).toEqual([]);
  expect(r.done).toBe(true);
  // 两轮各压一次：都没存下检查点，摘要各调一次，两轮请求都不带摘要。
  expect(r.net.summaryCalls).toBe(2);
  expect(r.net.requestBodies).toHaveLength(2);
  expect(r.metrics).toHaveLength(2);
  expect(r.metrics[0]).toBeUndefined();
  expect(r.metrics[1]).toBeUndefined();
  const sent = JSON.parse(r.net.requestBodies[1]);
  const sentHistory = (sent.messages as { role: string; content: string }[]).slice(1);
  expect(sentHistory[0].content.startsWith(COMPACTION_SUMMARY_PREFIX)).toBe(false);
  expect(r.preCompact).toEqual(['before', 'before']);
  expect(r.postCompact).toEqual(['after', 'after']);
  setBudgetMode('50k');
}, 30000);
