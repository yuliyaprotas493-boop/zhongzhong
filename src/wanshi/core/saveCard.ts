import { chatSaveName, storySaveName } from './mainConversation';
import { storyMemories } from './storyDetails';
// 存档卡片元数据派生（B04，落地 B01 §5.5 设计）：
// 只做防御式读取与本地派生，不新建持久化字段、不造任何修行数据（字段缺失一律 null，界面显示「未记录」）。
// 字段来源：SaveSlot（core/storage.ts）+ GameState（types.ts，A02 定义）；
// 角色固定键读取复用 A02 的 readCharacter（core/character.ts）；境界展示色由页面层复用 A 队列 resolveGrade（Tooltip.vue）。
import { preparedOpening } from './storyStart';
import { readCharacter } from './character';
import { BASE_STATS } from '../text/statsMeta';
import type { SaveSlot } from './storage';
import type { CultivationState } from '../types';
import { coverTitle, readChapters } from './chapters';
import { keptIn } from './storyMarks';
import { getGenreMeta } from '../text/genreMeta';

export interface SaveCardMeta {
  chat?: boolean;
  id: string;
  name: string;
  /** 是否当前槽 */
  active: boolean;
  /** state 为 null 的空槽 */
  empty: boolean;
  /** 原始 phase；缺失或非法为 null（不造默认） */
  phase: 'character' | 'life' | 'ended' | null;
  /** 用户可读状态文案：空存档 / 创角中 / 自由人生 / 已终了 / 已存档（phase 异常时不出现 undefined） */
  statusLabel: string;
  genre: ReturnType<typeof getGenreMeta>['id'];
  genreLabel: string;
  ended: boolean;
  /** 消息总数 */
  msgCount: number;
  /** 与故事页的第 N 幕同口径，不把后台、静默、企划消息算成一幕。 */
  turnCount: number;
  chapterCount: number;
  firstTitle?: string;
  lastTitle?: string;
  lastExcerpt?: string;
  markCount: number;
  characterCount: number;
  memoryCount: number;
  awaitingOpening?: boolean;
  savedAt: string;
  /** character['道号']（A02 固定键；无则 null） */
  daoName: string | null;
  /** character['姓名']（A02 固定键；无则 null） */
  charName: string | null;
  /** cultivation.realm（A02；无则 null） */
  realm: string | null;
  /** cultivation.realmTier（A02；无则 null） */
  realmTier: string | null;
  /** 五维数值快照（stats 合法时按 BASE_STATS 键收集；无任何合法数值则 null） */
  statsSnapshot: Record<string, number> | null;
  /** 槽位序列化体积估算（字节），供后续容量展示（B05/B06） */
  sizeBytes: number;
}

const trimStr = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Switching is an identity lookup, not a history preview. Never spread a
 * SaveCardMeta here: its size getter would serialize every save on opening. */
export function saveChoices(slots:readonly SaveSlot[],activeId:string|null,hasDraft?:(id:string)=>boolean) {
  const rows = slots.map(slot => {
    const st = slot.state;
    const genre = st && !st.chat ? getGenreMeta(st.genre).label : '';
    const title = st?.chat ? chatSaveName(slot.name)
      : st ? storySaveName(slot.name,genre,coverTitle(st)) : slot.name;
    const character = st && !st.chat ? trimStr(st.character?.姓名) || trimStr(st.character?.道号) : '';
    return { slot, title, character, genre, active:slot.id===activeId, empty:!st, at:Date.parse(slot.savedAt)||0 };
  }).sort((a,b) => Number(b.active)-Number(a.active) || Number(a.empty)-Number(b.empty) || b.at-a.at);
  const counts = new Map<string,number>();
  for (const row of rows) counts.set(row.title,(counts.get(row.title) ?? 0)+1);
  return rows.map(row => {
    // A deliberately named branch or a second copy must still be selectable.
    const detail = (counts.get(row.title) ?? 0)>1
      ? (row.slot.name!==row.title ? row.slot.name : row.character || row.genre)
      : !row.active && hasDraft?.(row.slot.id) ? '有草稿' : row.empty ? '未开始' : '';
    return { ...row, detail };
  });
}

