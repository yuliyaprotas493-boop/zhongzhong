import type { OpeningCard } from '../openingPool';

export const GENRE_CATEGORIES = ['东方幻想', '历史古代', '现代现实', '情感关系', '悬疑犯罪', '恐怖怪谈', '西方奇幻', '科幻未来', '灾难冒险', '游戏竞技', '特殊叙事'] as const;
export type GenreCategory = typeof GENRE_CATEGORIES[number];
export interface Genre {
  id: string;
  label: string;
  category: GenreCategory;
  aliases: readonly string[];
  tradeoff: string;
  decision: string;
  fields: readonly string[];
  useCreation: string;
  rules: string;
  openings: readonly OpeningCard[];
  currencies: readonly string[];
}

export function entry(id: string, label: string, category: GenreCategory, aliases: string, tradeoff: string,
  decision: string, fields: string, useCreation: string, rules: string,
  first: readonly [string, string], second: readonly [string, string], currencies: readonly string[] = [],
  extraOpenings: readonly [string, string][] = []): Genre {
  return { id, label, category, aliases: aliases.split('|'), tradeoff, decision, fields: ['姓名', ...fields.split('|')], useCreation, rules,
    openings: [first, second, ...extraOpenings].map(([name, text]) => ({ name, text })), currencies };
}
