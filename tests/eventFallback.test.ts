// EVENT-FIX-03 fallback 模式记忆注入测试（Node 直跑，零测试框架依赖）
// 覆盖：正常模式/ fallback 模式下卷宗与事件的 engine.send 实际注入（mock fetch 捕获请求体）、
//       空事件/空卷宗兼容、注入预算、两种模式记忆区一致性、导演合同常驻。
// 运行：npx esbuild tests/eventFallback.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { Engine } from '../src/wanshi/core/engine';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { buildMemoryContext, buildSystemPrompt, FALLBACK_PROMPT } from '../src/wanshi/core/prompt';
import { CORE_PROMPT } from '../src/wanshi/text/corePrompt';
import { appendEvent } from '../src/wanshi/core/eventLog';
import { EVENT_INJECT_MAX_CHARS } from '../src/wanshi/core/eventLog';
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
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + String(extra).slice(0, 300) : '')); }
}

/* —— mock fetch：捕获请求体，按脚本返回响应 —— */
interface Call { url: string; body: { messages: { role: string; content: string }[]; tools?: unknown } }
const encoder = new TextEncoder();
let calls: Call[] = [];
let responder: (index: number) => unknown = () => sse('正文');
function sse(text: string): unknown {
  const payload = 'data: ' + JSON.stringify({ choices: [{ delta: { content: text }, index: 0 }] }) + '\n\n'
    + 'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\n'
    + 'data: [DONE]\n\n';
  const stream = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close(); } });
  return { ok: true, status: 200, body: stream, text: async () => '' };
}
const err400 = (): unknown => ({ ok: false, status: 400, body: null, text: async () => 'no tools' });
(globalThis as unknown as Record<string, unknown>).fetch = async (url: unknown, init: { body: string }) => {
  const i = calls.length;
  calls.push({ url: String(url), body: JSON.parse(init.body) });
  return responder(i);
};

/* —— 接口配置（engine.send 经 loadSettings 读取） —— */
saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

/* —— Engine 与测试状态 —— */
const errors: string[] = [];
const engine = new Engine({
  onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
  onError(t) { errors.push(t); }, onNotice() {}, onDone() {},
});
engine.getWorlds = () => [];

function seed(): GameState {
  const st = newGameState();
  st.messages = [{ role: 'user', content: 'u1' }];
  st.chronicle = { 人物志: '赵继安：剑修，与主角有旧。' };
  (st as unknown as { loadedRules: unknown[] }).loadedRules = [{ section: '主持总则', content: '## 主持总则内容' }];
  appendEvent(st, { kind: 'promise', summary: '与赵继安约定护送药材', entities: ['赵继安'], importance: 3, turn: 1, source: 'ai' });
  return st;
}

console.log('== 1. buildMemoryContext 单元：空态兼容 ==');
{
  check('1a 空卷宗 + 空事件 → 返回空串', buildMemoryContext(newGameState()) === '');
  const onlyCh = newGameState();
  onlyCh.chronicle = { 人物志: 'X' };
  const m = buildMemoryContext(onlyCh);
  check('1b 空事件 → 仅卷宗层', m.includes('# 剧情卷宗') && !m.includes('# 剧情事件'));
}

console.log('== 2. 两种模式共用导演合同 ==');
{
  const st = seed();
  const system = buildSystemPrompt(st, []);
  check('2a 旧规则仍在，导演合同优先', system.includes('## 主持总则内容') && system.includes('冲突裁决'));
  check('2b 两种系统提示都有导演合同，工具模式节已随 v2.1 删掉', system.includes('妄想目标')
    && FALLBACK_PROMPT.includes('妄想目标') && !system.includes('# 本轮工具模式') && !FALLBACK_PROMPT.includes('# 本轮工具模式'));
}

