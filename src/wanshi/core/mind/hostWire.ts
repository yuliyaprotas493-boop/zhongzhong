// MIND 宿主接线（REPORT-073，隔离副本预演，默认关）：把 063–072
// 纯函数串成宿主轮次管线形状的两个入口——轮末结算
// settleMindHostTurn 与下一轮投影块 buildMindHostProjectionBlock，
// 外加协议约束句 mindHostConstraintSentence。合流时宿主只需在
// 锚点处调用并翻开关；本批不改 prompt.ts/engine.ts/App.vue/
// parser.ts，生产行为零变化（开关关时同引用返回、零新增键、
// 投影零注入，tests/mindHost073.test.ts 钉住）。
//
// 为什么落在 core/mind/ 而不是 core/ 宿主层：接线逻辑全部是
// mind 纯函数的编排（门控→剥行→抽取→入账→隔离入队→投影），
// 无宿主状态依赖；放进 core/mind 使题材词守卫实扫覆盖本文件，
// 且宿主侧合流只多一行 import。开关不读环境/存储/全局：纯入参
// 判定，显式 enabled===true 才开，其余（含缺省/坏值）一律关，
// 防止配置漂移误开。开关的持久化与设置 UI 归合流裁决。
//
// 回放幂等声明（项目铁律，新增写入路径先声明）：同一轮输入
// （同 text+turnId+能力档案+名单）重放零增量——抽取批 id 按
// 内容哈希进 appliedIds（extractWire），隔离入队同 id 去重
// （adjudicateWire enqueueExtractHeld），scene 同 turn 同内容
// 幂等。宿主重试/回放重跑本入口不重复入账、不复活终态。
//
// 接线顺序红线（既有口径，本层只编排不改口径）：
// - 能力档案先判（assessSceneCapability），[场]名单经
//   gateSceneFeed 供数；调用方/模型自报 present 剥离留痕。
// - weak 或名单冲突：先 stripSceneSettlementLines 剥[场]行再喂
//   extract（空门 extractPresent=[]），弱名单只进 weakCandidates，
//   不落 scene 快照、不作见证。confirmed 才供数落快照。
// - 抽取入账后隔离行（quarantined/conflicts）入 held 队列，
//   不登记不发知识；裁决 decide/submit 归宿主 UI 合流接线。
// - 投影 grade 非 confirmed 一律空块（projectionWire fail-closed
//   再设一道门）；投影块独立 key+独立 max，不挤占 openItems/
//   正文预算；块形对齐 prompt tiers 的 {key,heading,lines,max}，
//   heading 为空因投影文本自带标题行（整串计入字数帽）。
//
// 合流锚点清单（隔离副本实核行号，2026-12-12；合流时复核）：
// 1. 投影注入：core/prompt.ts requestContext(:465) tiers 数组
//    (:631 起)，建议插在 openItems 块(:664)之前、anchor(:656)
//    之后；priorityCount(:589，现 11)是否含本块须裁决——含则
//    预算紧张时保投影，不含则可能被总预算裁掉（零泄漏不受
//    影响，只是本轮无投影）。分区统计 accountPromptRequest
//    groups(:763 起)须新增独立分组登记本 key+max，
//    PROMPT_BUDGETS(:712)是否新增条目与 projectionWire 默认
//    帽 1200 的关系一并裁决（参数未校准，勿当已校准）。
// 2. 轮末结算：core/engine.ts 两条保存路径——IDB v2 新路在
//    working 克隆上规划、submitSettledTurn(:1836)提交，旧路
//    原地写 st（settleTurn :1859 邻近）。本入口纯函数返回新
//    状态：新路对 working 调用后把 mind/scene 并入提交批次，
//    旧路调用后合并回 st（保对象身份的既有做法）。turn 取值
//    须与引擎一致（st.messages.length，:1823），创角轮不结算、
//    isMeta 轮不结算、同轮 logicalId 守卫的既有语义照旧；
//    本入口的回放幂等是第二道防线，不替代 logicalId 守卫。
// 3. 能力档案来源：宿主现无 MindSceneCapabilityProfile 供给
//    （模型能力档案归模型适配层，量跑登记后才有数）；无档案
//    时本层按 weak 跑（事实登记、见证全拒、投影空），这是
//    fail-closed 不是故障。knownAgents/protagonist 宿主须从
//    登记人物与主角名供给，不给则未知人物不查（extract 口径）。
// 4. 协议注入：结算行格式（[场]/[事实]/[言]/[谣]/[密]）与
//    约束句进哪份合同/协议说明归合流裁决（文学框定归绽）；
//    未注入协议前翻开关只会抽到模型自发写的行，宁缺毋滥。
// 5. 存档：types.ts GameState 已有 mind?/scene? 可选字段，
//    storage.ts migrateStateDetailed 已调 applyMindSceneMigration
//    (:539)；旧档零迁移不新增键已由 063+本批测试钉住，合流
//    无需再改存档层。冷段落 IDB、裁决 UI 仍待合流（072 登记）。
import {
  enqueueExtractHeld,
} from './adjudicateWire';
import {
  applyExtractDelta,
  classifyExtractOmitted,
  extractSettlementDelta,
  parseSceneLine,
  type MindExtractDelta,
} from './extractWire';
import {
  MIND_PROJECTION_DEFAULT_BUDGET_CHARS,
  projectMindBeliefs,
  type MindProjectionResult,
} from './projectionWire';
import {
  assessSceneCapability,
  gateSceneFeed,
  stripSceneSettlementLines,
  type SceneFeed,
} from './sceneGateWire';
import { settleTimeSettlementLines } from './timeSettle';
import { mindBlockTierFields } from './omittedNote';
import { settleLedgerSettlementLines } from './ledgerSettle';
import type { WorldDeadline } from './timeWire';
import {
  SUPPORTED_MIND_VERSION,
  type MindBundleData,
  type MindPromiseEvent,
  type MindSceneCapabilityProfile,
  type MindSceneGrade,
  type SceneSnapshot,
} from './types';

