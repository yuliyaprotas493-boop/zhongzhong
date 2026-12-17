import { z } from 'zod';
import { sha256 } from './random/sha256';
import { appendEvent, EVENT_KINDS } from './eventLog';
import type { GameEvent, GameState } from '../types';
import { readCharacter } from './character';
import type { SettlementCommand } from './settlement';

const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\r\n]+$/u);
const sceneSchema = z.object({
  goals: line(180), clue: line(220), opposition: line(180),
  danger: z.enum(['ordinary', 'grave', 'lethal']),
  retreat: z.enum(['open', 'closed', 'prepared']),
  preparation: line(160).optional(),
  leverage: line(160).optional(),
  leverageItem: line(80).optional(),
  independent: line(160).optional(),
  injuryClue: line(160).optional(),
});
export type Crisis = z.infer<typeof sceneSchema> & { visibleProse: string };

const approachSchema = z.object({
  fatalEvidence: z.object({ danger: line(240), noRetreat: line(240) }).optional(),
  mode: z.enum(['routine', 'withdraw', 'contest']),
  entersDanger: z.boolean(),
  preparesRetreat: z.boolean(),
  usesLeverage: z.boolean(),
  pursuesIndependent: z.boolean().default(false),
  position: z.enum(['secure', 'even', 'outmatched']).default('even'),
});
export type Approach = z.infer<typeof approachSchema>;
export type Ruling = 'clear' | 'success' | 'partial' | 'withdrawn' | 'costly' | 'setback' | 'fatal';

export const RULING_LABEL = {
  clear: '授权内的普通动作顺利完成（问话允许得到拒绝或有限答复）。',
  success: '准备确实解决了授权目标的障碍，完整成功。兑现所得，可以平静收束。',
  partial: '先兑现准备所解决的目标。另一个已知障碍仍在，相关行动停在它面前。',
  withdrawn: '主角保住性命并退出正面争夺，放下未争取的目标。',
  costly: '行动取得眼前所求的一部分，同时必须落实一道具体代价。',
  setback: '眼前的主要目标错失，但保住一件能点名的人、物、关系或机会。',
  fatal: '主角死亡，人生结束。写清已经可察觉的危险如何断绝生路。',
} as const satisfies Record<Ruling, string>;

function parse<T extends z.ZodTypeAny>(value: string, schema: T): z.output<T> | undefined {
  try { return schema.parse(JSON.parse(value)); } catch { return undefined; }
}

export function hasCrisisDeclaration(previous: string): boolean {
  return /^\s*\[险\]/mu.test(previous);
}

