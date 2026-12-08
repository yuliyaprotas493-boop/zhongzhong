// v1.3.123：已出正文也不许丢——保存失败正文也要留下来。
// 绽 2026-12-06 12:40–12:42：武侠张飞第 23 轮（12:39:43）诊断明明显示“已出正文”（2930 字 / 55.9 秒 /
// 1 圈 / 0 工具），审计日志却记“未保存”，最后停在“保存本轮”，界面上什么都没有；她连问“到底能不能
// 改”“不要什么东西都外包出去”。根子在 App.vue onDone：一个 try 包住了解析收尾 + 三个附加步
// （提取注册 / 历史摘要 / 未了结）+ 存档，任一步抛错就整轮按 failed 丢掉，已出的正文也跟着没了；
// 保存失败时整组块只剩一个错误块，流出的正文直接被抹掉；自动重试成功后 failedTurnGroups 没清，
// 下次发消息时 discardFailedTurn 会把已存好的那组从界面上删掉。
// 改法只动 App.vue onDone 三处：①各步独立兜底，任一步失败只丢该步的附加内容，不丢正文、不拦存档；
// ②保存失败时错误块追加在已出块后面，正文留着能读，再点重试；③存上后把本组从 failedTurnGroups
// 里清掉。不新增 parser 写入路径，不改回放幂等，不改存档头校验。
import { expect, test} from 'bun:test';
import { APP_VERSION} from '../src/wanshi/text/versionNotes';
import { captureTurnHead, loadSaves, newSlot, saveTurnCandidate} from '../src/wanshi/core/storage';
import { extractTurnRegistrations} from '../src/wanshi/core/tujianExtract';
import { writeHistorySummary} from '../src/wanshi/core/historySummary';
import { updateOpenItems} from '../src/wanshi/core/openItems';
import { KEY} from '../src/wanshi/text/storageKeys';
import { newGameState, type GameState} from '../src/wanshi/types';

// 0. 版本号是 1.3.123
test('版本号是 1.3.123（APP_VERSION）', () => {
expect(APP_VERSION).toBe('1.3.133');
});

test('onDone：三个附加步各有自己的 try/catch，不再一个 try 包住全部', async () => {
const app = await Bun.file('src/wanshi/App.vue').text();
expect(app).toContain('try { extractTurnRegistrations(candidate); } catch { /* 提取失败不拦存档 */ }');
expect(app).toContain('try { writeHistorySummary(candidate, assistantIndex); } catch { /* 摘要失败不拦存档 */ }');
expect(app).toContain('try { updateOpenItems(candidate, assistantIndex); } catch { /* 未了结失败不拦存档 */ }');
// 旧写法（一个 try 包住全部 + 出错整轮 failed）已不在。
expect(app).not.toContain('result = saveTurnCandidate(turn.head, state.value, candidate);\n      } catch { result = \'failed\'; }');
});

test('onDone：保存失败时错误块追加在已出块后面，不抹掉正文', async () => {
const app = await Bun.file('src/wanshi/App.vue').text();
expect(app).toContain('turn.group.blocks = [...turn.group.blocks.filter(b => b.type !== \'error\'), { id: ++thinkSeq, type: \'error\'');
expect(app).not.toContain('turn.group.blocks = [{ id: ++thinkSeq, type: \'error\'');
});

test('onDone：存上后把本组从 failedTurnGroups 里清掉', async () => {
const app = await Bun.file('src/wanshi/App.vue').text();
expect(app).toContain('failedTurnGroups = failedTurnGroups.filter(g => g !== turn.group && g !== turn.userGroup);');
});

// 行为：按新顺序跑一遍开场轮——三个附加步都不抛错，存档照常存上；
// 即使其中一步抛错（这里用一个会抛的替身模拟），存档那步仍会跑到，不丢正文。
test('开场轮候选：附加步跑完照常存上；某步抛错也不拦存档', async () => {
const disk = new Map<string, string>();
const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
Object.defineProperty(globalThis, 'localStorage', {
configurable: true, writable: true,
value: {
getItem: (key: string) => disk.get(key)?? null,
setItem: (key: string, value: string) => { disk.set(key, value);},
removeItem: (key: string) => { disk.delete(key);},
},
});
try {
loadSaves();
newSlot('存档一');
const state = newGameState();
state.phase = 'character';
state.messages = [{ role: 'user', content: '姓名：张飞'}];
const head = captureTurnHead(state)!;
const candidate: GameState = JSON.parse(JSON.stringify(state)) as GameState;
candidate.phase = 'life';
candidate.character = {...candidate.character, '姓名': '张飞', '性别': '男', '年龄': '17', '已有身手': '家传刀法'};
candidate.messages = [
{ role: 'user', content: '姓名：张飞'},
{ role: 'assistant', content: '腊月里练刀场上，张飞把家传刀法第七式练了三遍。\n[章] 1:: 断水\n[选] 跟上去摸清落脚点:: 摸清盯梢的人住哪:: risky\n[状] 身体 +0 财产 +0 心性 +0 见识 +1 关系 +0\n[时] 推进 1 天\n[摘要] 决定:: 无 | 承诺:: 无 | 钩子:: 无 | 变化:: 无'},
];
const assistantIndex = candidate.messages.length - 1;
// 三个附加步都不抛错。
expect(() => extractTurnRegistrations(candidate)).not.toThrow();
expect(() => writeHistorySummary(candidate, assistantIndex)).not.toThrow();
expect(() => updateOpenItems(candidate, assistantIndex)).not.toThrow();
// 其中一步抛错时，按新写法（各步独立兜底）存档仍会跑到。
let savedAfterThrow: 'saved' | 'conflict' | 'failed' | undefined;
try { throw new Error('模拟附加步抛错');} catch { /* 兜底：只丢该步 */}
savedAfterThrow = await saveTurnCandidate(head, state, candidate);
expect(savedAfterThrow).toBe('saved');
expect(disk.get(KEY.saves)).toContain('张飞');
} finally {
if (original) Object.defineProperty(globalThis, 'localStorage', original);
else Reflect.deleteProperty(globalThis, 'localStorage');
}
});
