// 创角提交校验（v1.3.114）：性别与抽到的身份打不打架，提交时就核对，不等正文轮才炸。
// 身份是程序随机抽的，不在创角答案里，所以这里核的是抽到的身份（drawnIdentity），
// 不是玩家填的字段。冲突时以性别为准，从池里重抽一个同性可用的，并明明白白告诉玩家改了什么，不悄悄改。
// 不冲突时一字不动，直接走原流程。只管创角提交这一步，正文轮的默认值是另一道兜底。
// 入宫身份池已删（2026-12-08），这道校验现在只防旧存档里已有的身份与性别打架；
// 兜底现抽仍按性别过滤，滤空时不编新身份、原样保留。
import type { Genre } from '../text/genres';
import { getIdentityPool } from '../text/identityPools';
import { drawUniform } from './random/draw';

// 女性专用身份词（入宫身份池已删，用于校验旧存档里已有的身份）
export const FEMALE_ONLY_IDENTITY_KEYWORDS = [
  '秀女', '嫔', '妃', '贵人', '宫女', '答应', '常在', '女官', '嬷嬷', '尚宫',
  '女史', '格格', '公主', '才人', '昭仪', '婕妤', '美人', '选侍', '官女子', '娘娘',
] as const;

// 男性专用身份词
export const MALE_ONLY_IDENTITY_KEYWORDS = ['太监', '侍卫', '太医', '公公'] as const;

export interface DrawnIdentity {
  field: string;
  value: string;
}

export interface CreationValidationResult {
  answers: Record<string, string>;
  identity?: DrawnIdentity;
  notice?: string;
  changedField?: string;
  original?: string;
  replacement?: string;
}

function normalizeGender(value: string | undefined): '男' | '女' | null {
  if (!value) return null;
  const hasMale = value.includes('男');
  const hasFemale = value.includes('女');
  if (hasMale && !hasFemale) return '男';
  if (hasFemale && !hasMale) return '女';
  return null;
}

function containsKeyword(value: string, keywords: readonly string[]): string | null {
  for (const keyword of keywords) {
    if (value.includes(keyword)) return keyword;
  }
  return null;
}

export function validateCreationAnswers(
  answers: Record<string, string>,
  genre: Pick<Genre, 'id'>,
  drawnIdentity?: DrawnIdentity | null,
): CreationValidationResult {
  // New cultivation lives leave the unchosen origin to the narrator. Legacy drawn origins remain valid.
  if (genre.id === 'xianxia') return drawnIdentity && !answers.出身 ? { answers, identity: drawnIdentity } : { answers };
  // 没抽到就现抽一个（兜底；正常流程里引擎在创角轮发请求前已经抽好）。
  // 入宫身份池已删，兜底现抽仍按性别过滤异性身份，
  // 滤空了再用全池，不编新身份。
  if (!drawnIdentity) {
    const pool = getIdentityPool(genre.id);
    if (!pool) return { answers };
    const gender = normalizeGender(answers['性别']);
    const oppositeKeywords = gender === '男' ? FEMALE_ONLY_IDENTITY_KEYWORDS : gender === '女' ? MALE_ONLY_IDENTITY_KEYWORDS : null;
    const candidates = oppositeKeywords ? pool.options.filter(o => !containsKeyword(o, oppositeKeywords)) : [...pool.options];
    const list = candidates.length ? candidates : [...pool.options];
    const value = drawUniform({
      streamId: 'character',
      eventId: 'creation-fallback:' + genre.id,
      attemptId: '0',
      branchId: 'main',
      conditionKey: list.join('\u0001'),
      candidates: list,
      ruleVersion: 'creation-fallback-v1',
    }).outcome;
    return { answers, identity: { field: pool.field, value } };
  }
  const gender = normalizeGender(answers['性别']);
  if (!gender) return { answers, identity: drawnIdentity };
  const oppositeKeywords = gender === '男' ? FEMALE_ONLY_IDENTITY_KEYWORDS : MALE_ONLY_IDENTITY_KEYWORDS;
  if (!containsKeyword(drawnIdentity.value, oppositeKeywords)) return { answers, identity: drawnIdentity };
  // 冲突：以性别为准，从池里重抽一个同性可用的（随机取，不取首个选项）。
  const pool = getIdentityPool(genre.id);
  const sameGender = pool
    ? pool.options.filter(o => !containsKeyword(o, oppositeKeywords) && o !== drawnIdentity.value)
    : [];
  let replacement: string | null = sameGender.length
    ? drawUniform({
        streamId: 'character',
        eventId: 'creation-conflict:' + genre.id + ':' + drawnIdentity.value,
        attemptId: '0',
        branchId: 'main',
        conditionKey: sameGender.join('\u0001'),
        candidates: sameGender,
        ruleVersion: 'creation-conflict-v1',
      }).outcome
    : null;
  if (!replacement) return { answers, identity: drawnIdentity };
  const other = gender === '男' ? '女子' : '男子';
  return {
    answers,
    identity: { field: drawnIdentity.field, value: replacement },
    notice: `你选了${gender}，抽到的身份${drawnIdentity.value}只录${other}，已重抽为${replacement}`,
    changedField: drawnIdentity.field,
    original: drawnIdentity.value,
    replacement,
  };
}
