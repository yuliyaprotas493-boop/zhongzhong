// 存档卡片元数据派生（B04，落地 B01 §5.5 设计）：
// 只做防御式读取与本地派生，不新建持久化字段、不造任何修行数据（字段缺失一律 null，界面显示「未记录」）。
// 字段来源：SaveSlot（core/storage.ts）+ GameState（types.ts，A02 定义）；
// 角色固定键读取复用 A02 的 readCharacter（core/character.ts）；境界展示色由页面层复用 A 队列 resolveGrade（Tooltip.vue）。
import { readCharacter } from './character';
import { BASE_STATS } from '../text/statsMeta';
import type { SaveSlot } from './storage';
import type { CultivationState } from '../types';
import { readChapters } from './chapters';
import { getGenreMeta } from '../text/genreMeta';

export interface SaveCardMeta {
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
  /** 幕数近似：assistant 消息数（本地派生的进度摘要，非游戏时长——时长无可靠来源，不伪造） */
  turnCount: number;
  chapterCount: number;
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

/** 防御式派生存档卡片信息；任何字段缺失/损坏都不抛错、不造默认值 */
export function readSlotMeta(slot: SaveSlot, activeId: string | null): SaveCardMeta {
  const st = slot.state;
  const ch = st ? (readCharacter(st) as Record<string, unknown>) : {};
  const genre = getGenreMeta(st?.genre);
  const cul: CultivationState | null = genre.id === 'xianxia' && st && st.cultivation && typeof st.cultivation === 'object' && !Array.isArray(st.cultivation)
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
  if (st && st.stats && typeof st.stats === 'object' && !Array.isArray(st.stats)) {
    const raw = st.stats as Record<string, unknown>;
    const snap: Record<string, number> = {};
    for (const k of Object.keys(BASE_STATS)) {
      const v = raw[k];
      if (typeof v === 'number' && Number.isFinite(v)) snap[k] = v;
    }
    if (Object.keys(snap).length) statsSnapshot = snap;
  }

  return {
    id: slot.id,
    name: slot.name,
    active: slot.id === activeId,
    empty: !st,
    phase,
    statusLabel,
    genre: genre.id,
    genreLabel: genre.label,
    ended,
    msgCount: messages.length,
    turnCount: messages.filter(m => m && m.role === 'assistant').length,
    chapterCount: phase && phase !== 'character' ? readChapters({ phase, messages, chronicle: st?.chronicle ?? {} }).chapters.length : 0,
    savedAt: slot.savedAt,
    daoName: trimStr(ch['道号']),
    charName: trimStr(ch['姓名']),
    realm: cul ? trimStr(cul.realm) : null,
    realmTier: cul ? trimStr(cul.realmTier) : null,
    statsSnapshot,
    sizeBytes: JSON.stringify(slot).length,
  };
}
