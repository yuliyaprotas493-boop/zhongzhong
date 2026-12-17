import type { GameEvent, GameState } from '../types';
import { unframedLines } from './kernel/proseFraming';
import { visibleMarkedProse } from '../protocol/proseMarker';

export function proseLines(text: string): string[] { return [...unframedLines(text)].filter(isProseLine); }
export function hasProse(text: string): boolean { for (const line of unframedLines(text)) if (isProseLine(line)) return true; return false; }

const OUTCOMES = ['有推进', '已兑现', '放弃', '失效'] as const;
const LIMIT = 2;
const MARKER = '\n【钩子工作单】';
type Outcome = typeof OUTCOMES[number];
type HookUpdate = { action: '开局债' | '已亮相硬钩' | Outcome; ref: string; trigger: string };

export function readHookSummary(summary: string): { fact: string; update?: HookUpdate } {
  const index = summary.lastIndexOf(MARKER);
  if (index < 0) return { fact: summary };
  try {
    const update = parseUpdate(JSON.parse(summary.slice(index + MARKER.length)));
    if (update) return { fact: summary.slice(0, index), update };
  } catch {}
  return { fact: summary };
}

function parseUpdate(raw: unknown): HookUpdate | undefined {
  if (!raw || typeof raw !== 'object') return;
  const { action, ref, trigger } = raw as Record<string, unknown>;
  const opening = action === '开局债' || action === '已亮相硬钩';
  if (!opening && !OUTCOMES.some(value => value === action)) return;
  if (!opening && (typeof ref !== 'string' || !/^E[a-z0-9]+$/.test(ref))) return;
  const needsTrigger = opening || action === '有推进';
  if (needsTrigger && (typeof trigger !== 'string' || !trigger.trim() || trigger.length > 120 || /[\r\n]/.test(trigger))) return;
  return { action: action as HookUpdate['action'], ref: opening ? '' : ref as string, trigger: needsTrigger ? (trigger as string).trim() : '' };
}

export function isProseLine(line: string): boolean {
  // The visible narrative aliases are already supported by the transcript. Still reject a blank or directive-only body.
  const text = visibleMarkedProse(line) ?? line.trim();
  return !!text && !/^(?:#\s|>|\[[^\[\]]+\]|\[?$)/.test(text);
}

export interface HookItem {
  ref: string;
  source: GameEvent;
  latest: GameEvent;
  trigger: string;
  status: '提醒' | Outcome;
  result?: string;
}

const isOpen = (item: HookItem) => item.source.status !== 'closed' && item.latest.status !== 'closed'
  && (item.status === '提醒' || item.status === '有推进');

export function readHookWorklist(st: GameState): HookItem[] {
  const items = new Map<string, HookItem>();
  const verified = new Map<number, boolean>();
  for (const event of st.eventLog?.events ?? []) {
    if (event.source !== 'ai' || event.kind !== 'foreshadow' || event.interrupted || event.status === 'void') continue;
    const { fact, update } = readHookSummary(event.summary);
    if (!update) continue;
    if (!verified.has(event.turn)) {
      const message = st.messages[event.turn];
      verified.set(event.turn, message?.role === 'assistant' && hasProse(message.content));
    }
    if (!verified.get(event.turn)) continue;
    if (!update.ref) {
      items.set(event.id, { ref: event.id, source: event, latest: event, trigger: update.trigger, status: '提醒' });
      continue;
    }
    const item = items.get(update.ref);
    if (!item || !isOpen(item) || event.turn <= item.latest.turn) continue;
    item.latest = event;
    item.status = update.action as Outcome;
    item.trigger = update.trigger;
    if (!isOpen(item)) item.result = fact;
  }
  return [...items.values()];
}

export function hookEventSummary(st: GameState, fact: string, raw: unknown): { ok: true; summary: string } | { ok: false; reason: string } {
  const update = parseUpdate(raw);
  if (st.phase !== 'life') return { ok: false, reason: '不在人生阶段' };
  if (!update) return { ok: false, reason: 'hook 参数不对（动作、引用或下一条件缺失或超长）' };
  if (!fact) return { ok: false, reason: '事实为空' };
  if (fact.length > 120 || /[\r\n]/.test(fact)) return { ok: false, reason: '事实超过 120 字或含换行' };
  const items = readHookWorklist(st);
  const pending = (st.eventLog?.events ?? []).filter(event => event.turn === st.messages.length && !event.interrupted && event.status !== 'void')
    .map(event => readHookSummary(event.summary).update).filter(value => value !== undefined);
  if (update.ref) {
    const item = items.find(value => value.ref === update.ref && isOpen(value));
    if (!item) return { ok: false, reason: '找不到该引用（可能已结案或不存在）' };
    if (pending.some(value => value.ref === update.ref)) return { ok: false, reason: '本轮已报过同一引用' };
    if (readHookSummary(item.latest.summary).fact === fact || readHookSummary(item.source.summary).fact === fact) return { ok: false, reason: '与已登记的事实重复' };
  } else if (update.action === '开局债') {
    if (!st.openingDraws?.length) return { ok: false, reason: '本局没有开局底牌' };
    if (items.some(item => readHookSummary(item.source.summary).update?.action === update.action)) return { ok: false, reason: '开局债已登记过' };
    if (pending.some(value => value.action === update.action)) return { ok: false, reason: '本轮已报过开局债' };
  } else {
    const count = items.filter(item => isOpen(item) && readHookSummary(item.source.summary).update?.action === update.action).length;
    if (count + pending.filter(value => value.action === update.action).length >= LIMIT) return { ok: false, reason: '同类硬钩已满 ' + LIMIT + ' 条额度' };
  }
  return { ok: true, summary: fact + MARKER + JSON.stringify(update) };
}

export function buildHookContext(st: GameState, focus: string): string {
  const items = readHookWorklist(st).filter(isOpen);
  const relevant = (item: HookItem) => Number([...item.source.entities ?? [], ...item.latest.entities ?? []]
    .some(name => name.length >= 2 && focus.includes(name)) || focus.includes(item.ref));
  items.sort((left, right) => relevant(right) - relevant(left) || right.latest.turn - left.latest.turn);
  if (!items.length) return '';
  const completed = new Map<number, number>();
  let scenes = 0;
  st.messages.forEach((message, index) => {
    if (message.role === 'assistant' && message.turnKind !== 'meta' && hasProse(message.content)) completed.set(index, ++scenes);
  });
  return '# 钩子工作单（只读，以下提醒不是新进展；只挑与本轮因果相符的一条）\n' + items.map(item =>
    `${item.ref}｜${item.status}｜来源：已完成第 ${completed.get(item.source.turn)} 轮 ${readHookSummary(item.source.summary).fact}` +
    `｜最近变化：第 ${completed.get(item.latest.turn)} 轮 ${item.latest.id} ${readHookSummary(item.latest.summary).fact}` +
    `｜已过 ${scenes - (completed.get(item.source.turn) ?? scenes)} 轮｜下个条件：${item.trigger}｜结案：未结`).join('\n');
}