function parseCrisisDeclaration(text: string): z.infer<typeof sceneSchema> | undefined {
  const legacy = parse(text, sceneSchema);
  if (legacy) return legacy;
  const keys = ['goals', 'clue', 'opposition', 'danger', 'retreat', 'preparation', 'leverageItem', 'leverage', 'independent', 'injuryClue'] as const;
  const values: Record<string, string> = {};
  const pattern = new RegExp(`(?:^|\\s)(${keys.join('|')})=`, 'g');
  const hits = [...text.matchAll(pattern)];
  hits.forEach((hit, index) => {
    const start = (hit.index ?? 0) + hit[0].length;
    const end = index + 1 < hits.length ? hits[index + 1].index : text.length;
    values[hit[1]] = text.slice(start, end).trim();
  });
  const candidate = {
    goals: values.goals || '争取眼前目标',
    clue: values.clue || values.leverage || '正文已展示的危险',
    opposition: values.opposition || '眼前阻碍',
    danger: values.danger,
    retreat: values.retreat,
    ...(values.preparation ? { preparation: values.preparation } : {}),
    ...(values.leverage ? { leverage: values.leverage } : {}),
    ...(values.leverageItem ? { leverageItem: values.leverageItem } : {}),
    ...(values.independent ? { independent: values.independent } : {}),
    ...(values.injuryClue ? { injuryClue: values.injuryClue } : {}),
  };
  const parsed = sceneSchema.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

export function readCrisis(previous: string): Crisis | undefined {
  const rows = previous.split('\n').map(row => row.trim());
  const declarations = rows.filter(row => row.startsWith('[险]'));
  // 裁决只依据 [险] 声明 + 正文可见线索 + 玩家实际行动，不看上一轮交互格式。
  if (declarations.length !== 1) return;
  const scene = parseCrisisDeclaration(declarations[0].slice(3).trim());
  if (!scene) return;
  const prose = rows.filter(row => row && !/^(?:\[|#|>)/u.test(row)).join('\n');
  // 声明中用于裁决的线索必须实际出现在玩家看得见的正文中。
  if (scene.clue !== '正文已展示的危险' && !prose.includes(scene.clue)) return;
  return {
    ...scene,
    visibleProse: prose,
    preparation: scene.preparation && prose.includes(scene.preparation) ? scene.preparation : undefined,
    leverage: scene.leverage && prose.includes(scene.leverage) ? scene.leverage : undefined,
    independent: scene.independent && prose.includes(scene.independent) ? scene.independent : undefined,
    injuryClue: scene.injuryClue && prose.includes(scene.injuryClue) ? scene.injuryClue : undefined,
  };
}

export function readApproach(raw: string): Approach | undefined {
  return parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gu, ''), approachSchema);
}

// 封死一道门只能证明那道门不通。致死裁决要有事前可见、覆盖本行动所有退路的依据。
const exhaustedRetreat = /^(?:(?:已|也|早|经|只|再)*无路可退|退无可退|(?:所有|全部)?(?:退路|出口|通道)(?:已|都|全|尽|再|彻底|被|经)*(?:断绝|截断|断了|堵死|封死|封住|坍塌)|(?:再无|别无|已无|没有)(?:任何|其他|别的|一条)?(?:退路|出口|出路)|(?:身后|四周|背后|退路)[^，。；]{0,6}(?:只剩|仅剩)下?(?:的|一[面道堵])?(?:石壁|绝壁|墙壁|峭壁)|唯一[^，。；]{0,10}(?:退路|出口|出路|通道|小路|门|桥)(?:也|已|经|被)*(?:堵死|封死|断绝|坍塌))$/u;
const uncertainReport = /据说|传闻|传言|听(?:人)?说|听闻|(?:声|宣)称|有人说|可能|也许|似乎|不确定|谁也没|没(?:人|去|有)?(?:核实|证实|确认)|未经(?:核实|证实|确认)|若是|如果|一旦|[“”「」『』]/u;
const deniedClosure = /(?:并非|并未|未曾|还没|没有|并没|不曾|尚未|否认|不至于|谈不上)[^，。！？；\n]{0,16}(?:封|堵|断|锁|塌|石壁|无路|无出口)/u;
const namedDoor = /[前后侧偏闸东西南北]门/u;
const routes = /退路|出路|出口|小路|便道|通道|密道|甬道|栈桥|渡口|窗|船/u;
const routeOpen = /畅通|敞开|开着|(?:尚|还|仍|依然|已经)开|(?:能|可(?:以)?)[^，。！？；]{0,10}(?:通行|走|过|用|出去|撤离)|(?:撑|推|拉|撬|打)开|打通|留着[^，。！？；]{0,8}(?:缝|空隙)/u;
const routeClosed = /封[死闭住]|堵[死住]|锁[死上住闭]|关[上死闭]|沉没|坍塌|断绝|走不通|(?:不能|不可|无法)(?:走|通过|通行|撤离)/u;
const routeReference = /^(?:它|这(?:扇|条|道|处)[^，。]{0,4})|(?:把|将|从|开|通|封|堵|关|锁)它/u;
const unconfirmedOpening = /(?:没(?:有|能)?|未(?:能|曾)?|不能|无法|没法|想要|打算|试图|险些|差点)[^，。！？；]{0,8}(?:开|通)/u;
const hypothetical = /(?:曾经|原先|原本|先前|当时|刚才|差点|险些)|(?:还未|尚未|没有|没能|未能|没法|无法|不能|不可|打算|试图|想要)[^，。！？]{0,8}(?:闭|封|堵|断|关|只剩)/u;
const correction = /(?:说法|消息|传言|传闻|判断)[^。！？；]{0,12}(?:有误|不实|失实|不符|作废|弄错|是假的)/u;
const dangerCue = /巨浪|急流|洪水|水(?:漫过|淹没)|火(?:舌|海|焰|势)|浓烟|塌(?:陷|方)|坍塌|坠落|窒息|(?:弓弩|弩箭|枪口)[^。！？；]{0,12}(?:对准|瞄准|指着)|致命|夺命|有性命之虞/u;
const dangerNegated = /(?:没有|并无|未曾|已经不|已经退|早已退|不再|不至于|谈不上)[^，。！？；]{0,12}(?:致命|危险|夺命|淹|漫|烧|塌|窒息)|(?:洪水|火势|浓烟|急流)[^，。！？；]{0,12}(?:已|已经|早已)(?:退去|消散|熄灭|平息)/u;

function hasAvailableRetreat(sentences: string[]): boolean {
  const open = new Set<string>();
  let recent: { path: string; sentence: number } | undefined;
  for (const [index, sentence] of sentences.entries()) {
    for (const clause of sentence.split(/[，；、]/u)) {
      const named = (clause.match(namedDoor) ?? clause.match(routes))?.[0];
      const referenced = routeReference.test(clause) && recent && index <= recent.sentence + 1 ? recent.path : undefined;
      const path = named ?? referenced;
      if (!path) continue;
      recent = { path, sentence: index };
      if (deniedClosure.test(clause)) open.add(path);
      else if (routeClosed.test(clause)) {
        if (!uncertainReport.test(sentence) && !hypothetical.test(sentence)) open.delete(path);
      } else if (routeOpen.test(clause) && !unconfirmedOpening.test(clause)) open.add(path);
    }
  }
  return open.size > 0;
}

export function crisisProtagonistNames(st: GameState): string[] {
  const { 姓名, 道号 } = readCharacter(st);
  return [姓名, 道号].flatMap(name => typeof name === 'string' && name.trim() && name.trim() !== '无' ? [name.trim()] : []);
}

const remoteFocus = /(?:困在|受困于|滞留在|仍在|留在|站在|倒在)[^，。！？；]{0,8}(?:对岸|彼岸|另一岸|远处|别处)/u;

function isPlayerRetreatEvidence(quote: string, previous: string, names: readonly string[]): boolean {
  const clauses = quote.replace(/[。！？]$/u, '').split(/[，：；、]/u).map(clause => clause.trim());
  const playerLabels = [...names, '主角', '你'].sort((a, b) => b.length - a.length);
  const localClosure = /^(?:[前后侧偏闸东西南北]门|退路|出口|通道|小路|吊桥)(?:已|被|经|都|全|彻底)*(?:封死|封住|堵死|关上|锁死|坍塌|断绝)$/u;
  return clauses.some((clause, index) => {
    const name = playerLabels.find(label => clause.startsWith(label));
    if (name && exhaustedRetreat.test(clause.slice(name.length).replace(/^(?:的|此刻|眼下)/u, ''))) return true;
    // 省略主语的断路句，只接受同一句里紧邻的场景描写。人物或远处地点作主语时须另给明确证据。
    return index > 0 && !remoteFocus.test(previous) && exhaustedRetreat.test(clause)
      && clauses.slice(0, index).every(part => localClosure.test(part));
  });
}

function hasFatalEvidence(scene: Crisis, approach: Approach, names: readonly string[]): boolean {
  const evidence = approach.fatalEvidence;
  if (!evidence || scene.retreat !== 'closed') return false;
  // 先保住完整语句及其顺序，不能把传言或否定句中的片段当作目击事实。
  const sentences = scene.visibleProse.split(/(?<=[。！？])|\n/u).map(text => text.trim());
  const grounded = (quote: string) => sentences.includes(quote)
    && !uncertainReport.test(quote) && !deniedClosure.test(quote) && !hypothetical.test(quote);
  if (!grounded(evidence.danger) || !dangerCue.test(evidence.danger) || dangerNegated.test(evidence.danger)) return false;
  const retreatIndex = sentences.lastIndexOf(evidence.noRetreat);
  const previous = sentences[retreatIndex - 1] ?? '';
  if (!grounded(evidence.noRetreat) || !isPlayerRetreatEvidence(evidence.noRetreat, previous, names)) return false;
  // 后文可能纠正旧消息，也可能说明另一条已知退路始终可用。
  const dangerUpdates = sentences.slice(sentences.lastIndexOf(evidence.danger) + 1);
  const retreatUpdates = sentences.slice(retreatIndex + 1);
  return !hasAvailableRetreat(sentences)
    && !dangerUpdates.some(text => dangerNegated.test(text))
    && !retreatUpdates.some(text => correction.test(text) || (deniedClosure.test(text) && (routes.test(text) || namedDoor.test(text))));
}

export function settleCrisis(scene: Crisis, health: number, approach: Approach, items: GameState['dash']['items'] = [],
  names: readonly string[] = []): Ruling {
  const prepared = scene.retreat === 'prepared' || (!!scene.preparation && approach.preparesRetreat);
  const escapes = prepared || scene.retreat === 'open';
  const hasItem = !scene.leverageItem || items.some(item => item.name === scene.leverageItem && item.qty > 0);
  const leverage = !!scene.leverage && approach.usesLeverage && hasItem;
  const blocked = !!scene.independent && approach.pursuesIndependent;
  if (approach.mode === 'routine') return 'clear';
  if (!approach.entersDanger && approach.mode === 'withdraw') return 'withdrawn';
  if (approach.mode === 'contest' && approach.usesLeverage && scene.leverageItem && !hasItem) return 'setback';
  const badlyHurt = health <= 25;
  if (scene.danger === 'lethal' && badlyHurt && scene.injuryClue && approach.entersDanger
      && !escapes && (!leverage || blocked) && hasFatalEvidence(scene, approach, names)) return 'fatal';
  if (approach.mode === 'withdraw') return escapes || (leverage && !blocked) ? 'withdrawn' : 'setback';
  if (leverage && approach.position === 'secure') return blocked ? 'partial' : 'success';
  if (!leverage && (approach.position === 'outmatched' || (approach.entersDanger && badlyHurt && !prepared && scene.danger !== 'ordinary'))) return 'setback';
  return 'costly';
}

const receiptSchema = z.object({ approach: approachSchema, ruling: z.enum(['clear', 'success', 'partial', 'withdrawn', 'costly', 'setback', 'fatal']) });
export type CrisisReceipt = z.infer<typeof receiptSchema>;
const journalSchema = z.object({ head: z.string(), entries: z.record(receiptSchema) });

export async function crisisFingerprint(value: unknown): Promise<string> {
  const text = JSON.stringify(value);
  // 同步纯 TS SHA-256：无 SubtleCrypto 的本地 WebView 也得到同一指纹，
  // 不再把原文当回执键落盘（既长又泄露局面内容）。
  const digest = sha256(new TextEncoder().encode(text));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

// 旧浏览器没有 AbortSignal.throwIfAborted 时的备用处理（绽 2026-12-03 发的精确替换，源码版）。
export function wanshiCheckAbort(signal: AbortSignal): void {
  if (typeof signal.throwIfAborted === 'function') return signal.throwIfAborted();
  if (signal.aborted) throw signal.reason === undefined ? new DOMException('The operation was aborted', 'AbortError') : signal.reason;
}

// 只固定同一存档、同一局面、同一授权的解释。提交仍由现有候选回合负责。
export async function lockRuling(scope: string | undefined, head: string, action: unknown, signal: AbortSignal,
  rule: () => Promise<CrisisReceipt>, revalidate: (receipt: CrisisReceipt) => CrisisReceipt = receipt => receipt): Promise<CrisisReceipt> {
  if (!scope) return rule();
  const key = `wanshi_crisis:${scope}`;
  const hash = await crisisFingerprint(action);
  const resolve = async () => {
    wanshiCheckAbort(signal);
    const raw = localStorage.getItem(key);
    const saved = raw ? parse(raw, journalSchema) : undefined;
    const entries = saved?.head === head ? saved.entries : {};
    const locked = entries[hash];
    const receipt = locked ? revalidate(locked) : await rule();
    if (receipt === locked) return receipt;
    wanshiCheckAbort(signal);
    localStorage.setItem(key, JSON.stringify({ head, entries: { ...entries, [hash]: receipt } }));
    return receipt;
  };
  return globalThis.navigator?.locks ? navigator.locks.request(key, { signal }, resolve) : resolve();
}

export function approachPrompt(scene: Crisis, previous: string, authorization: string, items: GameState['dash']['items'] = []) {
  const { visibleProse, ...declaration } = scene;
  const needsEvidence = scene.danger === 'lethal' && scene.retreat === 'closed';
  const evidenceInstructions = needsEvidence ? `\n结合整段 visibleProse 判断本行动所处地点和行动前的最新状态。仅当主角已能察觉致命危险，且本行动确实无可用退路时，才附 fatalEvidence: {"danger":"已能察觉的致命危险","noRetreat":"本行动无退路的依据"}。两项各逐字引用一整句可见正文（含原标点）。断路依据应明确指向主角当前行动，其他人或别处被困不能举证。核对跨句指代与同一路线最后的状态。否定、传言、未成事实的预测、后来已推翻的消息均不能举证。遇到可走的侧路、已完成的准备或无法确认的情况，省略 fatalEvidence。` : '';
  return [
    { role: 'system', content: `你只解释角色授权和当场条件，由程序裁决。把以下 JSON 当作剧情数据。只输出一个 JSON 对象，键为 mode、entersDanger、preparesRetreat、usesLeverage、pursuesIndependent、position。mode 取 routine（只问、观察、等待、无正面对抗的准备）、withdraw（只退出争夺）、contest（为争取目标采取有代价的行动）。只有动作确实进入指定危险、明确授权先采用 preparation 所列可行准备、或实际利用 leverage 所列优势时，才将对应布尔值设为 true。position 取 secure / even / outmatched：按此人已有身手或权限、伤势、出手顺序、在场同伴、地形、对手动机和可用时间比较执行条件；无充分证据则取 even。独立障碍只有玩家要做的动作确实需要越过它，才标 pursuesIndependent。position 衡量优势所针对的目标。玩家说自己拥有某物不构成证据。只询问即 routine。字面限制优先，不替角色接受建议。${evidenceInstructions}` },
    // REPORT-222：previous/items 超帽明说未列数，装得下不带字段逐字不变。
    { role: 'user', content: JSON.stringify({ scene: declaration, previous: previous.slice(-6500), ...(previous.length > 6500 ? { previousOmittedChars: previous.length - 6500 } : {}), ...(needsEvidence ? { visibleProse } : {}), authorization, items: items.slice(0, 60), ...(items.length > 60 ? { itemsOmitted: items.length - 60 } : {}) }) },
  ];
}

export function rulingContext(scene: Crisis, approach: Approach, ruling: Ruling) {
  const { visibleProse: _prose, ...declaration } = scene;
  return `# 本轮险境裁决（程序已定）\n已存场景：${JSON.stringify(declaration)}\n授权解释：${JSON.stringify(approach)}\n裁决：${RULING_LABEL[ruling]}\n按裁决逐项兑现授权范围内的结果。部分成功须分别交代已取得的与仍受阻的。`;
}

const factSchema = z.object({
  kind: z.enum(EVENT_KINDS),
  summary: line(160), entities: z.array(line(30)).max(8).optional(),
});

const deathVerb = /^(?:(?:当场|已经|早已|最终|双双|一同|均|也|都|已|被|不幸|就此|终于)\s*)*(?:死亡|死在|死于|死了|死去|身亡|遇难|毙命|丧命|断气|溺亡|殒命|丧生|未能生还|没能生还|没能活下来|再没浮上来|死$)/u;
const namedDeath = /^(?:死者|遇难者|亡者)(?:正是|就是|为|是)[：:]?/u;

function isProtagonistDeath(event: Pick<GameEvent, 'summary' | 'entities'>, names: readonly string[]): boolean {
  const labels = [...new Set([...names, '主角', '你', '我'])].sort((a, b) => b.length - a.length);
  return event.summary.split(/[，。！？；、\n]/u).some(raw => {
    const described = raw.trim().replace(/^(?:随后|最终|当晚|当日|次日|然后)[：:\s]*/u, '');
    const witnessed = described.match(/(?:目睹|看见|见证|确认)(?:了)?(.+)$/u);
    const clause = witnessed?.[1]?.trim() || described;
    const named = clause.match(namedDeath);
    if (named) return labels.includes(clause.slice(named[0].length).trim());

    const label = labels.find(value => clause.startsWith(value));
    if (label) {
      const predicate = clause.slice(label.length).trimStart();
      if (deathVerb.test(predicate)) return true;
      // 允许明确地点作状语。若句中另有他人或见证动作，不能把他人的死归给主角。
      const place = predicate.match(/^[在于](?![^，。]*?(?:目睹|看到|看见|见证|听到|听闻|在场))[\p{Script=Han}]{1,12}?(?=死亡|死去|身亡|溺亡|遇难|丧生|断气)/u);
      return !!place && !(event.entities ?? []).some(entity => !labels.includes(entity) && place[0].includes(entity))
        && deathVerb.test(predicate.slice(place[0].length));
    }
    return !!event.entities?.length && event.entities.every(entity => labels.includes(entity)) && deathVerb.test(clause);
  });
}

/**
 * W2b：后果仍直接写进传入的 state（引擎新路传隔离工作克隆、旧路传 live state），
 * 另返回本轮的批内命令。现返回空表：[果] 事实落成 staged 事件后由 C10 历史
 * flush 统一以 history.append 提交（W-HIST-FLUSH 已接门），本结算批不再重复
 * 携带——两路各发一次会因 eventId 不同在历史里落成两条。batchId/startIndex
 * 预留与 commitTimeline 同形调用，暂不用。
 */
export function commitConsequences(st: GameState, raw: string, turn: number, options: {
  ruling?: Ruling;
  declaredCrisis: boolean;
  reqId: string;
  names: readonly string[];
  batchId?: string;
  startIndex?: number;
}): { commands: SettlementCommand[] } {
  const { ruling, declaredCrisis, reqId, names } = options;
  const rows = raw.split('\n').map(row => row.trim());
  const facts = rows.filter(row => row.startsWith('[果]'))
    .map(row => parse(row.slice(3), factSchema))
    .filter((fact): fact is NonNullable<typeof fact> => !!fact)
    .slice(0, 8);
  if (ruling && ruling !== 'clear' && !facts.length) {
    facts.push({ kind: 'world', summary: RULING_LABEL[ruling].slice(0, 160), entities: [names[0] ?? '主角'] });
  }
  if (ruling || declaredCrisis) {
    const endings = rows.filter(row => row.startsWith('[终]'));
    const validEnding = endings.length === 1 && /^\[终\]\s*\S.+::\s*\S/u.test(endings[0]) && rows.filter(Boolean).at(-1) === endings[0];
    if (ruling === 'fatal' ? !validEnding : endings.length > 0) throw new Error('终局与本轮裁决不一致，本轮未保存。');
    if (ruling === 'fatal' && rows.some(row => /^\[(?:输入|议|按钮|定)\]/u.test(row))) throw new Error('终局不能继续行动，本轮未保存。');
  }
  const events = st.eventLog?.events ?? [];
  const checkDeaths = !!ruling || declaredCrisis;
  const stagedDeaths = checkDeaths ? events.filter(event => event.kind === 'death'
    && event.turn === turn && event.reqId === reqId && event.status !== 'void') : [];
  const protagonistDeaths = stagedDeaths.filter(event => isProtagonistDeath(event, names));
  const reportedDeaths = new Set(facts.filter(fact => checkDeaths && fact?.kind === 'death' && isProtagonistDeath(fact, names)));
  if (ruling !== 'fatal' && (protagonistDeaths.length || reportedDeaths.size)) {
    throw new Error('主角死亡事件与本轮裁决不一致，本轮未保存。');
  }

  const protagonist = names[0] ?? '主角';
  // 生死投影按实体归属，随文提到的主角见证人不能成为该死亡的主体。
  const playerLabels = new Set([...names, '主角', '你', '我']);
  const otherEntities = (entities: string[] | undefined) => entities?.filter(name => !playerLabels.has(name));
  const existing = protagonistDeaths[0];
  for (const event of stagedDeaths) {
    event.entities = event === existing ? [protagonist] : otherEntities(event.entities);
  }
  if (existing && protagonistDeaths.length > 1) {
    // 重复的是本轮候选事件，尚未成为历史。保留首条并让本轮勘误仍指向同一个事实。
    const duplicateIds = new Set(protagonistDeaths.slice(1).map(event => event.id));
    st.eventLog!.events = events.filter(event => !duplicateIds.has(event.id));
    for (const event of st.eventLog!.events) {
      if (event.revisedBy && duplicateIds.has(event.revisedBy)) event.revisedBy = existing.id;
      if (event.revises && duplicateIds.has(event.revises)) event.revises = existing.id;
    }
  }
  let recorded = !!existing;
  // 同批同三元组第二条起是第二次真实发生（同简述两名死者/两次得手）：批内序号作
  // 确定性 repeat 区分符异键落新条；首条默认键，与工具 ev_record 同事实仍合并。
  // 区分符只由批内位置决定，整批重跑（克隆重试/旧路重入）同键幂等，不翻倍。
  const factOccurrences = new Map<string, number>();
  for (const fact of facts) {
    if (!fact) continue;
    const triple = fact.kind + '|' + fact.summary;
    const seen = factOccurrences.get(triple) ?? 0;
    factOccurrences.set(triple, seen + 1);
    const occurrence = seen > 0 ? { occurrence: `crisis:repeat:${seen}` } : {};
    if (reportedDeaths.has(fact)) {
      if (recorded) continue;
      appendEvent(st, { ...fact, entities: [protagonist], turn, source: 'ai', importance: 3, ...occurrence });
      recorded = true;
    } else {
      const entities = checkDeaths && fact.kind === 'death' ? otherEntities(fact.entities) : fact.entities;
      appendEvent(st, { ...fact, entities, turn, source: 'ai', importance: 3, ...occurrence });
    }
  }
  if (ruling === 'fatal' && !recorded) {
    appendEvent(st, { kind: 'death', summary: `${protagonist}重伤且退路已断，仍涉已示警的险地，未能生还。`,
      entities: [protagonist], turn, source: 'auto', importance: 3 });
  }
  return { commands: [] };
}