async function main() {
console.log('== 3. engine.send 正常模式：卷宗/事件/规则/工具 ==');
{
  const st = seed();
  calls = [];
  responder = () => sse('正文一段');
  await engine.send(st, '继续');
  check('3a 1 次 HTTP 调用且带 tools', calls.length === 1 && Array.isArray(calls[0].body.tools), calls.length);
  const sys = calls[0].body.messages[0].content;
  // 162：中间 1/3 已换 v3，system 以宪法前 1/3 开头，不再是全文。
  check('3b system 以宪法前 1/3 开头（中间 1/3 已换 v3）', sys.startsWith(CORE_PROMPT.slice(0, Math.floor(CORE_PROMPT.length / 3))));
  check('3c 注入卷宗', sys.includes('# 剧情卷宗') && sys.includes('赵继安：剑修'));
  check('3d 注入事件', sys.includes('# 剧情事件') && sys.includes('与赵继安约定护送药材'));
  check('3e 注入已载入规则', sys.includes('# 已载入规则'));
  check('3f 无错误', errors.length === 0, errors);
}

console.log('== 4. engine.send fallback 模式（首轮 400 → 无工具重试） ==');
{
  const st = seed();
  calls = [];
  let httpCalls = 0;
  responder = () => { httpCalls++; return httpCalls === 1 ? err400() : sse('正文二段'); };
  await engine.send(st, '继续二');
  check('4a 400 后无工具重试（共 2 次 HTTP）', httpCalls === 2 && calls.length === 2, httpCalls);
  check('4b 首轮带 tools、次轮不带（不伪装工具能力）', Array.isArray(calls[0].body.tools) && calls[1].body.tools === undefined);
  const sys = calls[1].body.messages[0].content;
  // P2-9：生产降级合同是 fallbackPromptFor(FALLBACK_PROMPT)（中段有替换）+ 交易规则，整体不等于 FALLBACK_PROMPT，
  // 字符前缀比对已失效；改按构成比对——降级系统含无工具合同首行，且与正常组装路径不同。
  check('4c system = FALLBACK_PROMPT + 记忆上下文（而非 buildSystemPrompt 路径）', sys.includes('# 本轮无工具') && sys !== buildSystemPrompt(st, []));
  check('4d fallback 注入卷宗', sys.includes('# 剧情卷宗') && sys.includes('赵继安：剑修'));
  check('4e fallback 注入事件', sys.includes('# 剧情事件') && sys.includes('与赵继安约定护送药材'));
  check('4f fallback 不注入已载入规则（内嵌手册，避免重复）', !sys.includes('# 已载入规则'));
  check('4g 无错误（仅 onNotice 降级提示）', errors.length === 0, errors);
}

{
  const st = newGameState();
  st.phase = 'life';
  st.cultivation = { realm: '炼气', realmTier: '九层', updatedAtTurn: 0 };
  st.messages = [{ role: 'assistant', content: '你看到了灵脉洞府。\n[选] 问基础功法\n[选] 去升仙大会' }];
  calls = [];
  responder = index => index === 0 ? err400() : sse('正文');
  await engine.send(st, '问基础功法和升仙大会', { choice: {
    sourceIndex: 0, selected: [{ title: '问基础功法', detail: '可打听炼丹师的丹方' }], freeText: '问筑基丹', advanceOnly: false,
  } });
  check('4h 正常及降级请求都只从原输入、已选标题和上轮正文匹配设定卡', calls.length === 2 && calls.every(({ body }) => {
    const system = body.messages[0].content;
    return ['foundation-pill', 'basic-manual', 'spirit-cave'].every(id => system.includes(`【${id}】`))
      && ['sect-enrollment', 'alchemist'].every(id => !system.includes(`【${id}】`))
      && system.includes('境界：炼气·九层');
  }));
  check('4i 锚点和卡片不进入已保存的玩家消息', !st.messages[1]?.content.includes('炼气·九层') && !st.messages[1]?.content.includes('【basic-manual】'));
}

console.log('== 5. 空事件/空卷宗：两种模式均无空层标记 ==');
{
  const bare = newGameState();
  bare.messages = [{ role: 'user', content: 'u' }];
  calls = [];
  responder = () => sse('x');
  await engine.send(bare, 'go');
  const sys1 = calls[0].body.messages[0].content;
  check('5a 正常模式无卷宗/事件区', !sys1.includes('# 剧情卷宗') && !sys1.includes('# 剧情事件'));
  calls = [];
  let n = 0;
  responder = () => { n++; return n === 1 ? err400() : sse('x'); };
  await engine.send(bare, 'go');
  const sys2 = calls[1].body.messages[0].content;
  check('5b fallback 无卷宗/事件区', !sys2.includes('# 剧情卷宗') && !sys2.includes('# 剧情事件'));
}

function eventSection(prompt: string): string {
  return prompt.match(/^# 剧情事件[^\n]*\n(?:(?!^# ).*\n?)*/m)?.[0].trimEnd() ?? '';
}

console.log('== 6. 超出事件注入预算（fallback 同受预算约束） ==');
{
  const st = newGameState();
  st.messages = [{ role: 'user', content: 'u' }];
  for (let t = 1; t <= 300; t++) appendEvent(st, { kind: 'world', summary: '流水' + t, turn: t, source: 'auto' });
  calls = [];
  let n = 0;
  responder = () => { n++; return n === 1 ? err400() : sse('x'); };
  await engine.send(st, 'go');
  const sys = calls[1].body.messages[0].content;
  const section = eventSection(sys);
  check('6a fallback 事件区仍在注入预算内', section.startsWith('# 剧情事件') && section.length <= EVENT_INJECT_MAX_CHARS, section.length);
}

console.log('== 7. 两种模式记忆区一致性 ==');
{
  const st = seed();
  calls = [];
  responder = () => sse('x');
  await engine.send(st, 'a');
  const sys1 = calls[0].body.messages[0].content;
  const mem1 = sys1.slice(sys1.indexOf('# 剧情卷宗'));
  calls = [];
  let n = 0;
  responder = () => { n++; return n === 1 ? err400() : sse('x'); };
  await engine.send(st, 'b');
  const sys2 = calls[1].body.messages[0].content;
  const mem2 = sys2.slice(sys2.indexOf('# 剧情卷宗'));
  // 卷宗层自 11-23 起两种模式有意不同：正常模式注入索引、fallback 注入全文（fallback 无工具可按需读）；
  // 事件区两种模式必须逐字节一致。
  const ev1 = eventSection(sys1);
  const ev2 = eventSection(sys2);
  check('7a 两种模式事件区逐字节一致', ev1 === ev2 && ev1.includes('# 剧情事件'), ev1.slice(0, 120));
  check('7b 正常模式卷宗走索引、fallback 走全文', mem1.includes('# 剧情卷宗索引') && mem2.includes('赵继安：剑修，与主角有旧。') && !mem2.includes('# 剧情卷宗索引'), mem2.slice(0, 120));
}

console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
}

main().catch(e => { console.error('测试执行异常：', e); throw e; });
