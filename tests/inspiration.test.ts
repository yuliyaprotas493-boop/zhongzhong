import { expect, test} from 'bun:test';
import { ensureInspirations, peekInspirations, inspirationLines, listInspirations} from '../src/wanshi/core/inspiration';
import { requestContext} from '../src/wanshi/core/prompt';
import { execTool} from '../src/wanshi/core/tools';
import { newGameState} from '../src/wanshi/types';
import { DIRECTOR_MANUAL } from '../src/wanshi/text/directorManual';

test('灵感库种子常驻：灵感1 未用、灵感2 已用，旧档不写回也能读到', () => {
const state = newGameState();
expect(state.inspirations).toBeUndefined();
const peeked = peekInspirations(state);
expect(peeked.entries['灵感1'].status).toBe('未用');
expect(peeked.entries['灵感1'].text).toBe('全城人每晚做同一个梦，只有主角记得');
expect(peeked.entries['灵感1'].usableAt).toBe('主角发现真相那段');
expect(peeked.entries['灵感2'].status).toBe('已用');
expect(peeked.entries['灵感2'].text).toBe('记忆可以存银行，主角的童年被人取走了');
expect(state.inspirations).toBeUndefined();
const lib = ensureInspirations(state);
expect(lib.entries['灵感1'].status).toBe('未用');
expect(lib.entries['灵感2'].status).toBe('已用');
expect(state.inspirations).toBe(lib);
});

test('inspire 新建/标已用（action 枚举），同名更新不动状态，坏参数打回', () => {
const state = {...newGameState(), phase: 'life' as const};
expect(execTool(state, 'inspire', { name: '灵感3', action: '新增', text: '井水倒流的那天，全城的水都记得', usableAt: '主角回城那段'}))
.toStartWith('已记灵感：灵感3');
expect(execTool(state, 'inspire', { name: '灵感3', action: '新增', text: '井水倒流的那天，全城的水都记得', usableAt: '主角回城那段'}))
.toStartWith('已更新灵感：灵感3');
expect(peekInspirations(state).entries['灵感3'].status).toBe('未用');
expect(execTool(state, 'inspire', { name: '', action: '新增', text: '空名字'})).toContain('缺少名字或内容');
expect(execTool(state, 'inspire', { name: '灵感4', action: '新增', text: ''})).toContain('缺少名字或内容');
expect(execTool(state, 'inspire', { name: '没有这条', action: '标已用', usedAt: '哪里'})).toContain('灵感库里没有');
expect(execTool(state, 'inspire', { name: '灵感3', action: '标已用', usedAt: '第 2 章'})).toStartWith('已标已用：灵感3');
const entry = peekInspirations(state).entries['灵感3'];
expect(entry.status).toBe('已用');
expect(entry.usedAt).toBe('第 2 章');
expect(listInspirations(state)).toContain('灵感3');
expect(listInspirations(state)).toContain('已用 2 条');
});

test('灵感库不限题材：非仙侠局也能新建与取用', () => {
const state = {...newGameState('wuxia'), phase: 'life' as const};
expect(execTool(state, 'inspire', { name: '灵感9', action: '新增', text: '镖局的镖旗一夜之间全换了颜色', usableAt: '主角接镖那段'}))
.toStartWith('已记灵感：灵感9');
expect(execTool(state, 'inspire', { name: '灵感9', action: '标已用', usedAt: '接镖'})).toStartWith('已标已用：灵感9');
});

test('每轮上下文里有灵感库：未用的在前，灵感库规则在导演手册里', () => {
for (const genre of ['xianxia', 'wuxia'] as const) {
const state = {...newGameState(genre), phase: 'life' as const};
const context = requestContext(state, false, 'A', '', '', []);
// v1.3.125 绽的短版：灵感库规则不在每轮合同里，挪到导演手册（模型按需读）。
expect(DIRECTOR_MANUAL).toContain('灵感库');
const tier = context.tiers.find(item => item.key === 'inspirations');
expect(tier).toBeDefined();
expect(tier!.lines.join('\n')).toContain('灵感1');
expect(tier!.lines.join('\n')).toContain('灵感2');
expect(inspirationLines(state).some(line => line.startsWith('灵感1'))).toBe(true);
}
});
