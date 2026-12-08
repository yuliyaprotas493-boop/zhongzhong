import { expect, test } from 'bun:test';
import { appendEvent, closeEvent, correctEvent, voidEvent } from '../src/wanshi/core/eventLog';
import { CHAPTER_SIZE } from '../src/wanshi/core/chapters';
import { hasNewMajorBreakthrough, isBreakthroughEvent, readMilestones, readStoryMilestones } from '../src/wanshi/core/milestones';
import { execTool } from '../src/wanshi/core/tools';
import { ensureTujian, upsertTask } from '../src/wanshi/core/tujian';
import { newGameState, type GameEvent, type GameState } from '../src/wanshi/types';

function life(): GameState {
  return { ...newGameState(), phase: 'life' };
}

function assistant(state: GameState, content: string) {
  state.messages.push({ role: 'user', content: '继续' }, { role: 'assistant', content });
}

function record(state: GameState, event: Pick<GameEvent, 'kind' | 'summary' | 'turn'> & Partial<GameEvent>) {
  return appendEvent(state, { source: 'ai', ...event }).event!;
}

const text = (milestone: ReturnType<typeof readMilestones>[number]) => milestone.summary.map(part => part.t).join('');

test('sorts by assistant message index, labels chapter spans and leaves protocol-only events unlinked', () => {
  const state = life();
  assistant(state, '山'.repeat(CHAPTER_SIZE - 4));
  assistant(state, '新宗门落成。');
  state.messages.push({ role: 'user', content: '继续' });
  upsertTask(ensureTujian(state), { name: '护送药材', state: '完成' });
  appendEvent(state, { kind: 'quest', summary: '任务「护送药材」完成', importance: 2, source: 'auto', turn: state.messages.length }); // 原工具自动记的那条
  state.messages.push({ role: 'assistant', content: '[账] 收 5 :: 卖药' });
  record(state, { turn: 3, kind: 'world', summary: '新宗门落成', at: 999 });

  const before = JSON.stringify(state);
  const milestones = readMilestones(state);
  expect(milestones.map(text)).toEqual(['新宗门落成', '任务「护送药材」完成']);
  expect(milestones.map(event => event.chapters)).toEqual([{ first: 1, last: 2 }, undefined]);
  expect(JSON.stringify(state)).toBe(before);
});

test('shows only the current visible correction and keeps closed historical facts', () => {
  const state = life();
  assistant(state, '青松院从此闭门。');
  const original = record(state, { turn: 1, kind: 'world', summary: '青松院从此闭门' });
  state.messages.push({ role: 'user', content: '继续' });
  const revision = correctEvent(state, original.id, { summary: '青松院闭门三日' }).revised!;
  state.messages.push({ role: 'assistant', content: '青松院闭门三日。' });
  state.messages.push({ role: 'user', content: '继续' });
  const latest = correctEvent(state, revision.id, { summary: '青松院闭门一日' }).revised!;
  state.messages.push({ role: 'assistant', content: '青松院闭门一日。' });
  closeEvent(state, latest.id, '内部备注');
  expect(readMilestones(state).map(event => [text(event), event.corrected])).toEqual([['青松院闭门一日', true]]);
  state.eventLog!.events = [latest];
  expect(readMilestones(state).map(text)).toEqual(['青松院闭门一日']);
  voidEvent(state, latest.id, '内容错误');
  expect(readMilestones(state)).toEqual([]);
});

test('does not reveal unconfirmed, interrupted, internal or ordinary minor events', () => {
  const state = life();
  assistant(state, '[思] 暗门通向禁地\n开局底牌是血债。\n导演备注见卷宗。\n灵剑待来人。\n今日送药。\n两人正式结盟。');
  record(state, { turn: 1, kind: 'world', summary: '暗门通向禁地', importance: 3 });
  record(state, { turn: 1, kind: 'world', summary: '开局底牌是血债', importance: 3 });
  record(state, { turn: 1, kind: 'world', summary: '导演备注见卷宗', importance: 3 });
  record(state, { turn: 1, kind: 'foreshadow', summary: '灵剑待来人', importance: 3 });
  record(state, { turn: 1, kind: 'relief', summary: '今日送药', importance: 2 });
  record(state, { turn: 1, kind: 'relationship', summary: '两人正式结盟', entities: ['甲', '乙'], importance: 3 });
  assistant(state, '两人反目成仇。\n失传剑诀现世。\n宗主已失踪。');
  record(state, { turn: 3, kind: 'relationship', summary: '两人反目成仇', entities: ['甲', '乙'], importance: 1 });
  record(state, { turn: 2, kind: 'world', summary: '失传剑诀现世' });
  record(state, { turn: 3, kind: 'world', summary: '宗主已失踪' }).interrupted = true;
  expect(readMilestones(state).map(text)).toEqual(['两人正式结盟']);
});

