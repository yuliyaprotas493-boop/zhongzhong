import { readNarrativeBlocks } from '../protocol/parser';
import { LORE_CARDS } from '../text/loreCards';
import type { GameState } from '../types';
import { mentionBoundaries, mentionRanges, mentionSentences, normalizeMention } from './entityMention';

export type LoreInput = Readonly<{ player: string; selectedTitles: readonly string[]; previousAssistant: string }>;
export const LORE_BUDGET = 320;

export function loreLines(st: GameState, input?: LoreInput) {
  if (!input) return [];
  const prior = readNarrativeBlocks(input.previousAssistant).flatMap(block => block.kind === 'prose' ? block.text.split('\n') : [])
    .slice(-3).map(line => line.slice(-400));
  const sources = [[input.player, ...input.selectedTitles], prior].map(source => source.flatMap(mentionSentences)
    .map(sentence => ({ sentence, boundaries: mentionBoundaries(sentence) })));
  return LORE_CARDS.flatMap(card => {
    if (card.phase !== st.phase || (card.opening && card.opening !== st.openingDraws?.at(-1))) return [];
    const rank = sources.findIndex(source => source.some(({ sentence, boundaries }) => {
      const has = (term: string) => mentionRanges(sentence, normalizeMention(term), boundaries).length > 0;
      return has(card.name) || (card.aliases.some(has) && (!card.withAny || card.withAny.some(has)));
    }));
    return rank < 0 ? [] : [{ card, rank }];
  }).sort((left, right) => left.rank - right.rank || right.card.priority - left.card.priority ||
    (left.card.id < right.card.id ? -1 : 1))
    .map(({ card }) => `【${card.id}】${card.name}：${card.summary}`);
}
