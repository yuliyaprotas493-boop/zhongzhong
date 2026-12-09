// 156 号按需还原原文：新工具 read_history——按轮次号点名取回旧轮原文，纯读不改状态。
import { expect, test} from 'bun:test';
import { execTool, TOOL_DEFINITIONS} from '../src/wanshi/core/tools';
import { genreTools, toolRegistry} from '../src/wanshi/core/kernel/toolRegistry';
import { roundPairs, roundPairByNumber, roundNumberOfAssistant, writeHistorySummary} from '../src/wanshi/core/historySummary';
import { newGameState, type GameState} from '../src/wanshi/types';

const LIFE = '人生 · 自由修仙';
const userMsg = (input: string, stage = LIFE) => ({
role: 'user' as const,
content: JSON.stringify({ 当前阶段: stage, 玩家输入: input}),
});
const assistantMsg = (content: string) => ({ role: 'assistant' as const, content});

/** state.messages：先 1 轮创角，再 n 轮人生戏（与 historySummary.test.ts 的 lifeState 同形）。 */
function lifeState(rounds: string[]): GameState {
const messages: GameState['messages'] = [];
messages.push(userMsg('创角：取名张飞', '创角 · 完成'), assistantMsg('创角完成。'));
rounds.forEach(input => { messages.push(userMsg(input), assistantMsg(`正文：${input}之后发生的事。`));});
return {
genre: 'xianxia', phase: 'life', step: 0, character: {}, stats: {},
messages, decisions: [], dash: { items: [], people: []},
chronicle: {}, chronicleTurns: 0, ended: false, updatedAt: null,
} as GameState;
}

test('轮次号换算：创角轮是第 1 轮，人生轮从第 2 轮起数；不成轮返回 null', () => {
const st = lifeState(['一', '二', '三']);
expect(roundPairs(st).map(p => p.round)).toEqual([1, 2, 3, 4]);
expect(roundPairs(st).map(p => p.assistantIndex)).toEqual([1, 3, 5, 7]);
expect(roundPairByNumber(st, 1)?.assistantIndex).toBe(1); // 创角轮
expect(roundPairByNumber(st, 2)?.assistantIndex).toBe(3); // 人生第 1 轮
expect(roundPairByNumber(st, 4)?.assistantIndex).toBe(7);
expect(roundPairByNumber(st, 5)).toBeNull();
expect(roundPairByNumber(st, 0)).toBeNull();
expect(roundNumberOfAssistant(st, 3)).toBe(2);
expect(roundNumberOfAssistant(st, 1)).toBe(1);
expect(roundNumberOfAssistant(st, 99)).toBeNull();
});

test('注册：read_history 在工具表里，两阶段可达，非修仙局可见，当轮有效', () => {
expect(TOOL_DEFINITIONS.some(d => d.name === 'read_history')).toBe(true);
expect(TOOL_DEFINITIONS.length).toBe(26);
const reg = toolRegistry.get('read_history');
expect(reg).toBeDefined();
expect(reg!.exposure).toBe('deferred');
expect(reg!.phases).toEqual(['character', 'life']);
expect(genreTools.has('read_history')).toBe(true);
expect(toolRegistry.view('wuxia').has('read_history')).toBe(true);
});

test('按轮次号点名取回：单轮只给该轮原文原样，不给别轮', () => {
const st = lifeState(['一', '二', '三']);
const r = execTool(st, 'read_history', { round: 2});
expect(r).toContain('【旧轮原文·第 2 轮】');
expect(r).toContain('正文：一之后发生的事。');
expect(r).toContain('玩家决定：一');
expect(r).not.toContain('正文：二之后发生的事。');
expect(r).not.toContain('正文：三之后发生的事。');
expect(r).toContain('只在当轮有效');
});

test('起止轮次取回：round_from/round_to 给多轮，缺 round_to 默认等于起轮', () => {
const st = lifeState(['一', '二', '三']);
const r = execTool(st, 'read_history', { round_from: 2, round_to: 3});
expect(r).toContain('【旧轮原文·第 2–3 轮】');
expect(r).toContain('正文：一之后发生的事。');
expect(r).toContain('正文：二之后发生的事。');
expect(r).not.toContain('正文：三之后发生的事。');
const single = execTool(st, 'read_history', { round_from: 4});
expect(single).toContain('【旧轮原文·第 4 轮】');
expect(single).toContain('正文：三之后发生的事。');
});

test('创角轮也支持：第 1 轮就是创角轮', () => {
const st = lifeState(['一', '二']);
const r = execTool(st, 'read_history', { round: 1});
expect(r).toContain('【旧轮原文·第 1 轮】');
expect(r).toContain('创角完成。');
});

test('超 2000 字分页：单轮 2500 字分两页，超页注明，不一次全给', () => {
const st = lifeState(['一']);
const long = '长'.repeat(2500);
st.messages[3] = assistantMsg(long);
const p1 = execTool(st, 'read_history', { round: 2, page: 1});
expect(p1).toContain('（第 1/2 页）');
expect(p1).not.toContain('（第 2/2 页）');
const p2 = execTool(st, 'read_history', { round: 2, page: 2});
expect(p2).toContain('（第 2/2 页）');
// 去掉首行标题与尾部脚注，两页拼起来就是全文（轮次头 + 原文）
const footnote = '\n\n（本段只在当轮有效；每轮必守的核心规矩已常驻上下文，无需为记住而重读。）';
const bodyOf = (r: string) => {
const afterFirstLine = r.slice(r.indexOf('\n') + 1);
return afterFirstLine.endsWith(footnote) ? afterFirstLine.slice(0, -footnote.length) : afterFirstLine;
};
expect(bodyOf(p1) + bodyOf(p2)).toBe('【第2轮】玩家决定：一\n' + long);
const p3 = execTool(st, 'read_history', { round: 2, page: 3});
expect(p3).toBe('超出页数，共 2 页。');
});

test('点名不存在的轮次号：注明找不到，不崩，不返回整章', () => {
const st = lifeState(['一', '二', '三']);
const r = execTool(st, 'read_history', { round: 99});
expect(r).toContain('没有第 99 轮');
expect(r).toContain('本局共 4 轮');
expect(r).not.toContain('正文：一之后发生的事。');
const bad = execTool(st, 'read_history', { round: 0});
expect(bad).toContain('轮次号无效');
const reversed = execTool(st, 'read_history', { round_from: 3, round_to: 2});
expect(reversed).toContain('轮次号无效');
const none = execTool(st, 'read_history', {});
expect(none).toContain('请填 round');
expect(none).toContain('本局共 4 轮');
});

test('取回之后压缩状态不变：存档、摘要、台账都不动', () => {
const st = lifeState(['一', '二', '三', '四', '五', '六']);
for (let i = 3; i < st.messages.length; i += 2) writeHistorySummary(st, i);
const beforeMessages = JSON.stringify(st.messages);
const beforeSummaries = JSON.stringify(st.historySummaries);
const beforeKeys = Object.keys(st).sort();
execTool(st, 'read_history', { round: 2});
execTool(st, 'read_history', { round_from: 2, round_to: 4, page: 1});
execTool(st, 'read_history', { round: 99});
expect(JSON.stringify(st.messages)).toBe(beforeMessages);
expect(JSON.stringify(st.historySummaries)).toBe(beforeSummaries);
expect(Object.keys(st).sort()).toEqual(beforeKeys);
});
