// 主角自动注册（2026-11-30 治本修图鉴不注册）：按本地版
// core/characterRegistration.ts 的 finishCharacterCreation 移植，只留注册那半——
// 创角定案时代码直接立梯子并注册主角，不经过模型。
// 本地版还负责解析创角表单、改 phase/step；仓库版里 runTurn（App.vue）已做完那些，
// 这里只注册。人物内核只用仓库版 tujian.ts 已有的六项（驱动/经历/恐惧/心智/说话方式/
// 关键关系），本地版 core 里那项「长相」仓库版没有，容貌改放介绍与属性表，不进内核。
import type { GameState } from '../types';
import { readCharacter } from './character';
import { protagonistEntry, protagonistName } from './imageEligibility';
import { ensureTujian, upsertEntry, upsertLadder } from './tujian';

/** 生图九项（本地版 imageEligibility.ts PERSON_IMAGE_DETAIL_LABELS 原样移植；仓库版同名常量未导出） */
export const PERSON_IMAGE_DETAIL_LABELS = [
  '性别', '年龄及外貌年龄', '脸型与五官', '发型与发色', '体态',
  '服饰', '随身配件', '人物气质', '当前伤势或特殊状态',
];

/** 按「标签：内容」抠标签值（本地版 entryRegistration.ts labeledDetails 原样移植） */
export function labeledDetails(text: string): Map<string, string> {
  const details = new Map<string, string>();
  for (const section of text.split(/[\n；;]/)) {
    const match = section.trim().match(/^([^：:]+)[：:]\s*(.+)$/);
    if (match) details.set(match[1].trim(), match[2].trim());
  }
  return details;
}

/** 创角定案时代码直接注册主角（不经过模型）。已注册则不动。返回是否新注册。 */
export function registerProtagonist(state: GameState): boolean {
  const character = readCharacter(state);
  const name = protagonistName(state);
  if (!name) return false;
  if (protagonistEntry(state)) return false;
  const origin = typeof character.出身 === 'string' ? character.出身 : '';
  const talents = Array.isArray(character.天赋)
    ? character.天赋.join('、')
    : (typeof character.天赋 === 'string' ? character.天赋 : '');
  const extra = typeof character['补充设定'] === 'string' ? character['补充设定'] : '';
  const looks = typeof character.容貌 === 'string' ? character.容貌 : '';
  // 没细节不注册：出身/灵根/天赋/容貌/补充设定/性别/年龄全空时，
  // 注册出的条目只有一句“主角：名字”+ 九项“未记录”——
  // 创角没填完就被定案轮次的提取抢先落册（2026-12-01 职场局）。
  // 占位值也不算细节：“待定”“待玩家确认”只是没填完的标记，
  // 2026-12-04 坊市局出身“坊市人家（待玩家确认）”骗过守卫落册。
  // 岗位这类不进介绍与属性表的字段不算细节。
  const realText = (v: unknown): string => typeof v === 'string' && v.trim() && !v.includes('待定') && !v.includes('待玩家确认') ? v.trim() : '';
  const hasDetail = [origin, character.灵根, talents, extra, looks, character.性别, character.年龄]
    .some(v => !!realText(v));
  if (!hasDetail) return false;
  const realOrigin = realText(origin);
  const realTalents = realText(talents);
  const realLooks = realText(looks);
  const realExtra = realText(extra);
  const background = [
    realOrigin && `出身：${realOrigin}`,
    realText(character.灵根) && `灵根：${realText(character.灵根)}`,
    realTalents && `天赋：${realTalents}`,
  ].filter((value): value is string => !!value);
  const features = labeledDetails([looks, extra].join('\n'));
  const appearance: [string, string][] = PERSON_IMAGE_DETAIL_LABELS.map(label => [label,
    (label === '性别' ? (typeof character.性别 === 'string' ? character.性别 : undefined) : undefined)
    || features.get(label)
    || (label === '年龄及外貌年龄' ? (typeof character.年龄 === 'string' ? character.年龄 : undefined) : undefined)
    || '未记录',
  ]);
  const registry = ensureTujian(state);
  const grade = '凡品';
  if (!registry.ladders.人物?.some(entry => entry.name === grade)) {
    upsertLadder(registry, '人物', { name: grade, rank: 1, color: '#a9a59b' });
  }
  try {
    upsertEntry(registry, {
      name, kind: '人物', grade, createdTurn: state.messages.length,
      desc: [`主角：${name}`, realLooks && `长相：${realLooks}`, ...background].filter(Boolean).join('；'),
      stats: appearance,
      core: { known: {
        drive: [realOrigin && `出身：${realOrigin}`, realTalents && `天赋：${realTalents}`].filter((value): value is string => !!value),
        experiences: [...background, ...(realExtra ? [realExtra] : [])],
      } },
    });
  } catch {
    return false; // 注册失败不拦定案；下轮提取时会再补一次
  }
  return true;
}

/** 不当名字的泛称（出现在 [关系]/[卷宗] 里也不注册） */
export const GENERIC_NAMES = new Set(['主角', '玩家', '本人', '自己', '某人', '路人', '众人', '大家', '那人', '此人']);

/** 名字合法性：2–12 字，不含空白与分隔标点，不是不当泛称 */
export function registerableName(name: string): boolean {
  const n = name.trim();
  if (n.length < 2 || n.length > 12 || GENERIC_NAMES.has(n)) return false;
  // 原型安全：拒掉 Object.prototype 自有属性名（__proto__/constructor/prototype 等），
  // 与 ledger.ts registeredCurrencyNames 的 guard 同口径；否则 upsertEntry 的直接赋值会改写原型。
  if (Object.hasOwn(Object.prototype, n)) return false;
  return !/[\s，。；：、()（）[\]「」『』《》〈〉“”''·…—]/.test(n);
}

/** 创角定案时顺手登记已定亲友：[关系] 里的人逐个注册为人物·凡品。
    创角轮模型已按规则把家人写进 [关系]，这里只做程序侧落册，不经过模型。
    已在册的、主角本人、名字不合规的都跳过。返回新注册的名字。 */
export function registerFamilyFromRelations(state: GameState): string[] {
  const added: string[] = [];
  const registry = ensureTujian(state);
  const protagonist = protagonistName(state);
  for (const person of state.dash?.people ?? []) {
    const name = (person.name || '').trim();
    if (!registerableName(name) || name === protagonist) continue;
    if (registry.entries[name]) continue;
    const desc = [person.role, person.note].filter(Boolean).join('；') || '创角时登场的人物';
    try {
      upsertEntry(registry, {
        name, kind: '人物', grade: '凡品', createdTurn: state.messages.length, desc,
        stats: person.role ? [['身份', person.role]] : undefined,
      });
      added.push(name);
    } catch { /* 名字不合规就跳过，不拦定案 */ }
  }
  return added;
}
