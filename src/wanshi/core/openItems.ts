import { isLifeRoundPair, parseSummaryBlock } from './historySummary';
import type { GameState, OpenItem } from '../types';

/**
 * 未了结的钩子与承诺（v1.3.25）：程序记的账，模型不用背。
 * 每轮末模型在 [摘要] 块里写新立的（「新钩子：…，N轮内」「新承诺：…，N轮内」），
 * 程序给号（钩子#3 / 承诺#2），下一轮起把未了结的清单（带到期情况）注入提示词；
 * 兑现了模型在 [摘要] 里写「#N已兑现」，程序把那条标已了结。
 * 只认显式写法：没写「新」的那句当成模型自己复述的旧账，不另立新号（防每轮重复建号）；
 * 旧轮、旧档的钩子/承诺只在摘要散文里，没有程序账，不回填。
 * 提醒不是拦截：到期的只在清单里标出来，由模型本轮兑现或交代原因，程序不拦、不改数。
 */

export const OPEN_ITEMS_HEADING = '# 未了结的事（程序记的账，照单办事，不用自己背）';
export const OPEN_ITEMS_MAX_BLOCK = 1200;
export const OPEN_ITEMS_MAX_SHOWN = 8;
export const OPEN_ITEM_MAX_TEXT = 200;

/** 人生轮计数：下标 <= assistantIndex 的完整人生轮有几轮（从 1 数）。 */
export function lifeRoundIndex(st: GameState, assistantIndex: number): number {
  let count = 0;
  for (let i = 1; i <= assistantIndex && i < st.messages.length; i++) {
    if (isLifeRoundPair(st, i)) count++;
  }
  return count;
}

/** 当前人生轮计数（全部已完轮次）。 */
export function currentLifeRound(st: GameState): number {
  return lifeRoundIndex(st, st.messages.length - 1);
}

function foldText(input: string): string {
  const s = input.replace(/\s+/gu, ' ').trim();
  if (s.length <= OPEN_ITEM_MAX_TEXT) return s;
  let cut = s.slice(0, OPEN_ITEM_MAX_TEXT - 1);
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return cut + '…';
}

function normKey(kind: OpenItem['kind'], text: string): string {
  return kind + '::' + foldText(text).replace(/[，。；、\s]+/gu, '');
}

export interface OpenItemCreate {
  text: string;
  /** 相对轮数（N 轮内）或绝对轮次（第 M 轮前），都没有为 null。 */
  deadlineIn: number | null;
  deadlineAbsolute: number | null;
}

export interface OpenItemParsed {
  creates: OpenItemCreate[];
  resolves: number[];
}

/**
 * 解析 [摘要] 里承诺/钩子字段的一行：按 ； 分段，各段三认一：
 * 「新钩子：…，N轮内」/「新承诺：…」→ 立新账；「#N已兑现」/「N号已兑现」/「#N已还」→ 了结；
 * 其余当成模型复述旧账，不动程序账。
 */
