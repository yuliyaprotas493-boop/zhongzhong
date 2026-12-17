// MIND-08 世界词表注入引擎（隔离副本首批）。
// 语义移植自实验室 synonymWorld/antonymWorld/synonymReview：世界定义
// 注入 synonymGroups/antonymPairs，引擎只做校验+合并+展开，默认空表
// 零题材词；同词跨组冲突、反义对落同义组、注入本身非法，一律整表
// 拒绝并降级空表 + 隔离报告（游戏可继续，不静默丢、不半表生效）。
// 通用反义集是通用汉语对立对（非题材词），与实验室同口径。
import type { WorldWordTables } from './types';

export interface WorldTablesReport {
  ok: boolean;
  worldId: string | null;
  /** 生效的同义组；整表拒绝时为空表（降级），原表见 errors/quarantined。 */
  groups: string[][];
  antonymPairs: [string, string][];
  errors: string[];
  warns: { group: number; pair: [string, string]; why: string }[];
  /** 整表拒绝时的隔离报告条目（与存档 quarantine 同形思路）。 */
  quarantined: { kind: string; position: string[]; reason: string; raw: unknown }[];
  /** 词的同义展开（含自身）；空表/未登记只回自身，字面退化不报错。 */
  expand(word: string): string[];
  areAntonyms(a: string, b: string): boolean;
}

const GENERIC_ANTONYMS: [string, string][] = [
  ['生', '死'], ['活', '死'], ['有', '无'], ['来', '去'], ['进', '出'],
  ['上', '下'], ['前', '后'], ['左', '右'], ['开', '关'], ['买', '卖'],
  ['借', '还'], ['攻', '守'], ['胜', '败'], ['赢', '输'], ['爱', '恨'],
  ['敌', '友'], ['真', '假'], ['对', '错'], ['多', '少'], ['大', '小'],
  ['强', '弱'], ['明', '暗'], ['白天', '黑夜'], ['朋友', '敌人'],
  ['敌人', '盟友'], ['活着', '死了'], ['存在', '不存在'], ['同意', '拒绝'],
  ['接受', '拒绝'], ['答应', '拒绝'], ['喜欢', '讨厌'], ['安全', '危险'],
  ['富有', '贫穷'],
];
const antiKey = (a: string, b: string) => [a, b].sort().join('\0');
const GENERIC_ANTI = new Set(GENERIC_ANTONYMS.map(([a, b]) => antiKey(a, b)));
const nums = (s: string) =>
  new Set(s.match(/\d+|[一二三四五六七八九十百千万两]/g) ?? []);

/** 填表评审：反义/数字不同硬拒，上下位包含与长度比 warn（交填表人确认，
 * 不静默通过也不误杀缩略）。移植自实验室 reviewSynonymGroups。 */
export function reviewSynonymGroups(groups: readonly (readonly string[])[] = []) {
  const rejects: { group: number; pair: [string, string]; why: string }[] = [];
  // REPORT-103：坏形状不抛错、不误过。
  if (!Array.isArray(groups) || groups.some((g) => !Array.isArray(g)))
    return { ok: false, rejects: [{ group: -1, pair: ['', ''] as [string, string], why: 'bad-shape' }], warns: [] };
  const warns: { group: number; pair: [string, string]; why: string }[] = [];
  groups.forEach((g, gi) => {
    const words = [...new Set((Array.isArray(g) ? g : []).map((w) => String(w).trim()))].filter(Boolean);
    for (let i = 0; i < words.length; i++)
      for (let j = i + 1; j < words.length; j++) {
        const a = words[i];
        const b = words[j];
        if (GENERIC_ANTI.has(antiKey(a, b)))
          rejects.push({ group: gi, pair: [a, b], why: 'antonym' });
        const na = nums(a);
        const nb = nums(b);
        if (na.size && nb.size && (na.size !== nb.size || [...na].some((x) => !nb.has(x))))
          rejects.push({ group: gi, pair: [a, b], why: 'number-diff' });
        const [short, long] = a.length <= b.length ? [a, b] : [b, a];
        if (short.length >= 2 && long.length - short.length >= 2 &&
          (long.startsWith(short) || long.endsWith(short)))
          warns.push({ group: gi, pair: [a, b], why: 'hypernym-suspect-containment' });
        if (Math.max(a.length, b.length) >= 3 * Math.min(a.length, b.length) &&
          Math.min(a.length, b.length) >= 2)
          warns.push({ group: gi, pair: [a, b], why: 'length-ratio-suspect' });
      }
  });
  return { ok: rejects.length === 0, rejects, warns };
}