/** 接线开关默认值：关。合流翻开关须显式传 enabled:true。 */
export const MIND_HOST_WIRE_DEFAULT_ENABLED = false;

/** 投影块在 prompt tiers 中的独立 key（不与既有块重名）。 */
export const MIND_PROJECTION_BLOCK_KEY = 'mindBeliefs';

export interface MindHostWireOptions {
  /** 只有显式 true 才开；缺省/false/坏值一律关（fail-closed）。 */
  enabled?: boolean;
}

export function resolveMindHostWireEnabled(
  opts?: MindHostWireOptions | null,
): boolean {
  return opts?.enabled === true;
}

type S = { mind?: MindBundleData; scene?: SceneSnapshot };

export interface MindHostTurnInput {
  /** 本轮模型结算文本（含[场]与四形结算行，叙述行不抽）。 */
  text: string;
  turnId: number;
  batchId?: string;
  /** 模型场景能力档案；缺失=未测，按 weak（fail-closed）。 */
  capabilityProfile?: MindSceneCapabilityProfile | null;
  knownAgents?: readonly string[];
  protagonist?: string;
  /** 调用方/模型自报 present：一律剥离留痕，永不进供数名单。 */
  selfReportedPresent?: readonly string[] | null;
  /** 本轮权威时钟 elapsedTicks（REPORT-167 时间账原点
   * 锚定）；缺失不锚定。 */
  worldClockElapsedTicks?: number | null;
  /** 权威已死名单（REPORT-175）：死亡处置与死者欲望拦截
   * 只认它（身份册派生），模型行不能杀人。 */
  deadAgents?: readonly string[];
  /** REPORT-228：本轮请求里未结算回响是否真注入
   * （engine 按预算 injected 传）；false=被裁掉，记录
   * 保留下轮继续回响。未传按旧口径视为已送达。 */
  settlementEchoDelivered?: boolean;
  /** 本轮请求真注入的违约通知 id（engine 从注入块解析）：
   * 逐条 ack 删除，未注入/不在场未送达的保留继续等。 */
  promiseNoticeDeliveredIds?: readonly string[];
}

export interface MindHostTurnResult<T extends S> {
  state: T;
  enabled: boolean;
  applied: boolean;
  duplicate: boolean;
  grade?: MindSceneGrade;
  feed?: SceneFeed;
  delta?: MindExtractDelta;
  addedFacts: number;
  addedBeliefs: number;
  sceneApplied: boolean;
  /** 本轮新入隔离队列的条目 id（裁决 UI 合流时据此提示）。 */
  heldIds: string[];
  heldRefusedIds: string[];
  /** 本轮时间推进触发的期限意图（宿主裁决后果）。 */
  timeCrossed: WorldDeadline[];
  reason?: string;
  /** REPORT-226：本轮超帽未结算行总数（账本+期限）。 */
  omittedSettlementLines?: number;
  /** 本轮承诺阶梯变化事件（违约通知另走 outbox 落档）。 */
  promiseEvents: MindPromiseEvent[];
}