test('automatic realm changes need a positive public breakthrough with the matching target', () => {
  const state = life();
  assistant(state, '你成功突破至筑基中期。\n[境] 境界::筑基·中期');
  assistant(state, '你跌回炼气。\n[境] 境界::炼气');
  assistant(state, '你未能突破至结丹。\n[境] 境界::结丹');
  record(state, { turn: 1, kind: 'world', summary: '境界突破：筑基·中期', source: 'auto', importance: 3 });
  record(state, { turn: 3, kind: 'world', summary: '境界突破：炼气', source: 'auto', importance: 3 });
  record(state, { turn: 5, kind: 'world', summary: '境界突破：结丹', source: 'auto', importance: 3 });
  expect(readMilestones(state).map(text)).toEqual(['境界突破：筑基·中期']);
});

test('sounds only for a newly confirmed upward change in major realm', () => {
  const previous = life();
  previous.cultivation = { realm: '炼气', realmTier: '九层', updatedAtTurn: 0 };
  const saved = structuredClone(previous);
  saved.cultivation = { realm: '筑基', realmTier: '初期', updatedAtTurn: 1 };
  assistant(saved, '你正在冲击筑基初期。');
  const event = record(saved, { turn: 1, kind: 'world', summary: '境界突破：筑基·初期', source: 'auto', importance: 3 });
  expect(hasNewMajorBreakthrough(previous, saved, 1)).toBe(false);

  saved.messages[1].content = '你成功突破至筑基初期。';
  expect(hasNewMajorBreakthrough(previous, saved, 1)).toBe(true);
  expect(hasNewMajorBreakthrough(life(), saved, 1)).toBe(false);
  expect(hasNewMajorBreakthrough(saved, saved, 1)).toBe(false);
  expect(hasNewMajorBreakthrough(previous, saved, 3)).toBe(false);
  event.revises = 'prior-mistake';
  expect(hasNewMajorBreakthrough(previous, saved, 1)).toBe(false);
  delete event.revises;

  const regained = structuredClone(saved);
  assistant(regained, '你成功突破至筑基中期。');
  regained.cultivation = { realm: '筑基', realmTier: '中期', updatedAtTurn: 3 };
  record(regained, { turn: 3, kind: 'world', summary: '境界突破：筑基·中期', source: 'auto', importance: 3 });
  expect(hasNewMajorBreakthrough(previous, regained, 3)).toBe(false);
});

test('links only visible unambiguous person and item entries and never initializes an empty save', () => {
  const state = life();
  expect(readMilestones(state)).toEqual([]);
  expect(state.tujian).toBeUndefined();
  state.tujian = { ladders: {}, entries: {
    林清: { name: '林清', kind: '人物', grade: '凡品', desc: '', aliases: ['林师兄'] },
    青霜剑: { name: '青霜剑', kind: '剑', grade: '凡品', desc: '', archived: true },
    青玉符: { name: '青玉符', kind: '符箓', grade: '凡品', desc: '' },
  } };
  const summary = '林师兄将青霜剑与青玉符托付给阿元';
  assistant(state, summary + '。');
  record(state, { turn: 1, kind: 'item_transfer', summary, importance: 3, entities: ['林师兄', '青霜剑', '青玉符', '阿元'] });
  expect(readMilestones(state)[0].summary.flatMap(part => part.entry ? [part.entry.name] : [])).toEqual(['林清', '青玉符']);
});

test('links sect and place entries from visible events', () => {
  const state = life();
  state.tujian = { ladders: {}, entries: {
    青云宗: { name: '青云宗', kind: '宗门', grade: '凡品', desc: '' },
    落霞山: { name: '落霞山', kind: '地点', grade: '凡品', desc: '' },
  } };
  const summary = '阿元拜入青云宗，落霞山上传来钟声';
  assistant(state, summary + '。');
  record(state, { turn: 1, kind: 'world', summary, entities: ['青云宗', '落霞山'] });
  expect(readMilestones(state)[0].summary.flatMap(part => part.entry ? [part.entry.name] : [])).toEqual(['青云宗', '落霞山']);
});

test('breakthrough counts when the realm phrase sits inside a longer sentence', () => {
  const state = life();
  assistant(state, '你终于突破至筑基，从此踏入仙途。');
  assistant(state, '经过三天苦修，你终于突破至筑基。');
  assistant(state, '你正在突破至结丹。');
  assistant(state, '你未能突破至元婴。');
  record(state, { turn: 1, kind: 'world', summary: '境界突破：筑基', source: 'auto', importance: 3 });
  record(state, { turn: 3, kind: 'world', summary: '境界突破：筑基', source: 'auto', importance: 3 });
  record(state, { turn: 5, kind: 'world', summary: '境界突破：结丹', source: 'auto', importance: 3 });
  record(state, { turn: 7, kind: 'world', summary: '境界突破：元婴', source: 'auto', importance: 3 });
  expect(readMilestones(state).map(text)).toEqual(['境界突破：筑基', '境界突破：筑基']);
});