export function parseOpenItemField(value: string, kind: OpenItem['kind']): OpenItemParsed {
  const out: OpenItemParsed = { creates: [], resolves: [] };
  const label = kind === 'hook' ? '钩子' : '承诺';
  for (const raw of value.split(/[；;]/)) {
    const seg = raw.replace(/\s+/gu, ' ').trim();
    if (!seg) continue;
    const resolve = seg.match(/[#＃](\d+)\s*已(兑现|还)/) ?? seg.match(/(\d+)\s*号\s*已(兑现|还)/);
    if (resolve) {
      const id = Number(resolve[1]);
      if (id > 0 && !out.resolves.includes(id)) out.resolves.push(id);
      continue;
    }
    const created = seg.match(new RegExp(`^新${label}\\s*[：:]\\s*(.+)$`));
    if (!created) continue;
    let text = created[1].trim();
    let deadlineIn: number | null = null;
    let deadlineAbsolute: number | null = null;
    const rel = text.match(/(\d+)\s*轮内/);
    const abs = text.match(/第(\d+)\s*轮/);
    if (rel) deadlineIn = Number(rel[1]);
    else if (abs) deadlineAbsolute = Number(abs[1]);
    text = text.replace(/[，,]\s*(?:\d+\s*轮内|第\d+\s*轮[^，；]*)\s*$/, '').replace(/[，。；、\s]+$/u, '').trim();
    if (!text) continue;
    out.creates.push({ text: foldText(text), deadlineIn, deadlineAbsolute });
  }
  return out;
}

/** 每轮末跑一次：按本轮 [摘要] 块立新账、标了结；同一件事重复写只留一条；没 [摘要] 块什么都不做。 */
export function updateOpenItems(st: GameState, assistantIndex: number): void {
  if (!isLifeRoundPair(st, assistantIndex)) return;
  const content = st.messages[assistantIndex]?.content ?? '';
  const extras = parseSummaryBlock(content);
  if (!extras.promise && !extras.hook) return;
  if (!Array.isArray(st.openItems)) st.openItems = [];
  const round = lifeRoundIndex(st, assistantIndex);
  const seen = new Set(st.openItems.filter(item => item.status === 'open').map(item => normKey(item.kind, item.text)));
  const parsed: { kind: OpenItem['kind']; parsed: OpenItemParsed }[] = [];
  if (extras.promise) parsed.push({ kind: 'promise', parsed: parseOpenItemField(extras.promise, 'promise') });
  if (extras.hook) parsed.push({ kind: 'hook', parsed: parseOpenItemField(extras.hook, 'hook') });
  for (const { parsed: p } of parsed) {
    for (const id of p.resolves) {
      const item = st.openItems.find(entry => entry.id === id && entry.status === 'open');
      if (item) item.status = 'done';
    }
  }
  let nextId = st.openItems.reduce((max, entry) => Math.max(max, entry.id), 0) + 1;
  for (const { kind, parsed: p } of parsed) {
    for (const create of p.creates) {
      const key = normKey(kind, create.text);
      if (seen.has(key)) continue;
      seen.add(key);
      const deadlineRound = create.deadlineIn != null
        ? round + create.deadlineIn
        : create.deadlineAbsolute;
      st.openItems.push({
        id: nextId++,
        kind,
        text: create.text,
        deadlineRound: deadlineRound ?? null,
        createdRound: round,
        status: 'open',
      });
    }
  }
}

function remainingText(item: OpenItem, round: number): string {
  if (item.deadlineRound == null) return '没写期限';
  const remaining = item.deadlineRound - round;
  if (remaining > 1) return `${remaining}轮后到期`;
  if (remaining === 1) return '下轮到期';
  if (remaining === 0) return '本轮到期';
  return `已过期${-remaining}轮，本轮必须兑现或交代原因`;
}

/** 提示词里注入的未了结清单：逾期的在前，再按到期先后、号排；没有未了结的返回空数组。 */
export function openItemLines(st: GameState): string[] {
  const open = (st.openItems ?? []).filter(item => item.status === 'open');
  if (!open.length) return [];
  const round = currentLifeRound(st);
  const remainingOf = (item: OpenItem): number => (item.deadlineRound ?? Number.POSITIVE_INFINITY) - round;
  const sorted = [...open].sort((a, b) => {
    const ra = remainingOf(a);
    const rb = remainingOf(b);
    if ((ra < 0) !== (rb < 0)) return ra < 0 ? -1 : 1;
    if (ra !== rb) return ra - rb;
    return a.id - b.id;
  }).slice(0, OPEN_ITEMS_MAX_SHOWN);
  const lines = sorted.map(item =>
    `${item.kind === 'hook' ? '钩子' : '承诺'}#${item.id}：${item.text}（${remainingText(item, round)}）`);
  lines.push('兑现了在 [摘要] 里写「#N已兑现」，新立的写「新钩子：…，N轮内」「新承诺：…，N轮内」。');
  return lines;
}
