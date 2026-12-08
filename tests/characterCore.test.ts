import { expect, test } from 'bun:test';
import { checkDirectorCompliance } from '../src/wanshi/core/directorCompliance';
import { auditDirectorTurn, readDirectorAuditOverview } from '../src/wanshi/core/directorLog';
import { requestContext } from '../src/wanshi/core/prompt';
import { budgetRequest } from '../src/wanshi/core/requestBudget';
import { buildExportPayload } from '../src/wanshi/core/saveIo';
import { execTool } from '../src/wanshi/core/tools';
import { characterCores, entryToTip, knownCharacterCoreRows, matchesTujianEntry, peekTujian, type CharacterCore } from '../src/wanshi/core/tujian';
import { BlockParser, newCtx, readNarrativeBlocks } from '../src/wanshi/protocol/parser';
import { DIRECTOR_LOG_KEY } from '../src/wanshi/text/storageKeys';
import { newGameState } from '../src/wanshi/types';

const person = { name: '沈青', kind: '人物', grade: '凡品', desc: '桥边的药师' };
const core = {
  known: { speech: '慢声短句' },
  hidden: {
    drive: '向恩师证明当年没有偷药', experiences: ['八岁在暗河失散', '师兄替他承了过'], fear: '怕水',
    maturity: '十二岁，心智未开', speech: '紧张时会学师兄的腔调', relationships: ['暗中给师兄寄药'],
  },
} satisfies CharacterCore;
const secrets = Object.values(core.hidden).flat();

function game(initialCore?: CharacterCore) {
  const state = { ...newGameState(), phase: 'life' as const };
  for (const category of ['人物', '地点']) {
    expect(execTool(state, 'tj_upsert_ladder', { category, name: '凡品', rank: 1, color: '#fff' })).toStartWith('已立档位');
  }
  expect(execTool(state, 'tj_upsert_entry', { ...person, core: initialCore })).toStartWith('已注册');
  return state;
}

test('人物内核通过工具写入和读取，非人物与改写请求被拒绝', () => {
  const state = game(core);
  const registry = peekTujian(state);
  expect(registry.entries[person.name].core).toEqual(core);
  const place = { ...person, name: '长桥', kind: '地点', core };
  expect(execTool(state, 'tj_upsert_entry', place)).toContain('只有人物条目');
  expect(registry.entries[place.name]).toBeUndefined();
  expect(execTool(state, 'tj_upsert_entry', { ...person, core: { hidden: { drive: '夺取药铺' } } })).toContain('只允许原样揭示');
  expect(execTool(state, 'tj_upsert_entry', { ...person, desc: '采药归来' })).toStartWith('已更新');
  expect(registry.entries[person.name].core).toEqual(core);
  expect(peekTujian(game()).entries[person.name].core).toBeUndefined();
});

test('Tooltip、搜索和下载导出逐字段隔离隐藏内核，本机数据保留', () => {
  const state = game(core);
  const entry = peekTujian(state).entries[person.name];
  const tip = JSON.stringify(entryToTip(entry));
  const exported = buildExportPayload({ id: 'core-test', name: '测试', state, savedAt: '' });
  for (const secret of secrets) {
    expect(tip).not.toContain(secret);
    expect(matchesTujianEntry(entry, secret)).toBe(false);
    expect(exported).not.toContain(secret);
  }
  // 人物气泡不带具体指标：已揭示的事实只在图鉴行里，不进气泡
  expect(tip).not.toContain(core.known.speech);
  expect(knownCharacterCoreRows(entry)).toContainEqual(['说话方式', core.known.speech]);
  expect(matchesTujianEntry(entry, core.known.speech)).toBe(true);
  expect(JSON.parse(exported).state.tujian.entries[person.name].core).toEqual({ known: core.known });
  expect(entry.core).toEqual(core);
});

test('同名重发揭示原条目，保留其他秘密和记忆，追加经历', () => {
  const state = game(core);
  const next = { known: { speech: core.hidden.speech, experiences: ['在桥边遇见了药师'] } };
  expect(execTool(state, 'tj_upsert_entry', { ...person, core: next })).toStartWith('已更新');
  const entry = peekTujian(state).entries[person.name];
  const { speech, ...untouched } = core.hidden;
  expect(entry.core).toEqual({ known: { speech: [core.known.speech, speech], experiences: next.known.experiences }, hidden: untouched });
  expect(entryToTip(entry).stats).toBeUndefined();
  expect(knownCharacterCoreRows(entry)).toContainEqual(['说话方式', speech]);
  expect(execTool(state, 'tj_upsert_entry', { ...person, core: { hidden: { speech } } })).toStartWith('已更新');
  expect(peekTujian(state).entries[person.name].core).toEqual(entry.core);
});

test.each([false, true])('两层人物内核进入必备请求上下文（无工具保底 %s）', full => {
  const state = game(core);
  const context = requestContext(state, full, 'A', '', '', []);
  const { systemText } = budgetRequest({}, context, [{ role: 'user', content: '去桥边' }], []);
  expect(context.required.characterCores.split('\n')).toHaveLength(2);
  for (const fact of [core.known.speech, ...secrets]) expect(systemText).toContain(fact);
});

function parsed(raw: string) {
  const context = newCtx({ ...newGameState(), phase: 'life' });
  new BlockParser(context).push(raw, true);
  return context.blocks;
}

test('一致性审计保留原文证据，只记不拦，审计界面隐藏内核内容', () => {
  const action = '沈青毫不迟疑地跳进水里。';
  const choices = Array.from({ length: 5 }, (_, index) => `[选] 方向${index + 1} :: 代价`).join('\n');
  const raw = `${action}\n${choices}`;
  const state = game(core);
  const registryCores = characterCores(peekTujian(state));
  const log = new Map<string, string>();
  const storage = { getItem: (key: string) => log.get(key) ?? null, setItem: (key: string, value: string) => log.set(key, value) };
  auditDirectorTurn({ turnId: 'core-test', raw, blocks: parsed(raw), characterCores: () => registryCores }, storage);
  const [entry] = JSON.parse(log.get(DIRECTOR_LOG_KEY)!);
  expect(entry.wouldBlock).toBe(false);
  expect(entry.checks).toContainEqual({ id: 'character-consistency', name: '人物一致性', status: 'failed',
    reason: '「沈青」这句言行与内核恐惧「怕水」冲突', evidence: action });
  expect(JSON.stringify(readDirectorAuditOverview(storage))).not.toContain(core.hidden.fear);

  const check = (text: string, cores?: Record<string, CharacterCore>) => checkDirectorCompliance({ raw: text,
    narrative: readNarrativeBlocks(text), blocks: parsed(text), characterCores: cores }).find(result => result.id === 'character-consistency');
  expect(check('沈青扶着栏杆，绕桥走了。', registryCores)?.status).toBe('passed');
  expect(check('沈青为了救弟弟，毫不迟疑地跳进水里。', registryCores)?.status).toBe('passed');
  expect(check(`沈青最想要的从来不是${core.hidden.drive}。`, registryCores)).toMatchObject({ status: 'failed', reason: expect.stringContaining(core.hidden.drive) });
  expect(check('沈青的心智向来成熟。', registryCores)).toMatchObject({ status: 'failed', reason: expect.stringContaining(core.hidden.maturity) });
  expect(check(action)?.status).toBe('passed');
});