/** 轮末结算接线：门控→（weak 剥行）→抽取→入账→隔离入队。
 * 关时同引用返回入参状态，零新增键、零解析。 */
export function settleMindHostTurn<T extends S>(
  state: T,
  input: MindHostTurnInput,
  opts?: MindHostWireOptions | null,
): MindHostTurnResult<T> {
  if (!resolveMindHostWireEnabled(opts)) {
    return {
      state, enabled: false, applied: false, duplicate: false,
      addedFacts: 0, addedBeliefs: 0, sceneApplied: false,
      heldIds: [], heldRefusedIds: [], timeCrossed: [], promiseEvents: [], reason: 'host-wire-disabled',
    };
  }
  if (!state || typeof state !== 'object'
    || !input || typeof input !== 'object') {
    return {
      state, enabled: true, applied: false, duplicate: false,
      addedFacts: 0, addedBeliefs: 0, sceneApplied: false,
      heldIds: [], heldRefusedIds: [], timeCrossed: [], promiseEvents: [], reason: 'bad-input',
    };
  }
  const capability = assessSceneCapability(input.capabilityProfile);
  // [场]名单先经门控供数：取首行解析喂 gate；坏段不供数，
  // 坏行本身仍由 extract 隔离留痕（confirmed 时不剥行）。
  const sceneLine = String(input.text ?? '')
    .split('\n').map((l) => l.trim()).find((l) => /^\[场\]/.test(l));
  const parsed = sceneLine ? parseSceneLine(sceneLine) : null;
  const feed = gateSceneFeed({
    scene: parsed && !('error' in parsed) ? parsed : undefined,
    capability,
    selfReportedPresent: input.selfReportedPresent,
  });
  const text = feed.stripSceneLineBeforeExtract
    ? stripSceneSettlementLines(input.text)
    : input.text;
  const delta = extractSettlementDelta(
    {
      text,
      turnId: input.turnId,
      batchId: input.batchId,
      present: feed.extractPresent,
      knownAgents: input.knownAgents,
      protagonist: input.protagonist,
    },
    state.mind,
  );
  const applied = applyExtractDelta(state, delta);
  const held = enqueueExtractHeld(applied.state, delta);
  // REPORT-165 时间写入链：[时]推进/[期]期限同轮结算落档，
  // 与认知账同开关同 turnId；无时间行同引用零变化。
  const timed = settleTimeSettlementLines(
    held.state, input.text, input.turnId,
    input.worldClockElapsedTicks);
  // REPORT-168 承诺/欲望写入链：[诺]/[欲]同轮结算+每轮推进。
  // 违约通知 ack：只删本轮请求真注入的旧通知（turn 早于
  // 本轮），未送达保留；ack 与本轮结算同批落档，轮失败
  // 不保存则通知不丢。
  let ackedState = timed.state;
  const deliveredIds = new Set((input.promiseNoticeDeliveredIds ?? [])
    .filter((id) => typeof id === 'string' && id));
  if (deliveredIds.size && ackedState.mind?.promiseNotices?.length) {
    const kept = ackedState.mind.promiseNotices.filter(
      (n) => !(deliveredIds.has(n.id) && n.turn < input.turnId));
    if (kept.length !== ackedState.mind.promiseNotices.length) {
      const mind = { ...ackedState.mind };
      if (kept.length) mind.promiseNotices = kept;
      else delete mind.promiseNotices;
      ackedState = { ...ackedState, mind };
    }
  }
  const ledgered = settleLedgerSettlementLines(
    ackedState, input.text, input.turnId, input.knownAgents,
    feed.grade === 'confirmed' ? feed.witnessPresent : null,
    input.deadAgents);
  // REPORT-227：未结算计数落档供下一轮投影回响（226
  // 只到诊断面，模型下轮仍当已登记）。同轮重放取大
  // 不翻倍；后续轮次无超帽即清理（回响已在该轮请求
  // 投影送达），过期记录同样清理不长期 nagging。
  // REPORT-283：认知/场景隔离行同走回响计数（此前只入
  // held 队列，模型当已登记）。
  const extracted = classifyExtractOmitted(delta);
  // confirmed 时在场∩离场冲突行被门控剥离、不进隔离，
  // 此前无回响；计 1 条格式拒登。weak 剥行是能力门
  // 不是格式错，不计（防每轮误报）。
  // weak 空门下说话者不在场隔离是能力门、不是模型错，
  // 不计（与 weak 剥[场]行不计同口径，防每轮误报）。
  if (feed.grade !== 'confirmed') {
    const gateOnly = new Set(delta.quarantined
      .filter((q) => q.reasons.length
        && q.reasons.every((r) => r.startsWith('speaker-absent:')))
      .map((q) => q.line)).size;
    extracted.lines -= gateOnly;
    extracted.heldLines -= gateOnly;
  }
  if (feed.grade === 'confirmed'
    && feed.reasons.includes('present-departed-conflict')) {
    extracted.lines++;
    extracted.invalidLines++;
  }
  const omittedTotal = (timed.omittedLines ?? 0)
    + (ledgered.omittedLines ?? 0) + extracted.lines;
  let outState = ledgered.state;
  // 只有拒登行、无账本增量时 mind 可能不存在，回响无处
  // 落档会静默丢失；建最小 bundle 承载（隔离入队同口径）。
  if (omittedTotal > 0 && !outState.mind)
    outState = { ...outState, mind: {
      version: SUPPORTED_MIND_VERSION, turn: input.turnId,
      ledger: { facts: [], beliefs: [] } } };
  const prevOverflow = outState.mind?.settlementOverflow;
  if (omittedTotal > 0 && outState.mind) {
    // REPORT-228：旧回响本轮未送达又新超帽，条数累加
    // 不覆盖丢失，保留最早轮次+pendingEcho 继续回响。
    const carry = prevOverflow
      && prevOverflow.turn !== input.turnId
      && input.settlementEchoDelivered === false;
    const lines = prevOverflow?.turn === input.turnId
      ? Math.max(prevOverflow.lines, omittedTotal)
      : carry ? prevOverflow.lines + omittedTotal : omittedTotal;
    // REPORT-278：证据满子集同口径合并（同轮取大防重放
    // 翻倍，未送达累加），钳 ≤lines；为 0 不带键形状不变。
    const evNow = ledgered.omittedEvidenceLines ?? 0;
    const evPrev = prevOverflow?.evidenceLines ?? 0;
    const evidenceLines = Math.min(lines,
      prevOverflow?.turn === input.turnId
        ? Math.max(evPrev, evNow)
        : carry ? evPrev + evNow : evNow);
    // REPORT-280/281：拒登子集（时间行+账本行）同口径
    // 合并，钳 ≤lines。
    const invNow = (timed.omittedInvalidLines ?? 0)
      + (ledgered.omittedInvalidLines ?? 0)
      + extracted.invalidLines;
    const invPrev = prevOverflow?.invalidLines ?? 0;
    const invalidLines = Math.min(lines,
      prevOverflow?.turn === input.turnId
        ? Math.max(invPrev, invNow)
        : carry ? invPrev + invNow : invNow);
    // REPORT-283：隔离子集同口径合并，钳 ≤lines-ev-inv
    // （三子集不重叠，守恒不超报）。
    const heldPrev = prevOverflow?.heldLines ?? 0;
    const heldLines = Math.min(
      Math.max(0, lines - evidenceLines - invalidLines),
      prevOverflow?.turn === input.turnId
        ? Math.max(heldPrev, extracted.heldLines)
        : carry ? heldPrev + extracted.heldLines
          : extracted.heldLines);
    // REPORT-288：subTick 子集同口径合并，钳
    // ≤lines-ev-inv-held（四子集不重叠，守恒不超报）。
    const subNow = timed.omittedSubTickLines ?? 0;
    const subPrev = prevOverflow?.subTickLines ?? 0;
    const subTickLines = Math.min(
      Math.max(0, lines - evidenceLines - invalidLines - heldLines),
      prevOverflow?.turn === input.turnId
        ? Math.max(subPrev, subNow)
        : carry ? subPrev + subNow : subNow);
    const nextOverflow = {
      ...(carry
        ? { turn: prevOverflow.turn, lines,
            pendingEcho: true as const }
        : { turn: input.turnId, lines }),
      ...(evidenceLines > 0 ? { evidenceLines } : {}),
      ...(invalidLines > 0 ? { invalidLines } : {}),
      ...(heldLines > 0 ? { heldLines } : {}),
      ...(subTickLines > 0 ? { subTickLines } : {}),
    };
    if (JSON.stringify(prevOverflow) !== JSON.stringify(nextOverflow))
      outState = { ...outState, mind: { ...outState.mind,
        settlementOverflow: nextOverflow } };
  } else if (prevOverflow && outState.mind
    && input.turnId > prevOverflow.turn) {
    // REPORT-228：清理只认真送达；未送达保留并置
    // pendingEcho，投影窗口外继续回响，不静默过期。
    if (input.settlementEchoDelivered === false) {
      if (!prevOverflow.pendingEcho)
        outState = { ...outState, mind: { ...outState.mind,
          settlementOverflow: { ...prevOverflow,
            pendingEcho: true } } };
    } else {
      const { settlementOverflow: _drop, ...restMind } = outState.mind;
      outState = { ...outState, mind: restMind };
    }
  }
  return {
    state: outState,
    timeCrossed: timed.crossed,
    enabled: true,
    applied: applied.applied,
    duplicate: applied.duplicate,
    grade: feed.grade,
    feed,
    delta,
    addedFacts: applied.addedFacts,
    addedBeliefs: applied.addedBeliefs,
    sceneApplied: applied.sceneApplied,
    heldIds: held.ids,
    heldRefusedIds: held.refusedIds,
    ...(applied.reason ? { reason: applied.reason } : {}),
    ...(omittedTotal
      ? { omittedSettlementLines: omittedTotal } : {}),
    promiseEvents: ledgered.promiseEvents,
  };
}

