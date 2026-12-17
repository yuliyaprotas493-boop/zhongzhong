import { clipped, type Range } from '../ui/richText';
import type { GameState } from '../types';
import { readNarrativeBlocks } from '../protocol/parser';
import { parseProse,indexSnapshot } from '../protocol/tujianScan';
import { splitProse } from '../ui/prose';

export const CHAPTER_SIZE = 2000;

/** 本局单章字数：读 [卷宗] 适配表里的 [章节长度]，没填、填错或超出范围时用默认 2000。 */
export function chapterSize(state: Pick<GameState, 'chronicle'>): number {
  const table = state.chronicle?.['适配表'];
  if (typeof table === 'string') {
    const row = table.split('\n').find(line => line.includes('[章节长度]'));
    const num = row?.match(/(\d{3,5})\s*字?/)?.[1];
    const size = num ? parseInt(num, 10) : NaN;
    if (Number.isFinite(size) && size >= 500 && size <= 10000) return size;
  }
  return CHAPTER_SIZE;
}
export const LIFE_STAGE = '人生 · 自由修仙';
export const GENRE_LIFE_STAGE = '人生 · 自由行动';
export const isLifeStage = (phase: unknown) => phase === LIFE_STAGE || phase === GENRE_LIFE_STAGE;

export interface ReaderChapter {
  number: number;
  title: string;
  characters: number;
  paragraphs: string[];
  emphasis?: Range[][];
}

const blankIndex=indexSnapshot({entries:{},ladders:{}})
function readMessage(content: string) {
  const titles = new Map<number, string>();
  const paragraphs: { text: string; characters: number; emphasis: Range[] }[] = [];
  for (const block of readNarrativeBlocks(content)) {
    if (block.kind === 'heading') {
      if (!titles.has(block.number)) titles.set(block.number, block.title);
    } else {
      for (const line of block.text.split('\n')) {
        const spans: Range[] = [];
        let plain = '';
        for (const seg of parseProse(line, blankIndex, () => null)) {
          if (seg.bold) spans.push([plain.length, plain.length + seg.t.length]);
          plain += seg.t;
        }
        let cursor = 0;
        for (const text of splitProse(plain)) {
          const emphasis = clipped(spans, cursor, text.length);
          cursor += text.length;
          const characters = Array.from(text.replace(/\s/gu, '')).length;
          if (characters) paragraphs.push({ text, characters, emphasis });
        }
      }
    }
  }
  return { titles, paragraphs };
}

const messageCache = new WeakMap<GameState['messages'][number], { content: string; narrative: ReturnType<typeof readMessage> }>();

function narrativeStart(messages: GameState['messages']) {
  let sawCreation = false;
  let finalize = -1;
  for (const [index, message] of messages.entries()) {
    if (!message || message.turnKind === 'meta' || typeof message.content !== 'string') continue;
    if (message.role === 'user') {
      try {
        const phase: unknown = JSON.parse(message.content)?.当前阶段;
        if (isLifeStage(phase)) return index + 1;
        if (typeof phase === 'string' && phase.startsWith('创角')) sawCreation = true;
      } catch { continue; }
    } else if (finalize < 0 && message.role === 'assistant' && /^\s*\[定\]/m.test(message.content)) {
      finalize = index;
    }
  }
  return finalize >= 0 ? finalize + 1 : sawCreation ? messages.length : 0;
}

export function readChapters(state: Pick<GameState, 'phase' | 'messages' | 'chronicle'>) {
  const chapters: ReaderChapter[] = [];
  const turns = new Map<number, { first: number; last: number }>();
  const size = chapterSize(state);
  let total = 0;
  if (state.phase === 'character') return { chapters, turns, total };
  const messages = state.messages;
  for (let index = narrativeStart(messages); index < messages.length; index++) {
    const message = messages[index];
    if (message?.role !== 'assistant' || message.turnKind === 'meta' || typeof message.content !== 'string') continue;
    // 旧档企划案展示消息（planning:true，v1.3.110 已删企划轮，不再新出）：不是正文，不计入正文章节号、不触发章节节奏校验。
    if (message.planning) continue;
    let cached = messageCache.get(message);
    if (!cached || cached.content !== message.content) {
      cached = { content: message.content, narrative: readMessage(message.content) };
      messageCache.set(message, cached);
    }
    const { titles, paragraphs } = cached.narrative;
    const first = Math.floor(total / size) + 1;
    for (const paragraph of paragraphs) {
      let rest = paragraph.text;
      let remaining = paragraph.characters;
      while (remaining) {
        const number = Math.floor(total / size) + 1;
        if (number > chapters.length) chapters.push({ number, title: titles.get(number) ?? '', characters: 0, paragraphs: [] });
        const chapter = chapters[number - 1];
        if (!chapter.title) chapter.title = titles.get(number) ?? '';
        const length = Math.min(remaining, size - chapter.characters);
        const start = paragraph.text.length - rest.length;
        if (length === remaining) chapter.paragraphs.push(rest);
        else {
          let offset = 0;
          let counted = 0;
          for (const character of rest) {
            offset += character.length;
            if (!/\s/u.test(character) && ++counted === length) break;
          }
          chapter.paragraphs.push(rest.slice(0, offset));
          rest = rest.slice(offset).trimStart();
        }
        if (paragraph.emphasis.length) {
          const i = chapter.paragraphs.length - 1;
          (chapter.emphasis ??= [])[i] = clipped(paragraph.emphasis, start, chapter.paragraphs[i].length);
        }
        remaining -= length;
        chapter.characters += length;
        total += length;
      }
    }
    if (paragraphs.length) turns.set(index, { first, last: chapters.length });
  }
  return { chapters, turns, total };
}

export function chapterLabel(number: number, title = ''): string {
  return `第 ${number} 章${title ? ' · ' + title : ''}`;
}

export function chapterRangeLabel(range: { first: number; last: number } | undefined): string {
  if (!range) return '章节未录';
  return range.first === range.last ? chapterLabel(range.first) : `第 ${range.first}–${range.last} 章`;
}

export function chapterContext(state: GameState): string {
  if (state.phase === 'character') return '';
  const size = chapterSize(state);
  const { total, chapters } = readChapters(state);
  const number = Math.floor(total / size) + 1;
  const written = total % size;
  return `# 当前章节（程序按已保存正文计算）\n当前：${chapterLabel(number, chapters[number - 1]?.title)}。`
    + (chapters[number - 1]?.title ? '' : `\n本轮有正文时，先用 [章] ${number} :: 章名 ${written ? '补上当前章名。' : '开章。'}`);
}
