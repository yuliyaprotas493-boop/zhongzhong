// EVENT-FIX-05 端到端链路测试（Node 直跑，零测试框架依赖）
// 真实接线验证：engine.send（mock fetch）→ 流式正文经 BlockParser 解析（App 层同款接线）
// → 工具与解析器双通道事件写入 → 存档 → 重启加载 → 下一轮上下文注入 → 幕序一致性。
// 运行：npx esbuild tests/eventE2E.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { Engine } from '../src/wanshi/core/engine';
import { BlockParser, newCtx, type ParseCtx } from '../src/wanshi/protocol/parser';
import { buildSystemPrompt } from '../src/wanshi/core/prompt';
import { execTool } from '../src/wanshi/core/tools';
import { loadSaves, loadState, newSlot, saveApiProfile, saveState } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};

let pass = 0;
let failCount = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); }
}

/* —— mock fetch —— */
const encoder = new TextEncoder();
interface Call { url: string; body: { messages: { role: string; content: string }[]; tools?: unknown } }
let calls: Call[] = [];
let responder: (index: number) => unknown = () => sse('');
function sse(text: string): unknown {
  const payload = 'data: ' + JSON.stringify({ choices: [{ delta: { content: text }, index: 0 }] }) + '\n\n'
    + 'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\n'
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close(); } }), text: async () => '' };
}
function sseToolCalls(spec: { name: string; args: Record<string, unknown> }): unknown {
  const payload = 'data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: spec.name, arguments: JSON.stringify(spec.args) } }] }, index: 0 }] }) + '\n\n'
    + 'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) + '\n\n'
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close(); } }), text: async () => '' };
}
(globalThis as unknown as Record<string, unknown>).fetch = async (url: unknown, init: { body: string }) => {
  const i = calls.length;
  calls.push({ url: String(url), body: JSON.parse(init.body) });
  return responder(i);
};

async function main() {
  saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

  /* —— 引擎 + 解析器接线（对齐 App.vue send 的真实结构） —— */
  const state = newGameState();
  state.cultivation = { realm: '炼气', updatedAtTurn: 0 }; // 既有境界，突破行才会落事件
  const errors: string[] = [];
  let parser: BlockParser | null = null;
  const engine = new Engine({
    onDelta(t) { parser?.push(t); },
    onThinkToken() {},
    onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone() { parser?.push('', true); saveState(state); parser = null; }, // 对齐 App.vue：收尾冲刷 + 存档
  });
  engine.getWorlds = () => [];

  console.log('== 1. 第一轮：工具事件 + 解析器自动事件双通道 ==');
  loadSaves();
  newSlot('端到端'); // 提供活动槽
  parser = new BlockParser(newCtx(state)); // 对齐 App.vue send：send 前建解析器
  calls = [];
  let stage = 0;
  responder = () => {
    stage++;
    return stage === 1
      ? sseToolCalls({ name: 'tool_search', args: { query: 'ev_record' } })
      : stage === 2
      ? sseToolCalls({ name: 'ev_record', args: { kind: 'promise', summary: '与赵继安约定护送药材', entities: ['赵继安'], importance: 3 } })
      : sse('正文一段。\n[境] 境界::筑基·中期\n[账] 收 5 :: 卖药\n[状] 心性+2');
  };
  await engine.send(state, '我去卖药');
  const evs = state.eventLog!.events;
  check('1a 双通道事件齐全：AI 工具承诺 + 解析器境界突破', evs.length === 2
    && evs.some(e => e.summary === '与赵继安约定护送药材')
    && evs.some(e => e.summary === '境界突破：筑基·中期'), evs.map(e => e.summary));
  check('1b 两个事件同一 reqId（同轮请求）且无中断标记', evs[0].reqId === evs[1].reqId && !!evs[0].reqId && evs.every(e => e.interrupted === undefined));
  check('1c 幕序一致：每个事件 turn 都指向主持消息', evs.every(e => state.messages[e.turn]?.role === 'assistant'), state.messages.map(m => m.role));
  check('1d 原有解析回归：[账] 结构化账目与 [状] decisions 正常', state.ledger!.entries.length === 1 && state.decisions.length === 2 && state.stats.mood === 62);
  check('1e 主持消息已持久化', state.messages.length === 2 && state.messages[1].content.includes('正文一段'));
  check('1f 存档已在 onDone 落盘（槽内含事件）', JSON.parse(mem.get('wanshi.saves.v1') || 'null')?.slots?.some((s: { state?: GameState | null }) => (s.state?.eventLog?.events.length ?? 0) === 2));

  console.log('== 2. 重启加载 → 下一轮上下文注入 ==');
  loadSaves(); // 模拟应用重启
  const loaded = loadState()!;
  const prompt1 = buildSystemPrompt(loaded, []);
  check('2a 重启后全部历史事件进入下一轮上下文', prompt1.includes('与赵继安约定护送药材') && prompt1.includes('境界突破：筑基·中期'));
  check('2b ev_query 在重启后可查早期事件', execTool(loaded, 'ev_query', { entities: ['赵继安'] }).includes('与赵继安约定护送药材'));

  console.log('== 3. 第二轮：新事件产生并进入后续上下文 ==');
  parser = new BlockParser(newCtx(loaded));
  calls = [];
  stage = 0;
  responder = () => {
    stage++;
    return stage === 1
      ? sseToolCalls({ name: 'tool_search', args: { query: 'ev_record' } })
      : stage === 2
      ? sseToolCalls({ name: 'ev_record', args: { kind: 'betrayal', summary: '赵继安隐瞒货物来历', entities: ['赵继安'] } })
      : sse('正文二段。');
  };
  await engine.send(loaded, '继续');
  check('3a 新事件幕序一致（turn 指向第二轮主持消息）',
    loaded.eventLog!.events.length === 3 && loaded.eventLog!.events.every(e => loaded.messages[e.turn]?.role === 'assistant'),
    loaded.messages.map(m => m.role));
  check('3b 新事件 reqId 属于新请求', loaded.eventLog!.events[2].reqId !== evs[0].reqId);
  const prompt2 = buildSystemPrompt(loaded, []);
  check('3c 第三轮上下文含全部三个事件', prompt2.includes('隐瞒货物来历') && prompt2.includes('境界突破：筑基·中期') && prompt2.includes('与赵继安约定护送药材'));
  check('3d 无错误', errors.length === 0, errors);

  console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
  if (failCount > 0) throw new Error(failCount + ' 项断言失败');
}

main().catch(e => { console.error('测试执行异常：', e); throw e; });