test('breakthrough matching ignores the small tier, checks every breakthrough in a sentence and blocks wider negations', () => {
  const state = life();
  assistant(state, '你终于突破至筑基，从此踏入仙途。');
  assistant(state, '你未能突破至结丹，却突破至筑基。');
  assistant(state, '你成功突破至筑基中期。');
  assistant(state, '你未能在三天之内突破至结丹。');
  assistant(state, '你没能在今夜突破至结丹。');
  assistant(state, '你还未突破至元婴。');
  assistant(state, '你未来可期，今日突破至筑基。');
  record(state, { turn: 1, kind: 'world', summary: '境界突破：筑基·初期', source: 'auto', importance: 3 });
  record(state, { turn: 3, kind: 'world', summary: '境界突破：筑基', source: 'auto', importance: 3 });
  record(state, { turn: 5, kind: 'world', summary: '境界突破：筑基·初期', source: 'auto', importance: 3 });
  record(state, { turn: 7, kind: 'world', summary: '境界突破：结丹', source: 'auto', importance: 3 });
  record(state, { turn: 9, kind: 'world', summary: '境界突破：结丹', source: 'auto', importance: 3 });
  record(state, { turn: 11, kind: 'world', summary: '境界突破：元婴', source: 'auto', importance: 3 });
  record(state, { turn: 13, kind: 'world', summary: '境界突破：筑基', source: 'auto', importance: 3 });
  expect(readMilestones(state).map(text)).toEqual([
    '境界突破：筑基·初期', '境界突破：筑基', '境界突破：筑基·初期', '境界突破：筑基',
  ]);
});

test('story milestones only take system-recorded realm breakthroughs, one per turn per realm', () => {
  const state = life();
  assistant(state, '你成功突破至筑基中期。\n[境] 境界::筑基·中期');
  assistant(state, '你成功突破至筑基后期。\n[境] 境界::筑基·后期');
  record(state, { turn: 1, kind: 'world', summary: '境界突破：筑基·中期', source: 'auto', importance: 3 });
  record(state, { turn: 1, kind: 'world', summary: '境界突破：筑基·中期', source: 'auto', importance: 3 });
  record(state, { turn: 3, kind: 'world', summary: '境界突破：筑基·后期', source: 'auto', importance: 3 });
  record(state, { turn: 3, kind: 'world', summary: '境界突破：筑基·后期', source: 'ai', importance: 3 });
  record(state, { turn: 3, kind: 'world', summary: '新宗门落成', source: 'auto', importance: 3 });

  const milestones = readMilestones(state);
  expect(milestones[0].turn).toBe(1);
  expect(milestones[0].plainSummary).toBe('境界突破：筑基·中期');

  const byTurn = readStoryMilestones(state);
  expect([...byTurn.keys()]).toEqual([1, 3]);
  expect(byTurn.get(1)!.map(item => item.summary)).toEqual(['境界突破：筑基·中期']);
  expect(byTurn.get(3)!.map(item => item.summary)).toEqual(['境界突破：筑基·后期']);
  expect(readStoryMilestones(life())).toEqual(new Map());
});

test('story milestones skip revised breakthroughs', () => {
  const state = life();
  assistant(state, '你成功突破至筑基中期。\n[境] 境界::筑基·中期');
  const event = record(state, { turn: 1, kind: 'world', summary: '境界突破：筑基·中期', source: 'auto', importance: 3 });
  expect(readStoryMilestones(state).get(1)).toHaveLength(1);
  correctEvent(state, event.id, { summary: '境界突破：筑基·中期' });
  expect(readStoryMilestones(state)).toEqual(new Map());
});

test('isBreakthroughEvent only matches auto world breakthrough summaries', () => {
  expect(isBreakthroughEvent({ source: 'auto', kind: 'world', summary: '境界突破：筑基' } as GameEvent)).toBe(true);
  expect(isBreakthroughEvent({ source: 'auto', kind: 'world', summary: '境界突破' } as GameEvent)).toBe(false);
  expect(isBreakthroughEvent({ source: 'ai', kind: 'world', summary: '境界突破：筑基' } as GameEvent)).toBe(false);
  expect(isBreakthroughEvent({ source: 'auto', kind: 'quest', summary: '境界突破：筑基' } as GameEvent)).toBe(false);
  expect(isBreakthroughEvent(null)).toBe(false);
  expect(isBreakthroughEvent(undefined)).toBe(false);
});
