import type { ReaderChapter } from '../core/chapters';
import { safeParse, store } from '../core/storage';
import { READER_KEY } from '../text/storageKeys';

export const readerFonts = [16, 18, 20, 22, 24];
export const readerSpacings = [1.65, 1.9, 2.15];
export const readerBrightness = { min: 55, max: 100 };

export interface ReaderPreferences {
  font: number;
  spacing: number;
  mode: 'day' | 'night';
  oneHand: boolean;
  brightness: number;
}

export function readReaderPreferences(): ReaderPreferences {
  const saved = safeParse<Partial<ReaderPreferences>>(store.get(READER_KEY.readerPreferences));
  const { font, spacing, mode, oneHand, brightness } = saved ?? {};
  return {
    font: typeof font === 'number' && readerFonts.includes(font) ? font : 18,
    spacing: typeof spacing === 'number' && readerSpacings.includes(spacing) ? spacing : 1.9,
    mode: mode === 'night' ? 'night' : 'day',
    oneHand: oneHand === true,
    brightness: typeof brightness === 'number' && Number.isFinite(brightness)
      ? Math.max(readerBrightness.min, Math.min(readerBrightness.max, Math.round(brightness)))
      : readerBrightness.max,
  };
}

export function saveReaderPreferences(preferences: ReaderPreferences) {
  store.set(READER_KEY.readerPreferences, JSON.stringify(preferences));
}

export function readerEdition(chapter: ReaderChapter): string {
  let hash = 5381;
  const content = chapter.paragraphs[0] ?? '';
  for (let index = 0; index < content.length; index++) hash = Math.imul(hash, 33) ^ content.charCodeAt(index);
  return `chapters:${hash >>> 0}`;
}
