/* 小说级纯净阅读排版 · 超长文本智能分段（雷总 2026-11-22 提供方案） */

/**
 * 超长文本按小说阅读节奏智能拆分段落
 * @param p 待排版的原始长文段
 * @param maxLen 单段理想最大字数（默认 120 字）
 * @param minLen 触发切分的最小字数阈值（默认 60 字）
 */
export function smartSplit(p: string, maxLen = 120, minLen = 60): string[] {
  if (!p || p.length <= maxLen || /^\s*(?:[-+*•]|\d{1,3}[.)、]|#{2,6})\s+/u.test(p) || p.includes('**')) return [p];

  // 匹配句子边界：包含句末标点及右引号
  const sentences = p.match(/[^。！？…]*(?:[。！？…]+[”」』）]?|$)/g)?.filter(Boolean) ?? [p];
  const result: string[] = [];
  let currentChunk = "";

  for (const s of sentences) {
    if (currentChunk && currentChunk.length >= minLen && (currentChunk.length + s.length > maxLen)) {
      result.push(currentChunk);
      currentChunk = "";
    }
    currentChunk += s;
  }

  if (currentChunk) {
    const lastIndex = result.length - 1;
    // 尾部过短（不足 25 字）则并入上一段，避免悬空孤行
    if (currentChunk.length < 25 && lastIndex >= 0) {
      result[lastIndex] += currentChunk;
    } else {
      result.push(currentChunk);
    }
  }

  return result;
}


/** 半角标点显示规范化：只改显示不改存档原文。仅当标点紧贴汉字时转全角，
 * 小数（3.5）、URL、英文句不受影响。 */
export function normalizePunctuation(text: string): string {
  if (!text) return text;
  const CJK = '[\u3400-\u9fff\uf900-\ufaff]';
  return text
    .replace(new RegExp(`(${CJK})\\.\\.\\.+`, 'g'), '$1……')
    .replace(new RegExp(`(${CJK})([,.:;?!])(${CJK})`, 'g'), (_m, a, punct, b) =>
      a + ({ ',': '，', '.': '。', ':': '：', ';': '；', '?': '？', '!': '！' } as Record<string, string>)[punct] + b)
    .replace(new RegExp(`(${CJK})([,.:;?!])($|\\s)`, 'g'), (_m, a, punct, tail) =>
      a + ({ ',': '，', '.': '。', ':': '：', ';': '；', '?': '？', '!': '！' } as Record<string, string>)[punct] + tail)
    .replace(new RegExp(`(${CJK})\\(`, 'g'), '$1（')
    .replace(new RegExp(`(${CJK})\\)`, 'g'), '$1）');
}

/** 正文整块 → 段落数组：先按换行分行，每行再智能分段，滤掉空段 */
export function splitProse(text: string): string[] {
  return normalizePunctuation(text || '').split('\n').flatMap(l => smartSplit(l)).filter(s => s !== '');
}

/** 流式输出复用已分好的段落（绽 2026-12-03 发的精确替换，源码版）：只对新增的完整行分段，尾部没写完的行每次重分；文本被替换时重置。每个正文块各用一个实例，别共用。 */
export function createStreamSplitter() {
  let prefix = '';
  let lines: string[] = [];
  return (text: string): string[] => {
    if (!text.startsWith(prefix)) { prefix = ''; lines = []; }
    const end = text.lastIndexOf('\n') + 1;
    if (end > prefix.length) {
      for (const line of splitProse(text.slice(prefix.length, end))) lines.push(line);
      prefix = text.slice(0, end);
    }
    return lines.concat(splitProse(text.slice(end)));
  };
}