export function validateSynonymGroups(groups: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const seen = new Map<string, number>();
  if (!Array.isArray(groups)) return { ok: false, errors: ['not-array'] };
  groups.forEach((g, gi) => {
    if (!Array.isArray(g) || g.length < 2) {
      errors.push(`group${gi}:too-small`);
      return;
    }
    const uniq = [...new Set(g.map((w) => String(w).trim()))];
    if (uniq.length !== g.length) errors.push(`group${gi}:duplicate-word`);
    for (const w of uniq) {
      if (w.length < 1) errors.push(`group${gi}:empty-word`);
      if (seen.has(w) && seen.get(w) !== gi)
        errors.push(`word-in-multiple-groups:${w}`);
      seen.set(w, gi);
    }
  });
  return { ok: errors.length === 0, errors };
}

/** 世界定义 → 生效词表。冲突整表拒绝：ok=false、groups/antonymPairs
 * 降级空表、quarantined 留原表与原因。customGroups（存档/玩家自定义）
 * 与世界组合并后整体校验，同权冲突同样整表拒绝不静默覆盖。 */
export function worldTablesFromWorld(
  worldDef: { id?: string } & WorldWordTables = {},
  opts: { customGroups?: readonly (readonly string[])[] } = {},
): WorldTablesReport {
  // REPORT-103：坏 worldDef/opts 整表拒绝降级空表，不抛错。
  if (!worldDef || typeof worldDef !== 'object') worldDef = { synonymGroups: 'bad-shape' } as never;
  if (!opts || typeof opts !== 'object') opts = {};
  const worldId = worldDef.id ?? null;
  const rawGroups = [...(Array.isArray(worldDef.synonymGroups) ? worldDef.synonymGroups : worldDef.synonymGroups === undefined ? [] : [worldDef.synonymGroups] as never), ...(Array.isArray(opts.customGroups) ? opts.customGroups : opts.customGroups === undefined ? [] : [opts.customGroups] as never)];
  const rawPairs = Array.isArray(worldDef.antonymPairs) ? worldDef.antonymPairs : worldDef.antonymPairs === undefined ? [] : [worldDef.antonymPairs] as never;
  const errors: string[] = [];

  const v = validateSynonymGroups(rawGroups);
  if (!v.ok) errors.push(...v.errors);

  // 反义注入校验：自反义/形状非法拒绝不静默丢；重复对去重。
  const antiSet = new Set<string>();
  const pairs: [string, string][] = [];
  for (const p of rawPairs) {
    if (!Array.isArray(p) || p.length !== 2) {
      errors.push('antonym-injection:not-pair');
      continue;
    }
    const a = String(p[0]).trim();
    const b = String(p[1]).trim();
    if (!a || !b) { errors.push('antonym-injection:empty'); continue; }
    if (a === b) { errors.push('antonym-injection:self-antonym'); continue; }
    const k = antiKey(a, b);
    if (!antiSet.has(k)) { antiSet.add(k); pairs.push([a, b]); }
  }

  const review = reviewSynonymGroups(rawGroups as string[][]);
  for (const r of review.rejects)
    errors.push(`antonym-or-number-in-synonym-group:${r.pair.join('/')}:${r.why}`);
  // 世界反义对落在同义组内 = 整表拒绝（注入对优先于同义声明）。
  (rawGroups as string[][]).forEach((g) => {
    const w = [...new Set((Array.isArray(g) ? g : []).map((x) => String(x).trim()))].filter(Boolean);
    for (let i = 0; i < w.length; i++)
      for (let j = i + 1; j < w.length; j++)
        if (antiSet.has(antiKey(w[i], w[j])))
          errors.push(`world-antonym-in-synonym-group:${w[i]}/${w[j]}`);
  });

  const ok = errors.length === 0;
  const groups = ok ? (rawGroups as string[][]).map((g) => [...g]) : [];
  const antonymPairs = ok ? pairs : [];
  const byWord = new Map<string, string[]>();
  for (const g of groups) for (const w of g) byWord.set(w, g);
  const effectiveAnti = ok ? antiSet : new Set<string>();
  return {
    ok,
    worldId,
    groups,
    antonymPairs,
    errors,
    warns: review.warns,
    quarantined: ok
      ? []
      : [{
          kind: 'world-tables',
          position: ['world', worldId ?? '?'],
          reason: `词表冲突整表拒绝降级空表:${errors.join(';')}`,
          raw: { synonymGroups: rawGroups, antonymPairs: rawPairs },
        }],
    expand: (word) => byWord.get(word) ?? [word],
    areAntonyms: (a, b) =>
      GENERIC_ANTI.has(antiKey(a.trim(), b.trim())) ||
      effectiveAnti.has(antiKey(a.trim(), b.trim())),
  };
}
