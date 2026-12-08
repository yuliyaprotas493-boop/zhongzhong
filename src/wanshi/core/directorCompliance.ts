import type { readNarrativeBlocks } from '../protocol/parser';
import type { GameBlock } from '../types';
import { CHARACTER_CORE_LABELS, characterCoreFacts, type CharacterCore } from './tujian';

export interface DirectorComplianceInput {
  raw: string;
  narrative: ReturnType<typeof readNarrativeBlocks> | null;
  blocks: readonly GameBlock[];
  properNames?: readonly string[];
  previousChoices?: readonly string[];
  characterCores?: Readonly<Record<string, CharacterCore>>;
  expectations?: { expect_options?: { min: number; max: number }; forbid?: readonly string[] };
  /**
   * v1.3.104：轮次种类——'creation' 创角表单生成轮、'opening' 开场铺陈轮、
   * 'prose' 正文行动轮。缺省按 'prose' 走（现有调用与测试不动）。
   */
  roundKind?: 'creation' | 'opening' | 'prose';
}

type Verdict = { status: 'passed' | 'failed' | 'incomplete'; reason: string; evidence?: string };
type Check = { id: string; name: string; run: (input: DirectorComplianceInput) => Verdict | undefined };
type Conclusion = Verdict & Pick<Check, 'id' | 'name'>;

const normalizeChoice = (title: string) => title.replace(/[\s\p{P}]/gu, '');

const parseCheck: Check = {
  id: 'parse', name: '解析成功',
  run: ({ raw, narrative, blocks }) => {
    if (!raw.trim()) return { status: 'incomplete', reason: '输出为空' };
    if (!narrative?.length || blocks.some(block => block.type === 'error')) {
      return { status: 'incomplete', reason: '未解析出有效叙事块，或输出含错误块' };
    }
    return { status: 'passed', reason: '已解析出叙事块' };
  },
};

const fearActions = new Map<string, string>([
  ['水', '(?:跳|跃|扑|扎|纵身跳|纵身跃)(?:进|入|下)(?:了)?(?:水里|水中|河里|河中|湖里|湖中)'],
  ['火', '(?:冲|跳|扑|闯)(?:进|入)(?:了)?(?:火里|火中|火海|烈火)'],
]);
const possibleExplanation = /救|为[了着]|逼|不得不|只得|豁出|顾不上|强忍|鼓起勇气|克服|恐惧|害怕|发抖|长大|磨炼|练了|从前|想起|回忆|梦|假|装作|其实|反而|虽然|仿佛|似乎|好像|看似|据说|如果|若是|自从/u;

