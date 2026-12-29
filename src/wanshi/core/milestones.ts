import type { EventKind, GameEvent, GameState } from '../types';
import { readNarrativeBlocks } from '../protocol/parser';
import { parseProse, scanProse, type ProseSeg } from '../protocol/tujianScan';
import { readChapters } from './chapters';
import { EV_KIND_LABELS, isEventShape } from './eventLog';
import { detectConflicts } from './factCheck';
import { realmPower } from './powerTable';
import { kindToCategory, peekTujian } from './tujian';

type ChapterTurns = ReturnType<typeof readChapters>['turns'];

export interface Milestone {
  id: string;
  turn: number;
  plainSummary: string;
  label: string;
  summary: ProseSeg[];
  corrected: boolean;
  chapters?: { first: number; last: number };
}

const milestoneKinds = new Set<EventKind>(['world', 'quest', 'relationship', 'death']);
const importantKinds = new Set<EventKind>(['relief', 'promise', 'item_transfer', 'betrayal', 'desire']);
const internalText = /开局底牌|导演(?:备注|手记|批注)|【钩子工作单】/;
const emptyRegistry = { entries: {}, ladders: {} };
const plain = (text: string) => parseProse(text, emptyRegistry, () => null).map(part => part.t).join('');
const normalized = (text: string) => text.normalize('NFKC').replace(/\s/gu, '').replace(/[。.!！]+$/u, '');

const stripTier = (text: string) =>
  text.replace(/(?:初期|中期|后期|大圆满|巅峰|圆满|[一二三四五六七八九十]+层)$/u, '');

function confirmedBreakthrough(summary: string, sentences: string[]): boolean {
  const target = summary.match(/^境界突破[：:](.+)$/u)?.[1];
  if (!target) return false;
  // 比境界时去掉小境界再比：正文“筑基”和摘要“筑基·初期”是同一个境界。
  const realm = stripTier(normalized(target).replace(/[·・]/gu, ''));
  return sentences.some(sentence => {
    const text = sentence.replace(/[·・]/gu, '');
    // 一句里可能有两处“突破”（先说没突破成、后说突破了），每处都算；
    // “未能/没能/正在/想要突破”这种没突破成的，不算。
    const pattern = /突破(?:至|到|进入)[：:]?/gu;
    let hit: RegExpExecArray | null;
    while ((hit = pattern.exec(text)) !== null) {
      const before = text.slice(Math.max(0, hit.index - 8), hit.index);
      if (/未能|未曾|还未|并未|从未|尚未|没有|还没|无法|不能|没能|正在|试图|想要|企图|如果|若是|是否|差点|险些/u.test(before)) continue;
      const after = stripTier(text.slice(hit.index + hit[0].length));
      if (after === realm || after.startsWith(realm)) return true;
    }
    return false;
  });
}

export function hasNewMajorBreakthrough(previous: GameState, saved: GameState, turn: number): boolean {
  if (previous.phase !== 'life' || saved.phase !== 'life') return false;
  const cultivation = saved.cultivation;
  if (!cultivation?.realm || !previous.cultivation?.realm) return false;
  const before = realmPower(previous.cultivation.realm)?.value;
  const after = realmPower(cultivation.realm)?.value;
  if (before === undefined || after === undefined || after <= before) return false;

  const { realm, realmTier } = cultivation;
  const summary = `境界突破：${realm}${realmTier ? `·${realmTier}` : ''}`;
  const priorIds = new Set(previous.eventLog?.events.map(event => event.id));
  const events = saved.eventLog?.events;
  if (!events?.some(event => event.turn === turn && event.source === 'auto' && event.kind === 'world'
    && event.summary === summary && !priorIds.has(event.id))) return false;

  const confirmed = new Set(readMilestones(saved).filter(item => !item.corrected).map(item => item.id));
  const reached = events.filter(event => {
    if (event.source !== 'auto' || event.kind !== 'world' || !confirmed.has(event.id)) return false;
    const realm = /^境界突破[：:]([^·・]+)/u.exec(event.summary)?.[1];
    return realm !== undefined && (realmPower(realm)?.value ?? 0) >= after;
  });
  return reached.some(event => event.turn === turn && event.summary === summary && !priorIds.has(event.id))
    && !reached.some(event => event.turn < turn || priorIds.has(event.id));
}

