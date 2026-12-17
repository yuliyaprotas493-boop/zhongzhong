// MIND-04 认知投影注入隔离预演（REPORT-068 线1，合流前不接生产
// 写入/注入路径、不改 prompt.ts；纯函数零模型调用、不改入参）。
// integrationBatches MIND-04 验收口径：投影字数有界、不在场者
// 秘密零泄漏、预算块锚点复核——本层只产限量投影文本+trace 分面，
// 注入接线待合流。预算块锚点（隔离副本 prompt.ts 实核）：分区块表
// 在 buildContextBlocks 的 blocks 数组（memoryFacts/anchor 邻近，
// 约 :653-:660），PROMPT_BUDGETS 在 :712、分区统计在 :764 起；
// 合流时认知投影应作独立 key+独立 max 进块表并登记分区统计，
// 不挤占正文/事实投影预算（INTEGRATION-REVIEW §4）。
//
// 口径出处（实验室 epistemic.js projectScene + decay.js
// projectScene + INTEGRATION-REVIEW §4 隐藏事实红线）：
// - 只注入在场人物各自所知；truth 侧永不注入；误信按信念注入，
//   模型演人物视角不是上帝视角。
// - decay 版按置信×显著性排序、低于提取阈不注入、预算截断。
//
// 与实验室的差异（登记，不静默）：
// 1. 生产信念形状是 text+conf+holder，无 fact-id 链接、无真值
//    布尔（types.ts MindBelief），故不标「知/误信」——标注须比对
//    真值侧，既读了不该读的侧、又会把对错判断泄进投影。改为
//    原样投影信念文本+标置信（holder 认为：…（置信x.xx）），
//    误信不纠正成真相。本函数根本不读 facts 内容（只计数留痕），
//    真值侧零泄漏由构造保证，不靠过滤。
// 2. 无显著性/衰减层（生产未接 decay）：排序退化为 conf 降序→
//    turn 降序→holder/text/id 字典序（确定性、入参顺序无关）；
//    minConf 默认 0 不设提取门（decay 阈 0.25 是衰减后置信口径，
//    生产 conf 是渠道初始值 1/0.8…，不可直接套用），参数保留
//    供衰减层接入后校准。
// 3. 在场门 fail-closed 严于实验室（实验室 agents 由调用方直给）：
//    grade 必须为 confirmed 且名单非空才投影，weak/缺 grade/
//    空名单一律空投影——名单须来自 MIND-03 gateSceneFeed 的
//    witnessPresent，weakCandidates 永不进本函数（sceneGateWire
//    weak 见证恒空，本层再设一道门防接线误传）。
// 4. 超帽显式计数不静默钳制：坏预算参数（负/NaN/非整数/
//    minConf 越界）整单 fail-closed 给理由，不钳到合法值；
//    字数帽/条数帽剔除逐项计数进 trace。单条超预算整条跳过
//    计数、后续小条仍可进（实验室 break 堵死整块，此处改
//    skip-and-continue 防一条长信念饿死整块投影）。
// 5. held/adjudication 隔离区永不进投影（只计数）；无 holder
//    信念不可归属、逐条剔除计数（防无主信念冒充在场者所知）；
//    坏 conf（NaN/越界）逐条隔离不钳制；同 holder 同文本去重
//    留高 conf（extract 已去重，此为防御层）。
// 6. 默认预算 1200 字/24 条为显式工程参数，未校准（参照：实验室
//    欲望投影 400、承诺投影 600、生产事实投影预算 3000；认知
//    投影与承诺/欲望投影同轮并存，取中间值待真量跑校准）。
import {
  SUPPORTED_MIND_VERSION,
  type MindBundleData,
  type MindSceneGrade,
} from './types';
import { omittedNote, omittedReserve } from './omittedNote';

/** 默认字数帽（未校准，见头注差异 6）。 */
export const MIND_PROJECTION_DEFAULT_BUDGET_CHARS = 1200;
/** 默认条数帽（未校准，见头注差异 6）。 */
export const MIND_PROJECTION_DEFAULT_MAX_LINES = 24;

/** 投影块标题（中性结构句，计入字数帽；空结果不带标题零占位）。 */
export const MIND_PROJECTION_HEADING =
  '# 在场人物各自所知（仅其本人视角，可能有误）';

export interface MindProjectionInput {
  /** 热层 bundle；旧档无 mind 传 undefined/null，空投影不报错。 */
  mind?: MindBundleData | null;
  /** 场景供数等级：只有 confirmed 投影（MIND-03 门控输出）。 */
  grade?: MindSceneGrade;
  /** confirmed 在场名单（gateSceneFeed.witnessPresent）。 */
  present?: readonly string[] | null;
  /** 字数硬帽（含标题）；缺省 MIND_PROJECTION_DEFAULT_BUDGET_CHARS。 */
  budgetChars?: number;
  /** 条数硬帽；缺省 MIND_PROJECTION_DEFAULT_MAX_LINES。 */
  maxLines?: number;
  /** 置信提取门 [0,1]；缺省 0 不设门（衰减层未接，见头注差异 2）。 */
  minConf?: number;
  /** 本轮已被违约通知真展示覆盖的程序信念，逐条精确排除。
   * 只作投影去重，不删账；ack 后下一轮自然恢复唯一提及。 */
  excludeBeliefs?: readonly {
    id: string; holder: string; text: string; turn?: number;
  }[];
}

