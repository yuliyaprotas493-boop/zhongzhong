// 提示词与程序口径防回潮：危机键值行、状态解析、创角随便、品级可选、组装去重。
import assert from 'node:assert';
import { readCrisis, commitConsequences } from '../src/wanshi/core/crisis.ts';
import { applyStats } from '../src/wanshi/protocol/parser.ts';
import { validateCreationFieldValues } from '../src/wanshi/genui/creationContract.ts';
import { CORE_CONTRACT } from '../src/wanshi/text/coreContract.ts';
import { COMPONENTS_BOOK } from '../src/wanshi/text/componentsBook.ts';
import { OPENING_CONTRACT, CORE_CONTRACT_FINAL_VIEW } from '../src/wanshi/text/fallbackPrompt.ts';
import { dedupeContractFinal } from '../src/wanshi/core/experiment/promptShrink.ts';
import { detectAIRPSignal, detectStrategySignal } from '../src/wanshi/core/optionalModuleSignal.ts';
import { ensureTujian, upsertEntry, upsertLadder } from '../src/wanshi/core/tujian.ts';
import { newGameState } from '../src/wanshi/types.ts';

const crisisText = '桥头火势逼近，退路只剩窄巷。\n[险] danger=grave retreat=open leverage=窄巷\n```wanshi-ui\n{"schema":"wanshi-composition","version":1,"state":{},"root":{"type":"Text","props":{"text":"走哪边"}}}\n```';
const crisis = readCrisis(crisisText);
assert.equal(crisis?.danger, 'grave');
assert.equal(crisis?.leverage, '窄巷');

const st = newGameState('modern');
st.phase = 'life';
const before = st.stats.health;
applyStats('身体:2 · 身体:+20 · 财产-3', st);
assert.equal(st.stats.health, Math.min(100, before + 15));
assert.equal(st.stats.wealth, 27);

const delegated = validateCreationFieldValues('modern', { 称呼: '随便' });
assert.equal(delegated.ok, true);
assert.ok(delegated.text.includes('补齐'));

assert.ok(!OPENING_CONTRACT.includes('姓名、性别、年龄、身手'));
assert.ok(CORE_CONTRACT.includes('[议] 身体:+n'));
assert.ok(CORE_CONTRACT.includes('采纳后程序立即落账'));
assert.ok(!CORE_CONTRACT.includes('未变写“沿用”） | 变化'));
assert.ok(COMPONENTS_BOOK['输出协议'].includes('[果] 事件行除外'));
assert.ok(!COMPONENTS_BOOK['输出协议'].includes('创角一轮定案'));
const deduped = dedupeContractFinal(CORE_CONTRACT, CORE_CONTRACT_FINAL_VIEW);
assert.ok(deduped.length < CORE_CONTRACT.length);
assert.ok(!deduped.includes('收笔三条最终红线'));

const off = { chronicle: { 适配表: '恋爱模式：独占式恋爱关\n规则博弈：关' } };
assert.equal(detectAIRPSignal(off, ''), false);
assert.equal(detectStrategySignal(off, '想个谋划', '陷阱'), false);
const on = { chronicle: { 适配表: '恋爱模式：独占式恋爱开\n规则博弈：开' } };
assert.equal(detectAIRPSignal(on, ''), true);
assert.equal(detectStrategySignal(on, '', ''), true);

const reg = ensureTujian(st);
upsertEntry(reg, { name: '旧车站', kind: '地点', grade: '', desc: '城西的旧车站', createdTurn: 1 });
assert.equal(reg.entries['旧车站'].grade, '');
upsertLadder(reg, '物品', { name: '凡品', rank: 1, color: '#a9a59b' });
assert.deepEqual(reg.ladders['物品'].find(g => g.name === '凡品').tiers, ['下品', '中品', '上品', '极品']);

const consequenceState = newGameState('modern');
consequenceState.phase = 'life';
commitConsequences(consequenceState, '[果] 不是JSON', 1, { ruling: 'success', declaredCrisis: true, reqId: 'r1', names: ['陆青'] });
assert.equal(consequenceState.eventLog.events.length, 1);

console.log('prompt-conflicts PASS');
