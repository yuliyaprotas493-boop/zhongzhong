// EVENT-FIX-04 生成中断后的事件幕序一致性测试（Node 直跑，零测试框架依赖）
// 覆盖：正常生成（工具事件幕序一致）、工具执行前/后 abort、正文流式中 abort、
//       abort 后下一轮恢复、存档重载一致性、reqId 打标窗口与中断标记幂等。
// 运行：npx esbuild tests/eventAbort.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { Engine } from '../src/wanshi/core/engine';
import { saveApiProfile, newSlot, saveState, loadSaves, loadState } from '../src/wanshi/core/storage';
import { appendEvent, beginEventRequest, endEventRequest, markInterruptedEvents } from '../src/wanshi/core/eventLog';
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
let responder: (index: number) => unknown = () => sse('正文');
function streamOf(payload: string): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close(); } });
}
function sse(text: string): unknown {
  const payload = 'data: ' + JSON.stringify({ choices: [{ delta: { content: text }, index: 0 }] }) + '\n\n'
    + 'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\n'
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}
function sseToolCalls(spec: { name: string; args: Record<string, unknown> }): unknown {
  const payload = 'data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: spec.name, arguments: JSON.stringify(spec.args) } }] }, index: 0 }] }) + '\n\n'
    + 'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) + '\n\n'
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}
function sseThenAbort(text: string): unknown {
  const chunk = 'data: ' + JSON.stringify({ choices: [{ delta: { content: text }, index: 0 }] }) + '\n\n';
  const err = abortErr();
  const stream = new ReadableStream<Uint8Array>({
    start(c) { c.enqueue(encoder.encode(chunk)); c.error(err); },
  });
  return { ok: true, status: 200, body: stream, text: async () => '' };
}
function abortErr(): Error {
  const e = new Error('The user aborted a request.');
  e.name = 'AbortError';
  return e;
}
(globalThis as unknown as Record<string, unknown>).fetch = async (url: unknown, init: { body: string }) => {
  const i = calls.length;
  calls.push({ url: String(url), body: JSON.parse(init.body) });
  return responder(i);
};

saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

const errors: string[] = [];
const notices: string[] = [];
const engine = new Engine({
  onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
  onError(t) { errors.push(t); }, onNotice(t) { notices.push(t); }, onDone() {},
});
engine.getWorlds = () => [];

