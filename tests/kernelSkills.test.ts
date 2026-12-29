// v1.3.71 skills：按 DSH skill 包的形状做技能系统——名与描述常驻、正文按需加载。
// 验收：注册表 3 个技能（正文按需读取）；技能名录进提示词、正文不进；
// 模型按名读技能，读到的正文随工具回执进当轮下一圈请求；不加载时提示词里不含正文。
import { expect, test} from 'bun:test';
import { Engine} from '../src/wanshi/core/engine';
import { execTool} from '../src/wanshi/core/tools';
import { buildToolInstructions, requestContext} from '../src/wanshi/core/prompt';
import { directToolScopes} from '../src/wanshi/core/tools';
import { SKILLS, getSkill, listSkillSummaries, skillNames, renderSkillBody} from '../src/wanshi/core/kernel/skills';
import { saveApiProfile} from '../src/wanshi/core/storage';
import { newGameState, type GameState} from '../src/wanshi/types';

const mem = new Map<string, string>();
const ls = {
getItem: (k: string) => (mem.has(k)? (mem.get(k) as string): null),
setItem: (k: string, v: string) => { mem.set(String(k), String(v));},
removeItem: (k: string) => { mem.delete(String(k));},
};
(globalThis as unknown as Record<string, unknown>).localStorage = ls;
(globalThis as unknown as Record<string, unknown>).window = { localStorage: ls};
saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm'});

const encoder = new TextEncoder();
let responder: (index: number) => unknown = () => sseText('正文');
let fetchCalls = 0;
const requestBodies: string[] = [];
(globalThis as unknown as Record<string, unknown>).fetch = async (_url: unknown, init?: { body?: unknown}) => {
fetchCalls++;
if (typeof init?.body === 'string') requestBodies.push(init.body);
return responder(fetchCalls - 1);
};

const frame = (choice: object) => `data: ${JSON.stringify({ choices: [choice]})}\n\n`;
function streamOf(payload: string): ReadableStream<Uint8Array> {
return new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close();}});
}
function sseText(text: string): unknown {
const payload = frame({ delta: { content: text}, index: 0})
+ frame({ delta: {}, finish_reason: 'stop'})
+ 'data: [DONE]\n\n';
return new Response(streamOf(payload), { headers: { 'content-type': 'text/event-stream' } });
}
function sseToolCalls(calls: { name: string; args: Record<string, unknown>}[]): unknown {
const tcs = calls.map((c, i) => ({ index: i, id: 'c' + i, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args)}}));
const payload = frame({ delta: { tool_calls: tcs}, index: 0})
+ frame({ delta: {}, finish_reason: 'tool_calls'})
+ 'data: [DONE]\n\n';
return new Response(streamOf(payload), { headers: { 'content-type': 'text/event-stream' } });
}

function parsed(body: string): { tools?: { function?: { name?: string}}[]; messages?: { role?: string; content?: string}[]} {
return JSON.parse(body);
}
function systemText(body: string): string {
return parsed(body).messages?.[0]?.content?? '';
}
function toolContents(body: string): string[] {
return (parsed(body).messages?? []).filter(m => m.role === 'tool').map(m => m.content?? '');
}

const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路:: 往灯城去:: steady\n[选] 回头看看:: 确认没人跟踪:: steady';
const LOOSE = { maxToolCallsPerStep: 10, maxNoProgressSteps: 3};

function engine() {
const errors: string[] = [];
const done = { calls: 0};
const eng = new Engine({
onAttempt() {}, onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
onError(t) { errors.push(t);}, onNotice() {},
onDone(_raw, complete, _idx, noteSaved) { done.calls++; if (complete) noteSaved?.();},
onPlanChange() {},
}, { budgetConfig: LOOSE});
eng.getWorlds = () => [];
return { eng, errors, done};
}

// 正文独有句（只在 storyBook 按需章节与技能正文里，不在常驻合同里）：
// 断言「不加载时提示词不含技能正文」用。对话七法的句子本就常驻合同，不能当标记。
const BODY_ONLY = ['一拳打空，人会前冲半步', '只埋不收就是欠债'];

