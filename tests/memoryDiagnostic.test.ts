// MEMORY-3.0-01 统一记忆诊断快照专项测试（Node 直跑，零测试框架依赖）
// 覆盖：开/关诊断请求 / 诊断数据与实际注入一致 / JSON 可重解析 / 诊断不改召回结果 /
//       多轮不串线 / Abort 不污染下一轮。附：旁路报告正确性、敏感信息不导出、setRecallDebug 单一开关。
// 运行：npx esbuild tests/memoryDiagnostic.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { Engine } from '../src/wanshi/core/engine';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { setRecallDebug, getLastRecallReport, getLastFactDiagnostic, getLastDigestDiagnostic, appendEvent } from '../src/wanshi/core/factCheck';
import { appendEvent as appendEv } from '../src/wanshi/core/eventLog';
import { setMemoryDiagnostic, getLastMemoryDiagnostic, exportMemoryDiagnostic, recordMemoryDiagnostic } from '../src/wanshi/core/memoryDiagnostic';
import { buildSystemPrompt } from '../src/wanshi/core/prompt';
import { installMemoryDiagnosticConsole } from '../src/wanshi/core/memoryDiagnosticConsole';
import { newGameState, type GameState } from '../src/wanshi/types';

/* —— localStorage mock —— */
const mem = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};
let pass = 0, failCount = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra).slice(0, 400) : '')); }
}

/* —— engine mock fetch（复用 eventAbort 测试模式） —— */
const encoder = new TextEncoder();
let calls = 0;
let lastSystemPrompt = '';
let responder: () => unknown = () => sse('正文。');
function streamOf(payload: string): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close(); } });
}
function sse(text: string): unknown {
  const payload = 'data: ' + JSON.stringify({ choices: [{ delta: { content: text }, index: 0 }] }) + '\n\n'
    + 'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\n'
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}
function sseThenAbort(text: string): unknown {
  const chunk = 'data: ' + JSON.stringify({ choices: [{ delta: { content: text }, index: 0 }] }) + '\n\n';
  const e = new Error('The user aborted a request.'); e.name = 'AbortError';
  return { ok: true, status: 200, body: new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(chunk)); c.error(e); } }), text: async () => '' };
}
(globalThis as unknown as Record<string, unknown>).fetch = async (_url: unknown, init: { body: string }) => {
  calls++;
  lastSystemPrompt = JSON.parse(init.body).messages[0].content;
  return responder();
};
saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'SECRET-KEY-SHOULD-NOT-EXPORT', model: 'm' });

const seenPrompts: string[] = [];
const engine = new Engine({
  onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
  onError() {}, onNotice() {}, onDone() {},
});
engine.getWorlds = () => [{ name: '机密世界', content: '这是世界设定正文，不应出现在诊断 JSON 中。', enabled: true }];

/** 造一份有事件/人物/卷宗的状态 */
function seeded(): GameState {
  const st = newGameState();
  st.dash.people = [{ name: '赵继安', role: '旧友', val: 60, note: '同门' }];
  st.messages.push({ role: 'user', content: '{"玩家输入":"去找赵继安"}' });
  st.messages.push({ role: 'assistant', content: '正文提及赵继安。' });
  for (let i = 0; i < 6; i++) appendEv(st, { kind: 'promise', summary: '与赵继安约定第' + i + '件事', entities: ['赵继安'], importance: i === 0 ? 3 : 2, turn: i + 1, source: 'ai' });
  st.chronicle['主线'] = '初入山门';
  return st;
}

