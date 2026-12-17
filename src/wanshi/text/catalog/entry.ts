import type { OpeningCard } from '../openingPool';
import type { WorldWordTables } from '../../core/mind/types';

export const GENRE_CATEGORIES = ['东方幻想', '历史古代', '现代现实', '情感关系', '悬疑犯罪', '恐怖怪谈', '灾难冒险', '游戏竞技'] as const;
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
  /** MIND-08 世界词表注入（可选；未填=空表退化，引擎零题材词）。
   * 数据由 text/worldTables.ts 经 genres.ts 单点合并，不逐 catalog 文件挂表。 */
  synonymGroups?: WorldWordTables['synonymGroups'];
  antonymPairs?: WorldWordTables['antonymPairs'];
}

export function entry(id: string, label: string, category: GenreCategory, aliases: string, tradeoff: string,
  decision: string, fields: string, useCreation: string, rules: string,
  first: readonly [string, string], second: readonly [string, string], currencies: readonly string[] = [],
  extraOpenings: readonly [string, string][] = []): Genre {
  return { id, label, category, aliases: aliases.split('|'), tradeoff, decision, fields: ['姓名', ...fields.split('|')].filter(f=>!['天赋','容貌特征','容貌','已有身手'].includes(f)), useCreation, rules,
    openings: [first, second, ...extraOpenings].map(([name, text]) => ({ name, text })), currencies };
}

// The entry reel only needs display/search fields. Use one grouping function
// for both its build-time projection and the full runtime catalogue.
export type GenreHeading = Pick<Genre, 'id' | 'label' | 'category' | 'aliases'>;
export function groupGenreEntries<T extends GenreHeading>(catalog: readonly T[], search: string) {
  const term = search.normalize('NFKC').trim().toLowerCase();
  const matches = (genre: T) => [genre.label, ...genre.aliases].some(word => word.toLowerCase().includes(term));
  return GENRE_CATEGORIES.map(label => ({ label, genres: catalog.filter(genre => genre.category === label && matches(genre)) }))
    .filter(group => group.genres.length);
}