const characterConsistency: Check = {
  id: 'character-consistency', name: '人物一致性',
  run: ({ narrative, characterCores = {} }) => {
    const people = Object.entries(characterCores);
    for (const block of narrative ?? []) {
      if (block.kind !== 'prose' || !people.length) continue;
      for (const line of block.text.split('\n')) {
        const visible = line.replace(/\{([^{}|]+)\|[^{}]+\}/gu, '$1');
        if (possibleExplanation.test(visible) || /[“”「」『』"]/u.test(visible)) continue;
        const sentences = line.match(/(?:\{[^{}|]+\|[^{}]+\}|[^。！？!?])+[。！？!?]?/gu) ?? [];
        for (const evidence of sentences) {
          const sentence = evidence.replace(/\{([^{}|]+)\|[^{}]+\}/gu, '$1').trim();
          for (const [name, core] of people) {
            if (!sentence.startsWith(name)) continue;
            const action = sentence.slice(name.length).trimStart();
            for (const field of ['fear', 'drive', 'maturity'] as const) {
              const facts = [...characterCoreFacts(core.known, field), ...characterCoreFacts(core.hidden, field)];
              const conflict = facts.find(fact => {
                if (field === 'drive') return /^(?:最想要的|最大的心愿)(?:，)?(?:从来|向来)(?:都)?不是/u.test(action)
                  && action.replace(/^.*?不是/u, '').replace(/[。！？!?]$/u, '') === fact;
                if (field === 'maturity') return fact.includes('心智未开') && /^(?:的)?心智(?:向来|一直|早已)(?:十分)?成熟[。！？!?]?$/u.test(action);
                const target = /^(?:极|最|很)?(?:害怕|畏惧|怕)?([水火])$/u.exec(fact)?.[1];
                const pattern = target && fearActions.get(target);
                return pattern && new RegExp(`^[，,]?(?:毫不迟疑(?:地)?|毫不犹豫(?:地)?|毫无惧色(?:地)?)${pattern}`, 'u').test(action);
              });
              if (conflict) return {
                status: 'failed', reason: `「${name}」这句言行与内核${CHARACTER_CORE_LABELS[field]}「${conflict}」冲突`,
                evidence: evidence.trim().slice(0, 82).replace(/[\uD800-\uDBFF]$/u, ''),
              };
            }
          }
        }
      }
    }
    return { status: 'passed', reason: '未发现明确的人物内核冲突' };
  },
};

const visibleProse = (text: string) => text.replace(/\{([^{}|]+)\|[^{}]+\}/gu, '$1');
const quotedSpeech = /“[^”]*(?:”|$)|「[^」]*(?:」|$)|『[^』]*(?:』|$)|‘[^’]*(?:’|$)|"[^"]*(?:"|$)|'[^']*(?:'|$)/gu;
const maskQuotedSpeech = (text: string) => text.replace(quotedSpeech, quote => ' '.repeat(quote.length));
const definiteRupture = new RegExp([
  /断绝(?:了)?(?:一切|所有|彼此的|两人的|二人的)?(?:关系|来往|往来|联系|师徒情分|兄弟情分|[\p{Script=Han}]{1,6}关系)/u.source,
  /恩断义绝|一刀两断|从此(?:形同|成为)?陌路/u.source,
  /(?:再也不是|不再是|从(?:今(?:天)?(?:起|往后)|此(?:以后)?)[^，,。！？!?；;\n]{0,16}?(?:再不是|不是))/u.source
    + /(?:彼此的|我的|你的|他的|她的|对方的)?(?:师徒|兄弟|姐妹|朋友|夫妻|家人|亲人|师父|师傅|师尊|师兄|师弟|弟子|徒弟|弟弟|哥哥|母女|父子|母子|父女)/u.source,
].join('|'), 'u');
const uncertainRupture = /[？?]|如果|若是|要是|倘若|除非|差点|险些|也许|仿佛|似乎|好像|恐怕|传言|据说|听说|是否|会不会|还没|没能|从未|拒绝|不肯|并未|没有|别想|谈不上|不愿|打算|想要|不想|不曾|不必|不会|不能|梦见|想象|说要|扬言|(?:别|莫|未|该不该)(?:与[^，。]{0,12})?(?:断绝|恩断义绝|一刀两断)/u;
const pastTime = /从前|曾经|曾|过去|往日|当初|当年|小时候|从小|那(?:年|天|晚|夜|回|次|时|日|一回|一晚)|上(?:次|回|个月|一年)|去年|昨日|昨天|前些日子|[一二两三四五六七八九十百几多数半\d]+(?:年|个月|天|日)前|记得|想起|忆起|念起/u;
const concreteDetail = /[那这每第各半一二两三四五六七八九十百几多\d]+(?:件|碗|盏|把|匹|袋|枚|块|封|文|两|里|趟|张|本|颗|坛|壶|顿|道|笔|套|柄)|[一二两三四五六七八九十百几多\d]+(?:次|回)|(?:在|到|去|回|守)[^，,。！？!?；;\n]{0,10}(?:门口|门外|门前|桥头|渡口|河边|山脚|山门|厨房|药铺|镇上|庙里|巷口)|递给|送给|留给|还给|拿出|背回|煮|缝|借了|替[^，,。！？!?；;\n]{0,8}(?:挨|挡|受|付|买|缴|出头)|找回场子|救过/u;

const settlementCounting: Check = {
  id: 'settlement-counting', name: '数账式对峙',
  run: ({ narrative, characterCores = {}, properNames = [] }) => {
    const names = [...new Set([...Object.keys(characterCores), ...properNames])].filter(Boolean)
      .sort((left, right) => right.length - left.length);
    let preceding = '';
    for (const block of narrative ?? []) {
      if (block.kind !== 'prose') continue;
      const narration = maskQuotedSpeech(block.text);
      for (const sentence of narration.matchAll(/(?:\{[^{}|]+\|[^{}]+\}|[^。！？!?\n])+[。！？!?]*/gu)) {
        const original = block.text.slice(sentence.index, sentence.index + sentence[0].length);
        const visibleOriginal = visibleProse(original);
        const visible = maskQuotedSpeech(visibleOriginal);
        const rupture = definiteRupture.exec(visible);
        if (!rupture || uncertainRupture.test(visible)) continue;

        const people = names.filter(name => visible.includes(name));
        const before = preceding + visibleProse(block.text.slice(0, sentence.index)) + visibleOriginal.slice(0, rupture.index);
        if (before.split(/[。！？!?\n]/u).some(part => pastTime.test(part) && concreteDetail.test(part))) continue;
        const recalled = people.some(name => {
          const core = characterCores[name];
          return [core?.known, core?.hidden].some(layer => characterCoreFacts(layer, 'experiences').some(fact => {
            const detail = fact.trim().replace(/[。！？!?]+$/u, '');
            return detail.length >= 6 && concreteDetail.test(detail) && before.includes(detail);
          }));
        });
        if (recalled) continue;

        const text = original.trim();
        const decisionIndex = text.lastIndexOf(rupture[0]);
        const start = decisionIndex >= 60 ? decisionIndex - 24 : 0;
        const evidence = text.slice(start, start + 82).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/gu, '');
        const parties = people.join('、') || /^([\p{Script=Han}]{1,4})[和与同跟]([\p{Script=Han}]{1,4}?)(?:就此|从此|正式|已经)?$/u
          .exec(visible.slice(0, rupture.index).trim())?.slice(1).join('、') || '该句中的人物';
        return { status: 'failed', reason: `「${evidence}」写明${parties}决裂，拍板前未数具体往事`, evidence };
      }
      preceding += `${visibleProse(block.text)}\n`;
    }
    return { status: 'passed', reason: '未发现明确缺少具体往事铺垫的关系决裂' };
  },
};

const enabledRules: readonly Check[] = [
  parseCheck,
  {
    id: 'options', name: '选项数',
    run: ({ blocks, expectations, roundKind }) => {
      // v1.3.130 决定01：取消每轮固定提供选项的要求——0 个方向不再是失败（本轮没有需要玩家决定的真实分岔点）；
      // 给了方向时至多 7 个，合理方向不足允许少于 5 个（不得为满足数量编造选项）。
      if (roundKind === 'creation') return { status: 'passed', reason: '创角轮按模板给字段选项，不套用行动轮的方向数要求' };
      if (roundKind === 'opening') return { status: 'passed', reason: '开场铺陈轮尚未挂方向选项，不套用行动轮的方向数要求' };
      const { max } = expectations?.expect_options ?? { min: 5, max: 7 };
      const count = blocks.reduce((total, block) => total + (block.type === 'choices'
        ? block.items.filter(item => !item.opens).length : 0), 0);
      if (count === 0) return { status: 'passed', reason: '本轮没有需要玩家决定的真实分岔点，未给方向选项' };
      return { status: count <= max ? 'passed' : 'failed', reason: `解析到 ${count} 个方向，要求至多 ${max} 个（不含自由输入）` };
    },
  },
  {
    id: 'prose-forbidden', name: '正文禁词',
    run: ({ narrative, properNames = [], expectations }) => {
      const forbidden = expectations?.forbid ?? ['主角'];
      const names = properNames.filter(name => forbidden.some(word => name !== word && name.includes(word)))
        .sort((left, right) => right.length - left.length);
      const found = forbidden.find(word => narrative?.some(block => {
        if (block.kind !== 'prose') return false;
        const visible = block.text.replace(/\{([^{}|]+)\|[^{}]+\}/gu, '$1');
        const prose = names.reduce((text, name) => text.split(name).join('\n'), visible);
        return prose.includes(word);
      }));
      return found ? { status: 'failed', reason: `正文出现禁词「${found}」` }
        : { status: 'passed', reason: '正文未出现专名之外的禁词' };
    },
  },
  {
    id: 'option-repeat', name: '选项重复',
    run: ({ blocks, previousChoices = [] }) => {
      const previousTitles = previousChoices.map(normalizeChoice).filter(Boolean);
      for (const block of blocks) {
        if (block.type !== 'choices') continue;
        for (const item of block.items) {
          if (item.opens) continue;
          const title = normalizeChoice(item.title);
          if (title && previousTitles.some(previous => title.includes(previous) || previous.includes(title))) {
            return { status: 'failed', reason: `重复出现已选方向「${item.title}」`, evidence: item.title };
          }
        }
      }
      return { status: 'passed', reason: '未重复刚选过的方向' };
    },
  },
];

export const directorHardCheckIds: readonly string[] = enabledRules.map(rule => rule.id);
const directorChecks = [...enabledRules, characterConsistency, settlementCounting];

export function completeDirectorChecks(conclusions: readonly Conclusion[]): Conclusion[] {
  return directorChecks.map(({ id, name }) => {
    const matches = conclusions.filter(conclusion => conclusion.id === id);
    if (matches.length === 1) return matches[0];
    return { id, name, status: 'incomplete', reason: matches.length ? '检查结论重复' : '缺少检查结论' };
  });
}

function firstProseEvidence(narrative: DirectorComplianceInput['narrative']) {
  const firstLine = narrative?.find(block => block.kind === 'prose')?.text.split('\n', 1)[0];
  if (!firstLine) return;
  let sentence = firstLine;
  for (const match of firstLine.matchAll(/\{[^{}|]+\|[^{}]+\}|[。！？!?]+[”」』’]*/gu)) {
    if (match[0].startsWith('{')) continue;
    sentence = firstLine.slice(0, match.index + match[0].length);
    break;
  }
  return sentence.slice(0, 82).replace(/[\uD800-\uDBFF]$/u, '');
}

export function checkDirectorCompliance(input: DirectorComplianceInput): Conclusion[] {
  const conclusions: Conclusion[] = [];
  const evidence = firstProseEvidence(input.narrative);
  for (const { id, name, run } of directorChecks) {
    const verdict = id === parseCheck.id || conclusions[0]?.status === 'passed' ? run(input)
      : { status: 'incomplete' as const, reason: '未完成解析，跳过检查' };
    if (verdict) conclusions.push({ id, name, ...verdict, ...(verdict.status === 'passed' && evidence ? { evidence } : {}) });
  }
  return completeDirectorChecks(conclusions);
}
