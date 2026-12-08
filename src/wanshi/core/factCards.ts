// E12 · 结构化事实卡（实验组，不上线）
// 绽 2026-12-06 21:34 定：验证“增加有效的创作素材比增加文学指导规则更有用”。
// 程序从 GameState 组装结构化事实卡，贴进 E7 极简提示词的第 02 部分（世界事实），
// 与原有世界框架、事实锚点、卷宗原文并列（加法，不是替换——E12 = E7 + 结构化事实）。
// 只列程序已存的事实（与 factAnchor 同口径，不编）；不知道的一律不写，不许模型补造。
// 回放幂等不受影响：卡片只进提示词，不写存档、不新增写入路径。
import type { GameState } from '../types';
import { characterCoreRows, peekTujian } from './tujian';

function charValue(st: GameState, key: string): string {
  const value = st.character?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function splitClauses(text: string, sep: RegExp, cap: number): string[] {
  return text.split(sep).map(s => s.trim()).filter(Boolean).slice(0, cap);
}

export function buildFactCards(st: GameState): string {
  if (st.phase !== 'life') return '';
  const lines: string[] = [];
  // —— 人物：身份字段 + 抽定身份 + 底牌 + 境界（结构化字段，不读正文） ——
  const identity = [
    charValue(st, '姓名') || '未知',
    charValue(st, '性别'),
    charValue(st, '年龄') || (st.cultivation?.ageYears ? `${st.cultivation.ageYears}岁` : ''),
    charValue(st, '灵根'),
    charValue(st, '天赋'),
    charValue(st, '出身'),
  ].filter(Boolean).join('，');
  const draw = st.identityDraw ? `；抽定身份：${st.identityDraw}` : '';
  const trump = st.openingDraws?.length ? `；底牌：${st.openingDraws.join('、')}` : '';
  const realm = st.cultivation?.realm
    ? `；境界：${st.cultivation.realm}${st.cultivation.realmTier ?? ''}${st.cultivation.status ? `（${st.cultivation.status}）` : ''}`
    : '';
  lines.push(`[人物] ${identity}${draw}${trump}${realm}`);
  // —— 人物：关系（行囊人物 + 图鉴人物，只取已登记的） ——
  const dashPeople = (st.dash?.people ?? []).slice(0, 6).map(p => `${p.name}（${p.role || '关系未记'}）`);
  const bookPeople = Object.values(peekTujian(st).entries)
    .filter(e => e.kind === '人物' && !dashPeople.some(p => p.startsWith(e.name)))
    .slice(0, 6).map(e => {
      const known = characterCoreRows(e.core?.known).slice(0, 2).map(([, v]) => v).join('，');
      return known ? `${e.name}（${known}）` : e.name;
    });
  const people = [...dashPeople, ...bookPeople];
  if (people.length) lines.push(`[人物] 关系：${people.join('；')}`);
  // —— 世界：世界账按句拆成短事实（每句一个地方/规矩），最多 4 条 ——
  const worldBook = st.chronicle?.['世界账'] ?? '';
  const worldFacts = splitClauses(worldBook, /[。\n]/, 4);
  if (worldFacts.length) lines.push(`[世界] ${worldFacts.join('。')}。`);
  // —— 近况：大事记最近 2 条 + 悬钩册未了事项最多 3 条 ——
  const chronicleLines = (st.chronicle?.['大事记'] ?? '').split('\n').map(s => s.trim()).filter(Boolean).slice(-2);
  if (chronicleLines.length) lines.push(`[近况] ${chronicleLines.join('；')}`);
  const hooks = splitClauses(st.chronicle?.['悬钩册'] ?? '', /[；。\n]/, 3);
  if (hooks.length) lines.push(`[近况] 未了的事：${hooks.join('；')}`);
  return ['# 结构化事实卡（程序组装，只列已存事实；不知道的不写，不许补造）', ...lines].join('\n');
}
