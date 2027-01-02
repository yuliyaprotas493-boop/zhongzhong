// 文风示范引擎（v1.3.131）：范例匹配与注入。按绽给的最小可用实现做，不引入向量数据库、不引入复杂检索框架。
// 匹配只用章节细纲、当前场景、玩家输入与剧情状态（适配表 + focus：玩家输入 + 上轮正文）做标签计数；
// 不发模型请求，不增加模型调用次数，不重构主持系统。
// 注入位置：提示词五段顺序第 03 段——常驻核心合同（01）与世界观/人物档案（02）之后、
// 近期正文与当前剧情（04）之前；玩家本轮输入（05）是 user 消息。范例作为明确隔离的参考资料进 system，
// 不作为已经发生的历史对话发送，不污染剧情记忆；不进存档、剧情摘要、图鉴及长期记忆，不作为正文输出。
// 首轮、普通轮、重试轮走同一入口（requestContext）；重试时 focus 不变，匹配结果不变，范例沿用。
import { STYLE_BOOK, type StyleSample } from '../text/styleBook';
import { cappedLines } from './mind/omittedNote';

export type StyleMode = 'auto' | 'off' | 'single' | 'double';

/** 标签命中排序（分值高在前；同分按库内顺序，sort 稳定、结果确定）。book 仅测试用，生产默认真实库。 */
export function rankStyleSamples(context: string, book: readonly StyleSample[] = STYLE_BOOK): { sample: StyleSample; score: number }[] {
  return book.map(sample => ({ sample, score: sample.tags.reduce((score, tag) => score + (context.includes(tag) ? 1 : 0), 0) })).sort((a, b) => b.score - a.score);
}

function formatStyleSamples(selected: StyleSample[]): string {
  return ['【小说正文文风参考】', '以下为独立创作范例，不属于当前世界、人物或剧情。', '学习其叙事方法、心理深度、语言节奏与人物表现。', '不得照搬或复用其任何人名、姓氏组合（如范例中的陆衡等）、地名、宗门名、事件、设定、台词或情节。', ...selected.map(sample => `【${sample.category}】\n${sample.text}`), '参考结束。依据当前真实剧情独立创作。'].join('\n\n');
}

/** 绽给的参考实现：按标签命中取最多 limit 篇，无命中时用库里第一篇通用范例。 */
export function buildStylePrompt(context: string, limit = 2, book: readonly StyleSample[] = STYLE_BOOK): string {
  const ranked = rankStyleSamples(context, book);
  const matched = ranked.filter(item => item.score > 0).slice(0, limit);
  const selected = matched.length ? matched.map(item => item.sample) : book.slice(0, 1);
  if (!selected.length) return '';
  return formatStyleSamples(selected);
}

/**
 * 选篇：默认一篇；复杂场景最多两篇——第二篇标签命中 ≥2 且类别与第一篇不同。
 * auto：生产默认；single：B 组（单篇范例）；double：C 组（双篇范例）；off：A 组（不注入）。
 * 无命中时用库里第一篇通用范例（psychology_01）；首轮无匹配时同样用它（适配开篇的通用范例）。
 */
export function selectStyleSamples(context: string, mode: StyleMode = 'auto', book: readonly StyleSample[] = STYLE_BOOK): StyleSample[] {
  if (mode === 'off' || book.length === 0) return [];
  const ranked = rankStyleSamples(context, book);
  let limit = 1;
  if (mode === 'double') limit = 2;
  else if (mode === 'auto') {
    const second = ranked[1];
    if (second && second.score >= 2 && second.sample.category !== ranked[0].sample.category) limit = 2;
  }
  const matched = ranked.filter(item => item.score > 0).slice(0, limit);
  return matched.length ? matched.map(item => item.sample) : book.slice(0, 1);
}

/** 注入用：范例文本按段拆行（预算裁剪时逐段取舍，不至于整段被丢）+ 调试信息（范例 ID、注入字符数；正文不进日志）。
 * REPORT-230：裸 lines 进 tier 时总预算/块帽裁段静默，模型易当节选完整；
 * 接 cappedLines 尾行预留+拒段重算未列段数（隔离头 4 行不计数），
 * 装得下无尾行逐字不变，关时空 tier 零字段。 */
export function buildStyleTier(context: string, mode: StyleMode = 'auto', book: readonly StyleSample[] = STYLE_BOOK): {
  lines: string[]; sampleIds: string[]; chars: number;
  reserveTail: number; reserveExtra: number;
  tailRecount: (rejected: string[]) => string[];
} {
  const selected = selectStyleSamples(context, mode, book);
  if (!selected.length) return { lines: [], sampleIds: [], chars: 0, reserveTail: 0, reserveExtra: 0, tailRecount: () => [] };
  const text = formatStyleSamples(selected);
  return {
    ...cappedLines(text.split('\n\n'), Number.POSITIVE_INFINITY, 0, 4),
    sampleIds: selected.map(sample => sample.id), chars: text.length,
  };
}
