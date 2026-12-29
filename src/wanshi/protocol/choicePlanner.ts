import type { ChoiceItem } from '../types';

export interface PlannedChoice {
  sourceIndex: number;
  title: string;
  detail: string;
  tag: string;
}

const FILLER_OPEN_RE = /^(?:另作打算|自由输入|自由行动|自定义|其他|自己输入|以上皆可|手动输入|自由发挥)[。！!？?]?$/u;
const LEADING_MARKER_RE = /^\s*(?:\d+[.、)）]|[一二三四五六七八九十]+[、.．]|[-•·*])\s*/u;
const TRAILING_TONE_RE = /\s*::\s*(?:steady|warm|bold|risky)\s*$/iu;
const CHINESE_TAG_RE = /^[\u4e00-\u9fff]{2,4}$/u;

const ENGLISH_TONE_MAP: Record<string, string> = {
  bold: '推进',
  risky: '冒险',
  steady: '稳妥',
};

const TACTICAL_RULES: readonly [RegExp, string][] = [
  [/查|探|问|听|翻|看|盯|追踪|核对|打听|观察|留心/u, '探查'],
  [/退|等|缓|避|先不|暂|拖|观望|抽身|沉默|装作|周旋|收手/u, '周旋'],
  [/劝|安抚|拉拢|谈|道谢|道歉|信任|结交|示好|坦白|答应|拒绝|表态|解释/u, '人情'],
  [/追|冲|拦|夺|逼|质问|揭穿|当面|直接|动手|抢先|硬闯|立刻|强行/u, '推进'],
  [/暗|藏|调包|偷|潜|绕后|借势|设局|假装/u, '暗手'],
  [/留|记|备|带走|收好|写下|备份|抄录|存证|标记/u, '备策'],
];

function stripArtifacts(raw: string): string {
  return raw
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(TRAILING_TONE_RE, '')
    .replace(LEADING_MARKER_RE, '')
    .trim();
}

function normalizeForDup(s: string): string {
  return s.replace(/[\s，。！？；：、“”‘’"'()（）·—….,!?;:-]/gu, '').toLowerCase();
}

function overlapScore(a: string, b: string): number {
  const na = normalizeForDup(a);
  const nb = normalizeForDup(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  if (shorter.length >= 4 && longer.includes(shorter)) {
    return 1;
  }
  if (shorter.length >= 2 && longer.includes(shorter)) {
    return shorter.length / longer.length >= 0.65 ? 1 : shorter.length / longer.length;
  }
  const bigrams = (s: string) => {
    const out = new Set<string>();
    for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
    return out;
  };
  const ba = bigrams(na);
  const bb = bigrams(nb);
  if (!ba.size || !bb.size) return 0;
  let common = 0;
  for (const g of ba) if (bb.has(g)) common++;
  return common / Math.min(ba.size, bb.size);
}

function resolveTag(tone: string, title: string, detail: string): string {
  const cleaned = stripArtifacts(tone || '');
  if (CHINESE_TAG_RE.test(cleaned)) return cleaned;
  const mapped = ENGLISH_TONE_MAP[cleaned.toLowerCase()];
  if (mapped) return mapped;
  const text = `${title} ${detail}`;
  for (const [pattern, label] of TACTICAL_RULES) {
    if (pattern.test(text)) return label;
  }
  return '';
}

function splitRunOn(title: string, detail: string): { title: string; detail: string } {
  if (detail || title.length <= 14) return { title, detail };
  const match = /^(.{3,12}?)(?:——|：|:|，|；)(.+)$/u.exec(title);
  if (!match) return { title, detail };
  return {
    title: match[1].trim(),
    detail: match[2].trim(),
  };
}

/**
 * Deterministic Layer-2 organizer for model-emitted `[选]` items:
 * strips markdown/protocol noise, splits run-on titles, drops filler open rows,
 * deduplicates near-identical options, assigns crisp 2-char tactical axis tags,
 * and caps the displayed sheet at 7 entries while preserving exact sourceIndex.
 */
export function planChoices(items: readonly ChoiceItem[], maxItems = 7): PlannedChoice[] {
  const planned: PlannedChoice[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item || item.opens) continue;
    const rawTitle = stripArtifacts(item.title || '');
    const rawDetail = stripArtifacts(item.detail || '');
    if (!rawTitle || FILLER_OPEN_RE.test(rawTitle)) continue;

    const { title, detail } = splitRunOn(rawTitle, rawDetail);
    if (!title || FILLER_OPEN_RE.test(title)) continue;

    const dupIdx = planned.findIndex(existing => overlapScore(existing.title, title) >= 0.72);
    if (dupIdx >= 0) {
      if (!planned[dupIdx].detail && detail) {
        planned[dupIdx] = { ...planned[dupIdx], detail };
      }
      continue;
    }

    planned.push({
      sourceIndex: i,
      title,
      detail,
      tag: resolveTag(item.tone, title, detail),
    });
    if (planned.length >= maxItems) break;
  }
  return planned;
}