/** 防御式派生存档卡片信息；任何字段缺失/损坏都不抛错、不造默认值 */
export function readSlotMeta(slot: SaveSlot, activeId: string | null): SaveCardMeta {
  const st = slot.state;
  const opening = preparedOpening(st);
  const ch = st ? (readCharacter(st) as Record<string, unknown>) : {};
  const genre = getGenreMeta(st?.genre);
  const cul: CultivationState | null = !st?.chat && genre.id === 'xianxia' && st && st.cultivation && typeof st.cultivation === 'object' && !Array.isArray(st.cultivation)
    ? st.cultivation
    : null;
  const ended = st?.ended === true;
  const phase = st && (st.phase === 'character' || st.phase === 'life' || st.phase === 'ended') ? st.phase : null;
  const messages = st && Array.isArray(st.messages) ? st.messages : [];
  const statusLabel = !st ? '空存档'
    : ended ? '已终了'
    : phase === 'character' ? '创角中'
    : phase === 'life' ? '自由人生'
    : '已存档';

  let statsSnapshot: Record<string, number> | null = null;
  if (st && !st.chat && st.stats && typeof st.stats === 'object' && !Array.isArray(st.stats)) {
    const raw = st.stats as Record<string, unknown>;
    const snap: Record<string, number> = {};
    for (const k of Object.keys(BASE_STATS)) {
      const v = raw[k];
      if (typeof v === 'number' && Number.isFinite(v)) snap[k] = v;
    }
    if (Object.keys(snap).length) statsSnapshot = snap;
  }

  const { chapters, total } = phase && phase !== 'character'
    ? readChapters({phase,messages,chat:st?.chat,chronicle:st?.chronicle ?? {}},st?.chat ? 'measured' : 'reading') : {chapters:[],total:0};
  // Only a line the reader actually saw. Never use raw wire text or a future
  // plan as the preview, and avoid parsing a whole archive twice.
  const last = chapters.at(-1);
  let markCount = 0, turnCount = 0;
  for (const [i,m] of messages.entries()) {
    if (!m || typeof m.content !== 'string') continue;
    if (m.role==='assistant' && m.turnKind!=='meta' && !m.silent && !m.planning) turnCount++;
    if (m.keeps?.length) markCount += keptIn(m,i).length;
  }
  return {
    id: slot.id,
    name: slot.name,
    active: slot.id === activeId,
    empty: !st,
    phase,
    chat:st?.chat,
    statusLabel:st?.chat ? '对话' : statusLabel,
    genre: genre.id,
    genreLabel: st?.chat ? '对话' : genre.label,
    ended,
    msgCount: messages.length,
    turnCount, markCount, characterCount:total,
    memoryCount: Array.isArray(st?.timeline?.memory) ? storyMemories(st.timeline.memory,st.character?.姓名).length : 0,
    lastTitle:last?.title?.trim() || undefined,
    lastExcerpt:st?.chat ? undefined : last?.paragraphs.at(-1)?.trim() || undefined,
    chapterCount: chapters.length,
    firstTitle: st?.chat ? chatSaveName(slot.name) : chapters[0]?.title?.trim() || undefined,
    savedAt: slot.savedAt,
    daoName: trimStr(ch['道号']),
    charName: trimStr(ch['姓名']) ?? trimStr(opening?.profile.姓名),
    awaitingOpening: !!opening,
    realm: cul ? trimStr(cul.realm) : null,
    realmTier: cul ? trimStr(cul.realmTier) : null,
    statsSnapshot,
    // Browsing the shelf should not serialize potentially megabytes of user history.
    get sizeBytes() { return JSON.stringify(slot).length; },
  };
}