async function main() {
  console.log('== 1. 正常生成（含工具事件）==');
  const st1 = newGameState();
  calls = [];
  let stage = 0;
  responder = () => { stage++; return stage === 1 ? sseToolCalls({ name: 'tool_search', args: { query: 'ev_record' } }) : stage === 2 ? sseToolCalls({ name: 'ev_record', args: { kind: 'promise', summary: '与赵继安约定护送' } }) : sse('正文完成'); };
  await engine.send(st1, 'u1');
  check('1a 事件已落条且 reqId 已打标', st1.eventLog!.events.length === 1 && !!st1.eventLog!.events[0].reqId);
  const ev1 = st1.eventLog!.events[0];
  check('1b 幕序一致：事件 turn 指向本轮主持消息', ev1.turn === 1 && st1.messages[1]?.role === 'assistant', { turn: ev1.turn, roles: st1.messages.map(m => m.role) });
  check('1c 未打中断标记', ev1.interrupted === undefined);
  check('1d 无错误', errors.length === 0, errors);

  console.log('== 2. 工具执行前 abort ==');
  const st2 = newGameState();
  calls = [];
  responder = () => { throw abortErr(); };
  await engine.send(st2, 'u2');
  check('2a 无事件落条', !st2.eventLog || st2.eventLog.events.length === 0);
  check('2b 无主持消息（正文未伪造持久化）', st2.messages.length === 1 && st2.messages[0].role === 'user');
  check('2c 走中止提示而非报错', errors.length === 0 && notices.length > 0, { errors, notices });

  console.log('== 3. 工具执行成功后 abort ==');
  const st3 = newGameState();
  calls = [];
  stage = 0;
  responder = () => { stage++; return stage === 1 ? sseToolCalls({ name: 'tool_search', args: { query: 'ev_record' } }) : stage === 2 ? sseToolCalls({ name: 'ev_record', args: { kind: 'relief', summary: '王管事赠止血丹' } }) : (() => { throw abortErr(); })(); };
  await engine.send(st3, 'u3');
  check('3a 事件保留（不因中断删除，状态变更真实）', st3.eventLog!.events.length === 1 && st3.eventLog!.events[0].summary === '王管事赠止血丹');
  const ev3 = st3.eventLog!.events[0];
  check('3b 中断标记已打且 reqId 可追踪', ev3.interrupted === true && !!ev3.reqId, ev3);
  check('3c 幕序差异可追踪：turn 指向未出现的主持消息（user 孤儿化差异显式可查）', st3.messages[ev3.turn]?.role !== 'assistant', { turn: ev3.turn, roles: st3.messages.map(m => m.role) });
  check('3d 无主持消息', st3.messages.length === 1);

  console.log('== 4. 正文流式输出中 abort ==');
  const st4 = newGameState();
  calls = [];
  responder = () => sseThenAbort('正文开头……');
  await engine.send(st4, 'u4');
  check('4a 部分正文未伪造成已完成消息', st4.messages.length === 1 && st4.messages[0].role === 'user');
  check('4b 无工具事件（本轮无工具调用）', !st4.eventLog || st4.eventLog.events.length === 0);
  check('4c 中止路径无报错', errors.length === 0, errors);

  console.log('== 5. abort 后重新开始下一轮 ==');
  calls = [];
  stage = 0;
  responder = () => { stage++; return stage === 1 ? sseToolCalls({ name: 'tool_search', args: { query: 'ev_record' } }) : stage === 2 ? sseToolCalls({ name: 'ev_record', args: { kind: 'promise', summary: '新承诺' } }) : sse('本轮正文'); };
  await engine.send(st3, 'u5');
  check('5a 新一轮事件幕序与主持消息一致（turn=2 指向 assistant）',
    st3.eventLog!.events.length === 2 && st3.eventLog!.events[1].turn === 2 && st3.messages[2]?.role === 'assistant',
    { turns: st3.eventLog!.events.map(e => e.turn), roles: st3.messages.map(m => m.role) });
  check('5b 新事件未打中断标记', st3.eventLog!.events[1].interrupted === undefined);
  check('5c 旧中断事件标记保留、幕序未被改写', st3.eventLog!.events[0].interrupted === true && st3.eventLog!.events[0].turn === 1);
  check('5d 新旧事件 reqId 不同（请求级追踪）', st3.eventLog!.events[0].reqId !== st3.eventLog!.events[1].reqId);

  console.log('== 6. 存档重新加载后的事件一致性 ==');
  const slot = newSlot('中断测试');
  slot.state = st3;
  saveState(st3);
  loadSaves(); // 模拟应用重启：从 localStorage 重新解析
  const loaded = loadState()!;
  check('6a 中断标记与 reqId 经存档往返保留', loaded.eventLog!.events.length === 2
    && loaded.eventLog!.events[0].interrupted === true && !!loaded.eventLog!.events[0].reqId
    && loaded.eventLog!.events[1].interrupted === undefined, loaded.eventLog);
  check('6b 幕序与标记逐字节一致', JSON.stringify(loaded.eventLog!.events) === JSON.stringify(st3.eventLog!.events));

  console.log('== 7. 单元：reqId 打标窗口与中断标记 ==');
  const u = newGameState();
  beginEventRequest('RX');
  appendEvent(u, { kind: 'relief', summary: '窗口内', turn: 1, source: 'ai' });
  endEventRequest();
  appendEvent(u, { kind: 'relief', summary: '窗口外', turn: 1, source: 'ai' });
  check('7a 登记期内写入打 reqId、结束后不打', u.eventLog!.events[0].reqId === 'RX' && u.eventLog!.events[1].reqId === undefined, u.eventLog!.events.map(e => e.reqId));
  check('7b markInterruptedEvents 命中 1 条', markInterruptedEvents(u, 'RX') === 1 && u.eventLog!.events[0].interrupted === true);
  check('7c 幂等：重复标记返回 0', markInterruptedEvents(u, 'RX') === 0 && markInterruptedEvents(u, '不存在的请求') === 0);
  check('7d 空档安全', markInterruptedEvents(newGameState(), 'R') === 0);

  console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
  if (failCount > 0) throw new Error(failCount + ' 项断言失败');
}

main().catch(e => { console.error('测试执行异常：', e); throw e; });