export interface MindProjectionLine {
  holder: string;
  text: string;
  conf: number;
  turn?: number;
  id?: string;
}

export interface MindProjectionTrace {
  grade: MindSceneGrade | 'missing';
  presentCount: number;
  budgetChars: number;
  maxLines: number;
  minConf: number;
  /** 账本信念总数（坏形状条目亦计）。 */
  candidateBeliefs: number;
  projected: number;
  droppedAbsentHolder: number;
  droppedNoHolder: number;
  droppedInvalid: number;
  droppedBelowMinConf: number;
  droppedByBudget: number;
  droppedByLineCap: number;
  droppedOversize: number;
  droppedNoticeCovered: number;
  deduped: number;
  /** 真值侧/隔离区只计数不读内容（零泄漏留痕）。 */
  factsIgnored: number;
  heldIgnored: number;
  adjudicationIgnored: number;
  reasons: string[];
}

export interface MindProjectionResult {
  /** 限量投影文本；空结果为 ''（零占位，无标题无空行）。 */
  text: string;
  chars: number;
  lines: MindProjectionLine[];
  trace: MindProjectionTrace;
}

const isInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v);

export function projectMindBeliefs(
  input: MindProjectionInput,
): MindProjectionResult {
  const budgetChars = input?.budgetChars ?? MIND_PROJECTION_DEFAULT_BUDGET_CHARS;
  const maxLines = input?.maxLines ?? MIND_PROJECTION_DEFAULT_MAX_LINES;
  const minConf = input?.minConf ?? 0;
  const trace: MindProjectionTrace = {
    grade: input?.grade ?? 'missing',
    presentCount: 0,
    budgetChars: isInt(budgetChars) ? budgetChars : 0,
    maxLines: isInt(maxLines) ? maxLines : 0,
    minConf: typeof minConf === 'number' && Number.isFinite(minConf) ? minConf : 0,
    candidateBeliefs: 0, projected: 0,
    droppedAbsentHolder: 0, droppedNoHolder: 0, droppedInvalid: 0,
    droppedBelowMinConf: 0, droppedByBudget: 0, droppedByLineCap: 0,
    droppedOversize: 0, droppedNoticeCovered: 0, deduped: 0,
    factsIgnored: 0, heldIgnored: 0, adjudicationIgnored: 0,
    reasons: [],
  };
  const empty = (): MindProjectionResult =>
    ({ text: '', chars: 0, lines: [], trace });

  // 坏预算参数整单 fail-closed，不静默钳制。
  if (!isInt(budgetChars) || budgetChars <= 0
    || !isInt(maxLines) || maxLines <= 0
    || typeof minConf !== 'number' || !Number.isFinite(minConf)
    || minConf < 0 || minConf > 1) {
    trace.reasons.push('invalid-budget-params');
    return empty();
  }

  // 在场门：confirmed+非空名单才投影（weak/缺失 fail-closed）。
  if (input?.grade !== 'confirmed') {
    trace.reasons.push('scene-not-confirmed');
    return empty();
  }
  const present = new Set<string>();
  if (Array.isArray(input.present))
    for (const n of input.present)
      if (typeof n === 'string' && n.trim()) present.add(n.trim());
  trace.presentCount = present.size;
  if (!present.size) {
    trace.reasons.push('empty-present');
    return empty();
  }

  // bundle 门：旧档无 mind 空投影；未知版本/坏形状隔离不读。
  const mind = input.mind;
  if (!mind || typeof mind !== 'object') {
    trace.reasons.push('no-mind');
    return empty();
  }
  if (mind.version !== SUPPORTED_MIND_VERSION) {
    trace.reasons.push('unsupported-version');
    return empty();
  }
  const beliefs = mind.ledger?.beliefs;
  if (!Array.isArray(beliefs)) {
    trace.reasons.push('malformed-ledger');
    return empty();
  }
  trace.candidateBeliefs = beliefs.length;
  trace.factsIgnored = Array.isArray(mind.ledger?.facts)
    ? mind.ledger.facts.length : 0;
  trace.heldIgnored = Array.isArray(mind.held) ? mind.held.length : 0;
  trace.adjudicationIgnored = Array.isArray(mind.adjudication?.items)
    ? mind.adjudication.items.length : 0;

  // 逐条过滤：只留 holder 在场的合法信念（真值侧从不读内容）。
  const kept = new Map<string, MindProjectionLine>();
  for (const b of beliefs) {
    if (!b || typeof b !== 'object'
      || typeof b.text !== 'string' || !b.text.trim()
      || typeof b.conf !== 'number' || !Number.isFinite(b.conf)
      || b.conf < 0 || b.conf > 1) {
      trace.droppedInvalid++;
      continue;
    }
    const holder = typeof b.holder === 'string' ? b.holder.trim() : '';
    if (!holder) { trace.droppedNoHolder++; continue; }
    if (!present.has(holder)) { trace.droppedAbsentHolder++; continue; }
    if (b.conf < minConf) { trace.droppedBelowMinConf++; continue; }
    // 违约通知已真展示时，债权人那条程序信念不在同轮重复讲。
    // id+holder+text(+turn) 精确匹配，第三方/债务人同文信念保留；
    // 必须在同文去重前逐条过滤，同文异账未展示者不陪葬。
    if ((input.excludeBeliefs ?? []).some((x) => x.id === b.id
      && x.holder === holder && x.text === b.text.trim()
      && (x.turn === undefined || x.turn === b.turn))) {
      trace.droppedNoticeCovered++; continue;
    }
    const line: MindProjectionLine = {
      holder,
      text: b.text.trim(),
      conf: b.conf,
      ...(isInt(b.turn) ? { turn: b.turn } : {}),
      ...(typeof b.id === 'string' && b.id ? { id: b.id } : {}),
    };
    const key = holder + '\0' + line.text.replace(/\s+/g, ' ');
    const prev = kept.get(key);
    if (prev) {
      trace.deduped++;
      if (line.conf > prev.conf
        || (line.conf === prev.conf && (line.turn ?? -1) > (prev.turn ?? -1)))
        kept.set(key, line);
    } else kept.set(key, line);
  }

  // 确定性排序：conf 降序→turn 降序→holder/text/id 字典序。
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const sorted = [...kept.values()].sort((a, b) =>
    b.conf - a.conf
    || (b.turn ?? -1) - (a.turn ?? -1)
    || cmp(a.holder, b.holder)
    || cmp(a.text, b.text)
    || cmp(a.id ?? '', b.id ?? ''));

  // REPORT-196 按 holder 轮转选取：全局 conf 序下单人高置信
  // 信念可挤满条数/字数帽，其余在场者每轮零投影。选取序改为
  // 每人首条先于他人次条（holder 内仍 conf 序）；输出仍按
  // 全局排序，无帽压时文本逐字不变。
  const queues = new Map<string, MindProjectionLine[]>();
  for (const l of sorted) {
    const q = queues.get(l.holder) ?? [];
    q.push(l); queues.set(l.holder, q);
  }
  const selection: MindProjectionLine[] = [];
  for (let round = 0; selection.length < sorted.length; round++)
    for (const q of queues.values())
      if (round < q.length) selection.push(q[round]);

  // REPORT-201 截断明说：候选超条数/字数帽时预留尾行
  // 长度，尾行只计可见候选被帽截数（不在场/低置信不
  // 计数）；装得下不预留，文本逐字不变。
  const renderOf = (l: MindProjectionLine) =>
    `- ${l.holder}认为：${l.text}（置信${l.conf.toFixed(2)}）`;
  const totalCost = sorted.length
    ? MIND_PROJECTION_HEADING.length + 1
      + sorted.reduce((s, l) => s + renderOf(l).length + 1, -1)
    : 0;
  const reserve = (sorted.length > maxLines || totalCost > budgetChars)
    && budgetChars > MIND_PROJECTION_HEADING.length
      + omittedReserve(sorted.length)
    ? omittedReserve(sorted.length) : 0;
  const pickBudget = budgetChars - reserve;

  // 硬帽装配：标题计入字数帽；超帽逐项计数，单条超帽跳过不堵死。
  const picked = new Set<MindProjectionLine>();
  let text = '';
  let pickedChars = 0;
  for (const l of selection) {
    if (picked.size >= maxLines) { trace.droppedByLineCap++; continue; }
    const rendered =
      `- ${l.holder}认为：${l.text}（置信${l.conf.toFixed(2)}）`;
    const cost = (picked.size ? 1 : MIND_PROJECTION_HEADING.length + 1)
      + rendered.length;
    if (rendered.length + MIND_PROJECTION_HEADING.length + 1 > pickBudget) {
      trace.droppedOversize++;
      continue;
    }
    if (pickedChars + cost > pickBudget) {
      trace.droppedByBudget++;
      continue;
    }
    pickedChars += cost;
    picked.add(l);
  }
  const lines = sorted.filter((l) => picked.has(l));
  for (const l of lines) {
    const rendered =
      `- ${l.holder}认为：${l.text}（置信${l.conf.toFixed(2)}）`;
    text += (text ? '\n' : MIND_PROJECTION_HEADING + '\n') + rendered;
  }
  const omitted = trace.droppedByBudget + trace.droppedByLineCap
    + trace.droppedOversize;
  if (omitted > 0 && reserve > 0)
    text += (text ? '\n' : MIND_PROJECTION_HEADING + '\n')
      + omittedNote(omitted);
  trace.projected = lines.length;
  return { text, chars: text.length, lines, trace };
}
