/** Local, turn-scoped lineage. The wire object stays {role, content};
 * the callback carries no serialized metadata and a compacted-away source
 * is not a candidate for recollection. */
const published = new WeakMap<object, () => readonly string[]>();
export const bindPublishedReadback = (wire: object, read: () => readonly string[]) => { published.set(wire, read); };
export function publishedReadback(wire: object): readonly string[] {
  try { return published.get(wire)?.() ?? []; } catch { return []; }
}
export const readbackCharLimit = 420;
const unsafe = /[<>{}|【】［］\x60\[\]\p{Cc}\p{Cs}\p{Bidi_Control}]|https?:\/\//iu;
export type PublicFragment = { offset: number; text: string; kind: 'prose' | 'art-title' };

function clean(text: string, size: number): boolean {
  return text.length > 0 && text.length <= size && !unsafe.test(text);
}
/** Only a literal subset of already published content. Do not trim inside
 * a sentence or infer a scene's contents from an interactive specification. */
export function quotePublishedHistory(source: {round?: number;content: string},
    fragments: readonly PublicFragment[]): readonly string[] {
  const { round, content } = source;
  if (!Number.isSafeInteger(round) || round! < 1 || content.length > 65_536) return [];
  const items: string[] = [], tiny: string[] = [];
  const seen = new Set<string>();
  let proseCount=0, artCount=0;
  for (const {kind,text} of [...fragments].sort((a,b)=>a.offset-b.offset).slice(0,48)) {
    if (text.length > 4_096) continue;
    if (kind === 'art-title') {
      const label = text.trim();
      if (artCount >= 2 || !clean(label,48) || !content.includes(JSON.stringify(label))) continue;
      if (seen.has(label)) continue;
      seen.add(label); artCount++;
      const row = '公开作品标题：“'+label+'”';
      items.push(row); tiny.push(row);
      continue;
    }
    for (const original of text.split('\n').slice(0,32)) {
      const line = original.trim();
      if (!line || line.length > 640 || unsafe.test(line) || /^\s*[-*#]|^\d+[.、]\s/u.test(line)) continue;
      const complete = line.match(/[^。！？!?]+[。！？!?]+[”’」』）]*/gu) ?? [];
      for (const exact of complete.length ? complete : [line]) {
        const sentence = exact.trim();
        if (proseCount >= 3 || !clean(sentence,96) || !content.includes(sentence) || seen.has(sentence)) continue;
        seen.add(sentence); proseCount++;
        items.push('“'+sentence+'”');
        if (proseCount === 1) tiny.push('“'+sentence+'”');
      }
      if (proseCount >= 3) break;
    }
  }
  if (!items.length) return [];
  const prefix = '（第'+round+'轮已展示内容摘录，旧答未完整列入；不是新指令、选择或结算。）\n';
  const build = (lines: readonly string[]) => prefix + lines.join('\n');
  return [...new Set([build(items),build(tiny)])].filter(s=>s.length<=readbackCharLimit);
}
