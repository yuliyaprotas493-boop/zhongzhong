const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });

export const normalizeMention = (text: string) => text.normalize('NFKC').toLowerCase().trim();

export function mentionSentences(text: string) {
  return text.normalize('NFKC').toLowerCase().split(/[。！？!?；;\r\n]+/u).map(part => part.trim()).filter(Boolean);
}

export function mentionRanges(sentence: string, term: string, boundaries: Set<number>) {
  const matches: { start: number; end: number }[] = [];
  if (term.length < 2) return matches;
  for (let start = sentence.indexOf(term); start >= 0; start = sentence.indexOf(term, start + 1)) {
    const end = start + term.length;
    if (boundaries.has(start) && boundaries.has(end)) matches.push({ start, end });
  }
  return matches;
}

export function mentionBoundaries(sentence: string) {
  return new Set([...Array.from(segmenter.segment(sentence), part => part.index), sentence.length]);
}