export interface MindHostProjectionInput {
  capabilityProfile?: MindSceneCapabilityProfile | null;
  /** 本轮在场名单来源；缺省用 state.scene 快照。经门控供数，
   * weak/冲突时投影为空（fail-closed）。 */
  scene?: {
    present?: readonly string[] | null;
    departed?: readonly string[] | null;
  } | null;
  budgetChars?: number;
  maxLines?: number;
  minConf?: number;
}

/** prompt tiers 块形（core/prompt.ts tiers 元素同构）。 */
export interface MindHostProjectionBlock {
  key: string;
  heading: string;
  lines: string[];
  max: number;
  // REPORT-205：tier 尾行预留+拒行重算（budgetRequest
  // 同名字段），总预算裁行时尾行必进、未列数真。
  reserveTail?: number;
  reserveExtra?: number;
  tailRecount?: (rejected: string[]) => string[];
  /** 依赖块未完整注入时恢复的全量行（宁双注入不藏账）。 */
  fallback?: { ifKeyNotInjected: string; lines: string[];
    reserveTail?: number; reserveExtra?: number;
    tailRecount?: (rejected: string[]) => string[] };
}

export interface MindHostProjectionResult {
  enabled: boolean;
  grade?: MindSceneGrade;
  /** 空投影/关时为 null：宿主不插入块，零占位零注入。 */
  block: MindHostProjectionBlock | null;
  projection?: MindProjectionResult;
}