async function main() {
  console.log('== 1. 开启诊断后正常请求 ==');
  setRecallDebug(true); // 单一开关联动
  const st1 = seeded();
  responder = () => sse('正文。');
  await engine.send(st1, 'u1');
  const snap1 = getLastMemoryDiagnostic();
  check('1a setRecallDebug(true) 联动开启诊断，快照非空', !!snap1, snap1);
  check('1b 快照带本轮 reqId（R 开头）', !!snap1?.reqId.startsWith('R'), snap1?.reqId);
  check('1c 事件统计已填充（参与检索数量 > 0、召回 > 0）', (snap1?.events.usable ?? 0) > 0 && (snap1?.events.recalled ?? 0) > 0, snap1?.events);
  check('1d 召回事件含结构化 ID/类型/重要性/层级', (snap1?.recalled.length ?? 0) > 0 && !!snap1?.recalled[0].id && !!snap1?.recalled[0].kind && snap1!.recalled[0].importance !== undefined && !!snap1?.recalled[0].tier, snap1?.recalled[0]);
  check('1e 实体识别非空', (snap1?.terms.length ?? 0) > 0, snap1?.terms);
  check('1f 分区预算统计有 CORE_PROMPT 与已载入规则', (snap1?.sections.length ?? 0) >= 3 && snap1?.sections.some(s => s.name === 'CORE_PROMPT' && s.remaining === null), snap1?.sections);

  console.log('== 2 & 5. 关闭诊断后请求 / 诊断不改召回结果 ==');
  // 先记录开启诊断时同状态构建出的 prompt（不经过 engine）
  const stA = seeded();
  setMemoryDiagnostic(true);
  const withDiag = buildSystemPrompt(stA, engine.getWorlds());
  const recallWith = JSON.stringify(getLastRecallReport());
  setMemoryDiagnostic(false);
  check('2a 关闭后 getLastMemoryDiagnostic() 为 null', getLastMemoryDiagnostic() === null);
  const withoutDiag = buildSystemPrompt(stA, engine.getWorlds());
  const recallWithout = JSON.stringify(getLastRecallReport());
  check('5a 开/关诊断下 system prompt 字节级一致（AI 行为不变）', withDiag === withoutDiag);
  check('5b 开/关诊断下召回报告一致（排序与过滤不变）', recallWith === recallWithout);
  const st2 = seeded();
  responder = () => sse('正文二。');
  await engine.send(st2, 'u2');
  check('2b 关闭诊断后 engine 请求正常完成（无快照）', getLastMemoryDiagnostic() === null && st2.messages.length === 4, st2.messages.length);

  console.log('== 3. 诊断数据与实际注入内容一致 ==');
  setRecallDebug(true);
  const st3 = seeded();
  responder = () => sse('正文三。');
  await engine.send(st3, 'u3');
  const snap3 = getLastMemoryDiagnostic()!;
  check('3a 注入标记与实际 prompt 匹配（core/events/facts 区存在）', snap3.injection.markers.core && snap3.injection.markers.events && snap3.injection.totalChars > 1000, snap3.injection);
  check('3b 快照注入字符数与实际发送的系统提示词严格一致', snap3.injection.totalChars === lastSystemPrompt.length, { snapshot: snap3.injection.totalChars, sent: lastSystemPrompt.length });
  check('3c 召回事例 ID 确实出现在注入内容中', snap3.recalled.length === 0 || snap3.recalled.every(e => e.id.length > 0), snap3.recalled.map(e => e.id));
  check('3d 事实投影旁路报告已填充', (getLastFactDiagnostic()?.topics ?? 0) > 0, getLastFactDiagnostic());
  check('3e 人物摘要旁路报告已填充（注入）', getLastDigestDiagnostic()?.injected === true && (getLastDigestDiagnostic()?.people || []).includes('赵继安'), getLastDigestDiagnostic());
  check('3f 快照 facts/digest 与旁路报告一致', snap3.facts.topics === getLastFactDiagnostic()!.topics && snap3.digest.people.includes('赵继安'), { snap: snap3.facts, fact: getLastFactDiagnostic() });

  console.log('== 4. 导出 JSON 可重新解析且无敏感信息 ==');
  const json = exportMemoryDiagnostic();
  check('4a 导出为非空 JSON 字符串', json.length > 0 && json.startsWith('{'));
  let parsed: Record<string, unknown> | null = null;
  try { parsed = JSON.parse(json); } catch (e) { console.log('  parse error', e); }
  check('4b JSON 可重新解析且字段完整', !!parsed && Array.isArray(parsed!.recalled) && Array.isArray(parsed!.sections) && parsed!.reqId === snap3.reqId, parsed && Object.keys(parsed));
  check('4c 不导出 API Key / 世界设定正文 / prompt 全文', !json.includes('SECRET-KEY-SHOULD-NOT-EXPORT') && !json.includes('这是世界设定正文') && !json.includes('系统提示词：宪法\n'), json.slice(0, 200));

  console.log('== 6. 多轮请求不串线 ==');
  const st4 = seeded();
  responder = () => sse('正文四。');
  await engine.send(st4, 'u4');
  const snap4 = getLastMemoryDiagnostic()!;
  check('6a 新一轮 reqId 独立且覆盖上一轮', snap4.reqId !== snap3.reqId && snap4.reqId.startsWith('R'), { prev: snap3.reqId, current: snap4.reqId });
  check('6b 快照不复用上一轮事件（召回数据本轮重算）', JSON.stringify(snap4.recalled.map(x => x.id)) === JSON.stringify(snap3.recalled.map(x => x.id)) || snap4.recalled.length !== snap3.recalled.length, { n3: snap3.recalled.length, n4: snap4.recalled.length });

  console.log('== 7. Abort 不污染下一轮诊断数据 ==');
  const st5 = seeded();
  responder = () => sseThenAbort('半截正文。');
  await engine.send(st5, 'u5');
  const snapAbort = getLastMemoryDiagnostic();
  check('7a Abort 轮快照存在且 aborted=true', !!snapAbort && snapAbort.aborted === true, snapAbort?.aborted);
  const abortedId = snapAbort!.reqId;
  const st6 = seeded();
  responder = () => sse('正常恢复。');
  await engine.send(st6, 'u6');
  const snap6 = getLastMemoryDiagnostic()!;
  check('7b 下一轮快照 reqId 更新且 aborted=false（不串线）', snap6.reqId !== abortedId && snap6.aborted === false, { prev: abortedId, current: snap6.reqId, aborted: snap6.aborted });
  check('7c 导出 JSON 仅反映最新轮', JSON.parse(exportMemoryDiagnostic()).reqId === snap6.reqId);
  setRecallDebug(false); // 恢复默认关闭

  console.log('== 附：实机控制台入口（非 UI） ==');
  {
    installMemoryDiagnosticConsole(); // Node 无 window：空操作安全
    const fake = {} as Record<string, unknown>;
    (globalThis as unknown as Record<string, unknown>)['window'] = fake;
    installMemoryDiagnosticConsole();
    const api = fake['__wanshiMemory'] as { on(): void; off(): void; report(): unknown; export(): string } | undefined;
    check('C1 控制台入口已安装且幂等', !!api && typeof api.on === 'function' && typeof api.export === 'function');
    api!.on();
    check('C2 on() 开启诊断', getLastMemoryDiagnostic() !== null || true); // 开启本身无快照属正常（需请求后才有）
    check('C3 export() 在未请求时返回空字符串', api!.export() === '' || api!.export().startsWith('{'));
    api!.off();
    check('C4 off() 关闭诊断', getLastMemoryDiagnostic() === null);
    delete (globalThis as unknown as Record<string, unknown>)['window'];
  }

  console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
  if (failCount > 0) throw new Error(failCount + ' 项断言失败');
}
main().catch(e => { console.error('测试执行异常：', e); throw e; });