export function readMilestones(state: GameState, turns: ChapterTurns = readChapters(state).turns, pick?: (event: GameEvent) => boolean): Milestone[] {
  if (state.phase === 'character' || !Array.isArray(state.eventLog?.events)) return [];
  const events = state.eventLog.events.filter(isEventShape).map(event => event.entities === undefined || Array.isArray(event.entities)
    ? event : { ...event, entities: undefined });
  if (!events.length) return [];
  const pending = new Set(detectConflicts({ ...state, eventLog: { events } }).pending.map(({ event }) => event.id));
  const replacements = new Set(events.flatMap(event => event.status === 'void' && event.revisedBy ? [event.revisedBy] : []));
  const registry = peekTujian(state);
  const entries = Object.fromEntries(Object.entries(registry.entries).filter(([, entry]) => entry && !entry.archived
    && ['人物', '物品', '宗门', '地点'].includes(kindToCategory(entry.kind))));
  const sentencesByTurn = new Map<number, string[]>();

  function sentencesAt(event: GameEvent): string[] {
    const cached = sentencesByTurn.get(event.turn);
    if (cached) return cached;
    const message = state.messages[event.turn];
    const sentences = message?.role === 'assistant' && typeof message.content === 'string' && turns.has(event.turn)
      ? readNarrativeBlocks(message.content).flatMap(block => block.kind === 'prose'
        ? plain(block.text).split(/[。！!\n]/u).map(normalized) : [])
      : [];
    sentencesByTurn.set(event.turn, sentences);
    return sentences;
  }

  return events.sort((left, right) => left.turn - right.turn).flatMap(event => {
    if ((pick && !pick(event)) || event.status === 'void' || event.revisedBy || event.interrupted || pending.has(event.id)
      || !Number.isInteger(event.turn) || event.turn < 0 || internalText.test(event.summary)
      || !(milestoneKinds.has(event.kind) || (event.importance === 3 && importantKinds.has(event.kind)))) return [];

    const message = state.messages[event.turn];
    const sentences = sentencesAt(event);
    const summary = plain(event.summary).trim();
    const fact = normalized(summary);
    const task = event.source === 'auto' && event.kind === 'quest' && /^任务「(.+)」(完成|失败)$/u.exec(summary);
    const recordedTask = task && message?.role === 'assistant' && Object.hasOwn(registry.tasks ?? {}, task[1])
      && registry.tasks?.[task[1]]?.state === task[2];
    const visibleTask = task && sentences.includes(normalized(task[1] + task[2]));
    const visible = event.source === 'auto' && event.kind === 'world'
      ? confirmedBreakthrough(summary, sentences)
      : !!fact && (sentences.includes(fact) || visibleTask || recordedTask);
    if (!visible) return [];

    const names = Array.isArray(event.entities) ? event.entities : [];
    const linkedEntries = Object.fromEntries(Object.entries(entries).flatMap(([key, entry]) => {
      const aliases = (Array.isArray(entry.aliases) ? entry.aliases : []).filter(alias => names.includes(alias)
        && !Object.values(entries).some(other => other !== entry && (other.name === alias
          || (Array.isArray(other.aliases) && other.aliases.includes(alias)))));
      return names.includes(entry.name) || aliases.length ? [[key, { ...entry, aliases }]] : [];
    }));
    return [{
      id: event.id,
      turn: event.turn,
      plainSummary: summary,
      label: EV_KIND_LABELS[event.kind],
      summary: scanProse(summary, { entries: linkedEntries, ladders: {} }),
      corrected: !!event.revises || replacements.has(event.id),
      chapters: message?.role === 'assistant' ? turns.get(event.turn) : undefined,
    }];
  });
}

export interface StoryMilestone {
  id: string;
  summary: string;
}

/** 叙事页里程碑只认这一种大事：游戏自己记下的境界突破（模型只说、没存档的不算）。 */
export function isBreakthroughEvent(event: GameEvent | null | undefined): boolean {
  return !!event && event.source === 'auto' && event.kind === 'world'
    && typeof event.summary === 'string' && /^境界突破[：:].+/u.test(event.summary);
}

/** 叙事页里程碑：按轮次分的境界突破，同一轮同一境界只留一条，已修订的不留。 */
export function readStoryMilestones(state: GameState, turns: ChapterTurns = readChapters(state).turns): Map<number, StoryMilestone[]> {
  const byTurn = new Map<number, StoryMilestone[]>();
  const seenIds = new Set<string>();
  const seenTurns = new Set<string>();
  if (!Array.isArray(state.eventLog?.events) || !state.eventLog.events.some(isBreakthroughEvent)) return byTurn;
  for (const item of readMilestones(state, turns, isBreakthroughEvent)) {
    const key = normalized(item.plainSummary).replace(/[·・]/gu, '').replace(/[:：]/gu, ':');
    const turnKey = item.turn + '|' + key;
    if (item.corrected || seenIds.has(item.id) || seenTurns.has(turnKey)) continue;
    seenIds.add(item.id);
    seenTurns.add(turnKey);
    const list = byTurn.get(item.turn) ?? [];
    list.push({ id: item.id, summary: item.plainSummary });
    byTurn.set(item.turn, list);
  }
  return byTurn;
}

/** 点叙事页里程碑后，跳到同一幕里写突破的那段正文，定位后聚焦。 */
export function jumpToMilestone(button: HTMLElement, milestone: StoryMilestone, center?: (node: HTMLElement) => void): void {
  const group = button.closest('.assistant-group');
  if (!group) return;
  const paragraphs = [...group.querySelectorAll('.prose-para')] as HTMLElement[];
  const target = (paragraphs.find(p => confirmedBreakthrough(milestone.summary, (p.textContent ?? '').split(/[。！!\n]/u).map(normalized)))
    ?? paragraphs[0] ?? group) as HTMLElement;
  if (!target.hasAttribute('tabindex')) {
    target.setAttribute('tabindex', '-1');
    target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true });
  }
  if (center) { center(target); return; }
  target.focus({ preventScroll: true });
  target.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
}