/** 下一轮投影块接线：门控供数→只投影在场者信念。
 * 关时 block=null 且不读账本。 */
export function buildMindHostProjectionBlock<T extends S>(
  state: T,
  input: MindHostProjectionInput,
  opts?: MindHostWireOptions | null,
): MindHostProjectionResult {
  if (!resolveMindHostWireEnabled(opts))
    return { enabled: false, block: null };
  const feed = gateSceneFeed({
    scene: input.scene ?? state.scene,
    capability: assessSceneCapability(input.capabilityProfile),
  });
  const projection = projectMindBeliefs({
    mind: state.mind,
    grade: feed.grade,
    present: feed.witnessPresent,
    budgetChars: input.budgetChars,
    maxLines: input.maxLines,
    minConf: input.minConf,
  });
  if (!projection.text)
    return { enabled: true, grade: feed.grade, block: null, projection };
  return {
    enabled: true,
    grade: feed.grade,
    block: {
      key: MIND_PROJECTION_BLOCK_KEY,
      heading: '',
      lines: projection.text.split('\n'),
      max: input.budgetChars ?? MIND_PROJECTION_DEFAULT_BUDGET_CHARS,
      ...mindBlockTierFields(projection.text.split('\n'),
        { nonCountableFirst: 1 }),
    },
    projection,
  };
}

/** 协议约束句接线：关时 undefined（协议零变化）；开时按能力
 * 档案判定（weak 必给，confirmed 仅 constraintRequired 时给）。 */
export function mindHostConstraintSentence(
  profile?: MindSceneCapabilityProfile | null,
  opts?: MindHostWireOptions | null,
): string | undefined {
  if (!resolveMindHostWireEnabled(opts)) return undefined;
  return assessSceneCapability(profile).constraintSentence;
}
