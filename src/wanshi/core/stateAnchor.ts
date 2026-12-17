import { isXianxia } from '../text/genreMeta';
import type { GameState } from '../types';
import { normalizeMention } from './entityMention';
import { truncExcerpt } from './mind/omittedNote';

const clean = (value: unknown) => typeof value === 'string' ? value.replace(/[\s｜|]+/gu, ' ').trim() : '';
// REPORT-222：字符截断报未列字数，不只加省略号。
const shorten = (text: string, max: number) => truncExcerpt(text, max);

export function stateAnchor(st: GameState, confirmedGoals: readonly string[] = []) {
  const name = clean(st.character?.姓名);
  const cultivation = isXianxia(st.genre) ? st.cultivation : undefined;
  const realm = clean(cultivation?.realm);
  const tier = clean(cultivation?.realmTier);
  const goals = new Map(confirmedGoals.map(clean).filter(Boolean).map(goal => [normalizeMention(goal), goal]));
  const breakthrough = clean(cultivation?.breakthrough?.target);
  const goal = goals.values().next().value;
  return [name && `姓名：${shorten(name, 24)}`, realm && `境界：${shorten([realm, tier].filter(Boolean).join('·'), 24)}`,
    goals.size > 1 ? '目标：待查（记录冲突）' : goal ? `已确认目标：${shorten(goal, 40)}` : breakthrough && `突破目标：${shorten(breakthrough, 40)}`,
  ].filter(Boolean).join('｜');
}
