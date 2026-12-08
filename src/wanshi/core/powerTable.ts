import { readNarrativeBlocks } from '../protocol/parser';
import type { GameState } from '../types';
import { mentionBoundaries, mentionRanges, mentionSentences, normalizeMention } from './entityMention';
import type { LoreInput } from './loreContext';
import { parseGrade, peekTujian } from './tujian';

export const REALM_POWER = new Map<string, number>([
  ['凡人', 1], ['炼气', 10], ['筑基', 100], ['结丹', 1_000], ['元婴', 10_000], ['化神', 100_000],
]);

const realmKey = (realm: string) => realm.trim() === '练气' ? '炼气' : realm.trim();
const stages = ['初期', '中期', '后期', '大圆满'];
const qiLevels = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三'];
const stageKey = (stage: string) => stage.trim().replace(/^圆满$/u, '大圆满');
const combat = /打斗|打架|比试|斗法|切磋|交手|对决|决斗|迎战|应战|开战|厮杀|动手|击败|打[得不]过|越[境级阶]/u;
const breakthrough = /突破|破境|冲境|冲关|冲击境界|破[得不]了境/u;

export function realmPower(realm: string, stage = '', registeredStages?: readonly string[]) {
  const key = realmKey(realm);
  const base = REALM_POWER.get(key);
  if (base === undefined) return;
  const tier = stage.trim().normalize('NFKC').replace(/^第/u, '');
  const level = key === '炼气' ? /^(\d+|[一二三四五六七八九十]+)层$/u.exec(tier)?.[1] : undefined;
  const normalized = stageKey(level && /^\d+$/u.test(level) ? `${qiLevels[Number(level) - 1] ?? level}层` : tier);
  const order = registeredStages?.length ? registeredStages.map(stageKey)
    : level ? qiLevels.map(name => `${name}层`) : stages;
  const index = order.indexOf(normalized);
  return {
    value: index < 0 ? base : base + Math.round(base * index / Math.max(1, order.length - 1)),
    label: index < 0 ? realm.trim() : `${realm.trim()}·${stage.trim()}`,
  };
}

export function powerLines(st: GameState, input: LoreInput) {
  if (st.phase !== 'life') return [];
  const current = [input.player, ...input.selectedTitles].flatMap(mentionSentences);
  const prior = readNarrativeBlocks(input.previousAssistant)
    .flatMap(block => block.kind === 'prose' ? mentionSentences(block.text) : []);
  const relevant = (text: string) => combat.test(text) || breakthrough.test(text);
  const scene = current.some(relevant) ? current : prior.filter(relevant);
  if (!scene.some(relevant)) return [];

  const registry = peekTujian(st);
  const reference = (label: string, realm: string, stage?: string) => {
    const ladder = registry.ladders.人物?.find(grade => realmKey(grade.name) === realmKey(realm));
    const result = realmPower(realm, stage, ladder?.tiers);
    return result ? `${label}：${result.label}，参考值 ${result.value}` : '';
  };
  const lines = [reference('主角', st.cultivation?.realm ?? '', st.cultivation?.realmTier)];
  if (scene.some(text => combat.test(text))) {
    const people = Object.values(registry.entries).filter(entry => entry.kind === '人物' && !entry.archived && entry.name !== st.character?.姓名);
    const opponentsIn = (sources: string[]) => {
      const sentences = sources.map(text => ({ text, boundaries: mentionBoundaries(text) }));
      return people.filter(entry => [entry.name, ...entry.aliases ?? []].some(name =>
        sentences.some(({ text, boundaries }) => mentionRanges(text, normalizeMention(name), boundaries).length)));
    };
    const namedNow = opponentsIn(current);
    const opponents = namedNow.length ? namedNow : opponentsIn(prior.filter(text => combat.test(text)));
    if (opponents.length === 1) {
      const opponent = opponents[0];
      const { big, tier } = parseGrade(opponent.grade);
      lines.push(reference(`比对人物（${opponent.name}）`, big, tier));
    }
  } else {
    const target = st.cultivation?.breakthrough?.target;
    if (target) {
      const { big, tier } = parseGrade(target);
      lines.push(reference('已记突破目标', big, tier));
    }
  }
  return lines.filter(Boolean);
}