test('注册表：首批 3 个技能，名与描述齐全，正文不强制场面配额', () => {
expect(SKILLS.map(s => s.name)).toEqual(['写打斗', '写对话', '写悬念']);
expect(skillNames()).toEqual(['写打斗', '写对话', '写悬念']);
for (const skill of SKILLS) {
expect(skill.description.length).toBeGreaterThan(0);
expect(skill.body.length).toBeGreaterThan(50);
}
// 校对按需指导，不再要求先填场面信息或按章节轮换钩子。
expect(getSkill('写打斗')!.body).toContain('改变下一步行动');
expect(getSkill('写打斗')!.body).not.toContain('三种感官');
expect(getSkill('写打斗')!.body).toContain('一拳打空，人会前冲半步');
expect(getSkill('写对话')!.body).toContain('潜台词优先');
expect(getSkill('写对话')!.body).toContain('问了 A 答 B');
expect(getSkill('写悬念')!.body).not.toContain('13 选 1');
expect(getSkill('写对话')!.body).toContain('不给人物分配固定小动作');
expect(getSkill('写悬念')!.body).toContain('反转靠回收');
expect(getSkill('不存在')).toBeUndefined();
// 名录只给名与描述，不含正文。
const summaries = listSkillSummaries();
expect(summaries).toHaveLength(3);
for (const summary of summaries) expect('body' in summary).toBe(false);
expect(renderSkillBody(getSkill('写对话')!)).toContain('对话接得上就让人直接说');
expect(renderSkillBody(getSkill('写对话')!)).toContain('当轮有效');
});

test('提示词：技能名录进说明段、正文不进；没传名录时不含技能', () => {
const st: GameState = newGameState();
st.phase = 'life';
const scopes = directToolScopes(st.genre, st.phase);
const guide = buildToolInstructions(new Set(['tool_search']), scopes, listSkillSummaries());
expect(guide).toContain('写打斗：');
expect(guide).toContain('写对话：');
expect(guide).toContain('写悬念：');
expect(guide).toContain('用 read_skill 按名读正文，当轮有效。');
for (const line of BODY_ONLY) expect(guide).not.toContain(line);
// read_skill 本身在 direct 清单里。
expect(guide).toContain('read_skill：');
// 没传名录：说明段照旧，不含技能名录（read_skill 自身的 scope 行里有“技能”二字，不在此列）。
const plain = buildToolInstructions(new Set(['tool_search']), scopes);
expect(plain).not.toContain('写打斗');
expect(plain).not.toContain('想用哪个技能');
// requestContext 透传：不传名录时 required.toolGuide 里不含技能名录。
const ctx = requestContext(st, false, 'A', '继续', '', [], undefined, new Set(['tool_search']), scopes);
expect(ctx.required.toolGuide).not.toContain('写打斗');
});

test('引擎：模型按名读「写对话」，正文进下一圈请求、当轮正文照常保存', async () => {
const st: GameState = newGameState();
st.phase = 'life';
fetchCalls = 0;
requestBodies.length = 0;
responder = (i: number) => {
if (i === 0) return sseToolCalls([{ name: 'read_skill', args: { name: '写对话'}}]);
return sseText(PROSE);
};
const run = engine();
await run.eng.send(st, '继续', { slotId: 'kernel-skills', logicalId: Symbol()});
expect(run.errors).toEqual([]);
expect(fetchCalls).toBe(2);
// 第 0 圈请求：系统提示词有名录、无正文。
const firstSystem = systemText(requestBodies[0]!);
expect(firstSystem).toContain('写对话：');
expect(firstSystem).not.toContain('【技能：');
for (const line of BODY_ONLY) expect(firstSystem).not.toContain(line);
// 第 1 圈请求：工具回执里有技能正文，模型当轮能看到。
const replies = toolContents(requestBodies[1]!);
expect(replies.some(r => r.includes('对话接得上就让人直接说') && r.includes('问了 A 答 B'))).toBe(true);
// 正文照常提交保存。
expect(st.messages.at(-1)?.content).toContain('山风吹过');
}, 10000);

test('引擎：不加载技能时，提示词里不含技能正文', async () => {
const st: GameState = newGameState();
st.phase = 'life';
fetchCalls = 0;
requestBodies.length = 0;
responder = () => sseText(PROSE);
const run = engine();
await run.eng.send(st, '继续', { slotId: 'kernel-skills-noop', logicalId: Symbol()});
expect(run.errors).toEqual([]);
expect(fetchCalls).toBe(1);
const firstSystem = systemText(requestBodies[0]!);
expect(firstSystem).toContain('写对话：');
expect(firstSystem).not.toContain('【技能：');
for (const line of BODY_ONLY) expect(firstSystem).not.toContain(line);
}, 10000);

test('直接调 read_skill：名写错回可用名录，写对回正文', () => {
const st: GameState = newGameState();
const missing = execTool(st, 'read_skill', { name: '写打架'});
expect(missing).toBe('技能不存在，可用技能：写打斗、写对话、写悬念');
const empty = execTool(st, 'read_skill', {});
// 缺参时通用参数校验先于 handler 打回（既有行为，与 read_story 缺 section 一致）。
expect(empty).toContain('缺少必要参数');
const hit = execTool(st, 'read_skill', { name: '写悬念'});
expect(hit).toContain('先兑现玩家刚才的查问');
expect(hit).toContain('反转靠回收');
expect(hit).toContain('只埋不收就是欠债');
});
