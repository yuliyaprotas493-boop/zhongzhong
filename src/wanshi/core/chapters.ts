import { chatReadingParts } from './chatContent';
import { clipped, type Range } from '../ui/richText';
import { completedWidgets } from '../protocol/widgetFence';
import type { GameState, WidgetBlock } from '../types';
import { readingSlots } from './storyDetails';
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
  /** 阅读视图按可见段落回到原消息；与计量、存档和正文文本相互独立。 */
  dialogue?: {index:number; kind:'question'|'answer'}[];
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
  // Chapter boundaries belong to the saved work. Condensing a form must
  // never re-count the ledger, move later titles, or detach chapter inserts.
  const raw = paragraphs.map(p=>p.text);
  const focus = readingSlots(raw);
  return { titles, paragraphs, display: focus===raw ? undefined : focus };
}

function readChatMessage(message:GameState['messages'][number]):ReturnType<typeof readMessage> {
  return {titles:new Map(), paragraphs:chatReadingParts(message).map(({text})=>({
    text,characters:Array.from(text.replace(/\s/gu,'')).length,emphasis:[]
  })),display:undefined};
}

// Reading a chat keeps the two sides together without UI artifacts. This
// projection is never used for model pacing, story chapters or save previews.
function conversationPages(messages:GameState['messages'],size:number) {
  const chapters:ReaderChapter[] = [];
  const turns = new Map<number, {first:number;last:number}>();
  let total=0;
  let page:ReaderChapter | undefined;
  for (const [index,message] of messages.entries()) {
    if (!message || message.turnKind==='meta' || message.silent || message.planning) continue;
    const question = message.role==='user';
    let first=0;
    for (const {text} of chatReadingParts(message)) {
      const length = Array.from(text.replace(/\s/gu,'')).length;
      if (!length) continue;
      // Keep questions with their answers across page boundaries.
      if (!page || (question && page.characters+length>size*.85)
          || (page.characters>=size && page.dialogue?.at(-1)?.kind==='answer')) {
        page={number:chapters.length+1,title:'',characters:0,paragraphs:[],dialogue:[]};
        chapters.push(page);
      }
      first ||= page.number;
      page.paragraphs.push(text);
      page.dialogue!.push({index,kind:question?'question':'answer'});
      page.characters+=length;
      total+=length;
    }
    if (first && page) turns.set(index,{first,last:page.number});
  }
  return {chapters,turns,total};
}

const messageCache = new WeakMap<GameState['messages'][number], { content: string; chat?:boolean; narrative: ReturnType<typeof readMessage> }>();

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

/**
 * Chapter numbers and prompt timing always use the measured character count.
 * Reading layout moves a paragraph crossing that grid to the next leaf instead
 * of splitting a quotation (or a negation). The next cut still uses absolute
 * totals, so a soft wrap never drifts into another chapter or mutates history.
 */
type ChapterSource = Pick<GameState, 'phase' | 'messages' | 'chronicle' | 'chat'>;
export function readChapters(state: ChapterSource, layout:'measured'|'reading'='measured') {
  return buildChapters(state,layout,false);
}

// Use the reader's exact rules, but stop as soon as the cover is known.
// The picker never needs to read the end of a story (or any chat content).
export function coverTitle(state:ChapterSource) {
  if (state.chat || state.phase==='character' || !Array.isArray(state.messages)) return;
  return buildChapters(state,'reading',true).chapters[0]?.title.trim() || undefined;
}

function buildChapters(state:ChapterSource,layout:'measured'|'reading',coverOnly:boolean) {
  const chapters: ReaderChapter[] = [];
  const turns = new Map<number, { first: number; last: number }>();
  const size = chapterSize(state);
  let total = 0;
  if (state.phase === 'character') return { chapters, turns, total };
  const messages = state.messages;
  if (state.chat && layout==='reading') return conversationPages(messages,size);
  for (let index = state.chat ? 0 : narrativeStart(messages); index < messages.length; index++) {
    const message = messages[index];
    if (message?.role !== 'assistant' || message.turnKind === 'meta' || typeof message.content !== 'string') continue;
    // 旧档企划案展示消息（planning:true，v1.3.110 已删企划轮，不再新出）：不是正文，不计入正文章节号、不触发章节节奏校验。
    if (message.planning) continue;
    let cached = messageCache.get(message);
    if (!cached || cached.chat !== state.chat || cached.content !== message.content) {
      cached = { content: message.content, chat:state.chat, narrative: state.chat ? readChatMessage(message) : readMessage(message.content) };
      messageCache.set(message, cached);
    }
    const { titles, paragraphs, display } = cached.narrative;
    let first = 0;
    for (const [slot,paragraph] of paragraphs.entries()) {
      let rest = paragraph.text;
      let remaining = paragraph.characters;
      while (remaining) {
        const measured = Math.floor(total / size) + 1;
        const room = size - total % size;
        const carry = layout === 'reading' && remaining > room && remaining <= size &&
          room < size && !!chapters[measured-1]?.characters;
        const number = measured + Number(carry);
        first ||= number;
        if (number > chapters.length) chapters.push({ number, title: titles.get(number) ?? '', characters: 0, paragraphs: [] });
        const chapter = chapters[number - 1];
        if (!chapter.title) chapter.title = titles.get(number) ?? '';
        const length = carry ? remaining : Math.min(remaining, room);
        const start = paragraph.text.length - rest.length;
        const replacement = layout==='reading' && display && length===paragraph.characters &&
          display[slot]!==paragraph.text ? display[slot] : undefined;
        if (length === remaining) {
          if (replacement!=='') chapter.paragraphs.push(replacement ?? rest);
        } else {
          let offset = 0;
          let counted = 0;
          for (const character of rest) {
            offset += character.length;
            if (!/\s/u.test(character) && ++counted === length) break;
          }
          chapter.paragraphs.push(rest.slice(0, offset));
          rest = rest.slice(offset).trimStart();
        }
        if (layout==='reading' && !coverOnly && replacement!=='') {
          (chapter.dialogue ??= []).push({index,kind:'answer'});
        }
        if (paragraph.emphasis.length && replacement===undefined) {
          const i = chapter.paragraphs.length - 1;
          (chapter.emphasis ??= [])[i] = clipped(paragraph.emphasis, start, chapter.paragraphs[i].length);
        }
        remaining -= length;
        chapter.characters += length;
        total += length;
      }
    }
    if (paragraphs.length) turns.set(index, { first, last: chapters.length });
    if (coverOnly && (chapters[0]?.title || total>=size || chapters.length>1)) break;
  }
  return { chapters, turns, total };
}

// Reader inserts are a view over the last page of their own turn. Never add
// HTML to the chapter text, speech, page count, engine or saved record.
export function chapterInserts(messages:GameState['messages'], turns:Map<number,{first:number;last:number}>, chapter:number) {
  const items:{block:WidgetBlock;index:number}[]=[];
  for (const [index,range] of turns) {
    if (range.last!==chapter) continue;
    const m=messages[index];
    if (!m || m.role!=='assistant' || m.planning || m.silent || m.turnKind==='meta') continue;
    for (const item of completedWidgets(m.content)) {
      items.push({index,block:{...item,type:'widget',id:-1-items.length}});
    }
  }
  return items;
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
