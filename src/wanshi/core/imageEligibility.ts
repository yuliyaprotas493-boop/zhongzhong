import type { GameState } from '../types';
import { readCharacter } from './character';
import { kindToCategory, type TujianEntry } from './tujian';

// 生图门槛（2026-11-24 绽定）：在 5 个不同剧情事件里出现过，或资料记齐
const MIN_EVENT_COUNT = 5;
const DETAIL_LABELS = [
  '性别', '年龄及外貌年龄', '脸型与五官', '发型与发色', '体态',
  '服饰', '随身配件', '人物气质', '当前伤势或特殊状态',
];
// 非人物资料路：品阶（注册时已立档，看 grade 字段）+ 构成、来历、短板三项
const ITEM_DETAIL_LABELS = ['构成', '来历', '短板'];
const PLACEHOLDER_PREFIX = /^(未记录|未知|不详|暂无|待补|略|同上)/;
const MIN_DETAIL_LEN = 8;

export function protagonistName(state: GameState): string {
  const character = readCharacter(state);
  return [character.姓名, character.道号]
    .map(value => typeof value === 'string' ? value.trim() : '')
    .find(value => value && value !== '无' && value !== '待定') || '';
}

export function protagonistEntry(state: GameState): TujianEntry | undefined {
  const name = protagonistName(state);
  if (!name) return;
  const people = Object.values(state.tujian?.entries || {})
    .filter(entry => !entry.archived && kindToCategory(entry.kind) === '人物');
  const exact = people.find(entry => entry.name === name);
  if (exact) return exact;
  const matches = people.filter(entry => entry.aliases?.includes(name));
  return matches.length === 1 ? matches[0] : undefined;
}

/** 从条目介绍/备注/数值里按「标签：内容」抠出指定标签的详实内容（去标点空白后 ≥8 字，排除占位词） */
function collectDetails(entry: TujianEntry, labels: string[]): Map<string, string> {
  const details = new Map<string, string>();
  const fields = [entry.desc, entry.note || '', ...(Array.isArray(entry.stats) ? entry.stats
    .filter(item => Array.isArray(item) && typeof item[1] === 'string')
    .map(([label, value]) => `${label}：${value}`) : [])];
  for (const field of fields.join('\n').split(/[\n；;]/)) {
    const match = field.trim().match(/^([^：:]+)[：:]\s*(.+)$/);
    if (!match || !labels.includes(match[1].trim())) continue;
    const content = match[2].replace(/[\p{P}\p{Z}\p{S}]/gu, '');
    if ([...content].length >= MIN_DETAIL_LEN && !PLACEHOLDER_PREFIX.test(content)) {
      details.set(match[1].trim(), content);
    }
  }
  return details;
}

export function qualifiesForImage(state: GameState, entry: TujianEntry): boolean {
  const names = new Set([entry.name, ...(entry.aliases || [])]);
  let count = 0;
  for (const event of state.eventLog?.events || []) {
    if (event.status === 'void' || event.interrupted || !Number.isFinite(event.turn)
      || !event.entities?.some(name => names.has(name))) continue;
    count++;
  }
  if (count >= MIN_EVENT_COUNT) return true;
  if (kindToCategory(entry.kind) === '人物') {
    const details = collectDetails(entry, DETAIL_LABELS);
    return details.size === DETAIL_LABELS.length && new Set(details.values()).size === DETAIL_LABELS.length;
  }
  // 非人物：品阶已立档（grade 非空、非占位）+ 构成、来历、短板三项齐全且互不重复
  const grade = (entry.grade || '').trim();
  if (!grade || grade === '无' || PLACEHOLDER_PREFIX.test(grade)) return false;
  const details = collectDetails(entry, ITEM_DETAIL_LABELS);
  return details.size === ITEM_DETAIL_LABELS.length && new Set(details.values()).size === ITEM_DETAIL_LABELS.length;
}
