// MIND 四账本生产形态类型（MIND-01，隔离副本首批）。
// 本目录零豁免：引擎只认通用语义（事实/信念/在场名单/词表注入），
// 题材数据一律由世界定义注入，不写进引擎。见 STOCK-REGISTRY.md。
// 命名避让：GameState.ledger 是钱账；本 bundle 字段叫 mind，禁止复用。
// bundle 内部 ledger 是实验室既定形状（mind.ledger.facts/beliefs），
// 与钱账同名不同域，靠 mind 前缀隔离，移植时不改名以免与实验室证据脱钩。

import type { WorldTimeState } from './timeWire';

/** 一条世界事实（认知账本的真值侧；投影时永不直接注入，见接入评审）。 */
export interface MindFact {
  id?: string;
  text: string;
  turn?: number;
  source?: string;
}

/** 一条人物信念（可为误信；conf 必填且在 [0,1]，holder 为持有者名）。 */
export interface MindBelief {
  id?: string;
  text: string;
  conf: number;
  turn?: number;
  holder?: string;
}

/** 证据分级（实验室 quarantineEvidence）：A 亲历在场自动放行，
 * B 多源互证/C 弱证据人工裁决，D 无证据/称亲历却不在场/meta
 * 永不放行（人工批准也拒）。 */
export type MindEvidenceGrade = 'A' | 'B' | 'C' | 'D';

/** 一条被隔离/冲突挂起的结算行（随 mind 热层持久化，REPORT-065）。
 * 隔离区永不进投影、不发知识；promote 入账后 status=promoted 留痕，
 * reject/过期 status=rejected 留痕，终态条目可被帽策略先行淘汰。 */
export interface MindHeldEntry {
  id: string;
  kind: 'quarantine' | 'conflict';
  line: string;
  score?: number;
  reasons: string[];
  grade?: MindEvidenceGrade;
  why?: string;
  count: number;
  turn: number;
  status: 'held' | 'promoted' | 'rejected';
  subject?: string;
  predicate?: string;
  existingFactId?: string;
  incomingFactId?: string;
}

/** 一条待人工裁决条目（实验室 adjudicationQueue 形状）：
 * 只有 B/C 可入队，expiresTurn = enqueuedTurn + TTL（B50/C30），
 * 过期拒绝永不自动批准；decidedTurn 只在 approved/rejected 时有。 */
export interface MindAdjudicationItem {
  id: string;
  grade: 'B' | 'C';
  line: string;
  why: string;
  enqueuedTurn: number;
  expiresTurn: number;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  decidedTurn?: number;
}

/** 裁决审计痕（实验室 queue/gate audit 合并形状）。 */
export interface MindAdjudicationAudit {
  id: string;
  action: string;
  turn: number;
  why?: string;
}

/** 裁决队列持久化形状（随 mind 热层；旧档无此字段 = 空队列，
 * 零迁移不补键。实验室 serialize 的 v/checksum 不搬：生产靠
 * migrate 白名单校验，差异登记见 adjudicateWire 头注）。 */
export interface MindAdjudicationData {
  items: MindAdjudicationItem[];
  audit: MindAdjudicationAudit[];
  /** REPORT-274：audit 环形帽累计裁剪条数（>0 才带键，
   * shown+trimmed=曾入册全量；旧档无此键不猜数）。 */
  auditTrimmed?: number;
  /** REPORT-275：items 满帽淘汰终态累计条数（>0 才带键，
   * shown+evicted=曾入册全量；旧档无此键不猜数）。 */
  itemsEvicted?: number;
}

// 条数帽（超帽策略显式，见 adjudicateWire 头注）：终态条目先淘汰，
// pending/held 永不静默淘汰，全满时新入队显式拒绝；audit 环形帽。
export const MIND_HELD_CAP = 500;
export const MIND_ADJUDICATION_CAP = 500;
export const MIND_AUDIT_CAP = 1000;
/** 裁决过期轮数（实验室 adjudicationQueue TTL 初始值，逐字取用）。 */
export const MIND_ADJUDICATION_TTL: Record<'B' | 'C', number> = { B: 50, C: 30 };

/** 承诺账本条目（实验室 promise.js 形状，REPORT-066 隔离预演）：
 * kind 五类同账不同后果；兑现须证据、违约升级阶梯、改期须债权人
 * 同意。amount 为含息应付（按轮派生，见 promiseWire），paid 为
 * 已付；status=paid 时 paidTurn 必有。 */
export type MindPromiseKind = 'hook' | 'debt' | 'oath' | 'threat' | 'prophecy';
export type MindPromiseStatus =
  'open' | 'paid' | 'breached' | 'dissolved';
export type MindPromiseTier = 'normal' | 'remind' | 'pressure' | 'breach';
/** 违约成因：逾期（轮/天双轨任一先到）或欠誓者身故。
 * 旧档 breached 无此字段=成因未明，不猜。 */
export type MindPromiseBreachCause = 'overdue' | 'death';
/** 承诺阶梯变化事件（边沿触发）：字段自带当事人与双轨逾期，
 * 消费方不回查可能已淘汰/转移的账目。overdueTurns/Ticks
 * 无对应期限为 null，未到期为负（死亡违约常态），不钳制。 */
export interface MindPromiseEvent {
  id: string;
  kind: MindPromiseKind;
  text: string;
  debtor: string | null;
  creditor: string | null;
  cause: 'overdue-turn' | 'overdue-tick' | 'overdue-both' | 'death'
    | 'tier-change';
  fromTier: MindPromiseTier;
  tier: MindPromiseTier;
  turn: number;
  overdueTurns: number | null;
  overdueTicks: number | null;
  dueTurn: number | null;
  dueTick: number | null;
}
/** 违约通知 outbox 条目：与违约状态转换同批落档，下一轮起
 * 当事人到场（或主角本人是当事人）才详细送达，ack 后删；
 * 无时间过期——不在场不等于没违约。快照自带内容，账目
 * 后续补兑/原谅/淘汰不让通知变空。 */
export interface MindPromiseNotice {
  id: string;
  kind: MindPromiseKind;
  text: string;
  debtor: string | null;
  creditor: string | null;
  cause: MindPromiseBreachCause;
  turn: number;
  overdueTurns: number | null;
  overdueTicks: number | null;
}
export interface MindPromiseEntry {
  id: string;
  kind: MindPromiseKind;
  text: string;
  debtor: string | null;
  creditor: string | null;
  stakes: number;
  interest: number;
  buriedTurn: number;
  dueTurn: number | null;
  /** 按天期限（REPORT-170）：worldTime tick（1刻=半天），与
   * dueTurn 双轨取先到者升级；旧档无字段不补键。 */
  dueTick?: number | null;
  status: MindPromiseStatus;
  paid: number;
  amount: number;
  tier: MindPromiseTier;
  evidence: string[];
  paidTurn?: number;
  /** 转 breached 的轮（迟到补兑保留违约痕迹；旧档无字段不补键）。 */
  breachedTurn?: number;
  /** 违约成因（只随 breachedTurn；旧档无字段不补键）。 */
  breachCause?: MindPromiseBreachCause;
  /** 债权人原谅/放弃消解的轮（只随 dissolved；旧档无字段不补键）。
   * 与死亡消解/钩子镜像 dissolved 区分：这是债权人亲口免除，
   * 违约事实保留、不冒充 paid。 */
  dissolvedTurn?: number;
  /** 消解人（debt/oath 须等于 creditor、threat 须等于 debtor
   * 发威胁者撤回，程序门校验；只随 dissolved）。 */
  forgivenBy?: string;
  /** 消解证据（正文已发生的原谅/撤回；与上两字段全有或全无）。 */
  dissolveEvidence?: string;
}

/** 承诺条数帽（超帽先淘汰最旧终态，open 永不静默淘汰，全满显式
 * 拒绝；实验室无帽，此为显式工程参数未校准）。 */
export const MIND_PROMISE_CAP = 500;
/** 单条承诺证据引用帽。 */
export const MIND_PROMISE_EVIDENCE_CAP = 32;
/** 违约通知 outbox 帽（与承诺帽同量级：每条承诺一生至多
 * 违约一次，通知不先于账目被静默丢弃）。 */
export const MIND_PROMISE_NOTICE_CAP = 500;

/** 欲望账本条目（实验室 desire.js 形状，REPORT-069 隔离预演）：
 * kind 为世界定义注入的自由字符串（引擎不枚举题材欲望类别）；
 * drive/means/obstacle/urgency 均在 [0,10]。targetFact/premiseFacts
 * 引用认知账本事实 id，无据欲望（持有者无对应信念）不行动不投影，
 * 见 desireWire 认知门。行动只是意图，不改世界事实。 */
export interface MindDesireEntry {
  id: string;
  holder: string;
  kind: string;
  target: string | null;
  targetFact?: string;
  premiseFacts?: string[];
  drive: number;
  means: number;
  obstacle: number;
  urgency: number;
  progress: number;
  satiated: boolean;
  bornTurn: number;
  lastAdvanceTurn?: number;
}

/** 欲望意图回响条目（REPORT-169）：意图只是宿主叙事建议，
 * 不写世界事实；投影时同欲望可见性门（在场+信念覆盖）。 */
export interface MindDesireIntentEcho {
  id: string;
  holder: string;
  action: 'prepare' | 'approach' | 'scheme';
  kind: string;
  target: string | null;
  score: number;
  turn: number;
}

/** 欲望条数帽（超帽先淘汰最旧已满足，活跃永不静默淘汰，全满
 * 显式拒绝；实验室无帽，此为显式工程参数未校准）。 */
export const MIND_DESIRE_CAP = 500;
/** 单条欲望前提事实引用帽。 */
export const MIND_DESIRE_PREMISE_CAP = 16;

/** openItems 双写退役一轮对账记录（实验室 openItemsRetire 形状，
 * REPORT-070 隔离预演）：onlyOpen=仅存于 openItems 的活账 id，
 * onlyLedger=账本多出（不算未解释差异），statusDiff/fieldDiff/
 * ambiguous 任一非空即 dirty。evidenceRate 无 paid 时为 null，
 * 不冒充达标。 */
export interface MindRetireRound {
  turn: number;
  clean: boolean;
  onlyOpen: number[];
  onlyLedger: string[];
  statusDiff: number[];
  fieldDiff: number[];
  ambiguous: number[];
  evidenceRate: number | null;
  paidCount: number;
  paidWithEvidence: number;
  /** REPORT-277：本轮钩子因承诺账满帽未镜像条数（>0 才
   * 带键；已镜像/多候选不计，onlyOpen 含此数个钩子 id，
   * 原因由此字段明说，不淘汰活跃承诺；旧档不猜数）。 */
  hookMirrorOmitted?: number;
}

/** 双写退役阶段：dual-write 双写对账中；readonly-archive 过门停写
 * openItems 只读归档；drop-eligible 归档满期且门仍过，宿主可删
 * 字段（本引擎永不自删）。retiredTurn 只在后两阶段有。 */
export type MindRetirePhase = 'dual-write' | 'readonly-archive' | 'drop-eligible';
export interface MindOpenItemsRetireData {
  phase: MindRetirePhase;
  history: MindRetireRound[];
  retiredTurn?: number;
  /** REPORT-271：history 超帽淘汰最旧轮累计数，shown+此数=
   * 曾记录全量；无裁剪不带字段，旧档缺省不猜数。 */
  historyTrimmed?: number;
}

/** 对账历史帽（超帽淘汰最旧轮，显式工程参数未校准；退役门只看
 * 最近 needRounds 轮，帽须大于门轮数）。 */
export const MIND_RETIRE_HISTORY_CAP = 200;
/** 退役门默认：连续 clean 轮数/证据率下限/只读归档轮数
 * （实验室 openItemsRetire 初始值，未校准）。 */
export const MIND_RETIRE_NEED_ROUNDS = 20;
export const MIND_RETIRE_MIN_EVIDENCE_RATE = 0.9;
export const MIND_RETIRE_ARCHIVE_ROUNDS = 50;

/** 冷段在热层 manifest 里的登记（实验室 tier/coldpack 形状，
 * REPORT-071 隔离预演）：段本体进独立冷存储（合流时 IDB），热层
 * 只留 id/校验和/条数/字节数配对。manifest 坏 = 不知道缺什么，
 * 拒绝读该 bundle（整字段隔离），不静默当无冷层。 */
export interface MindColdSegmentMeta {
  id: string;
  checksum: string;
  beliefs: number;
  facts: number;
  bytes: number;
}
export interface MindColdManifest {
  version: number;
  segments: MindColdSegmentMeta[];
}

/** 冷段缺失/损坏降级登记（实验室 coldDegrade 形状）：随档持久，
 * 后到补合并据此清零；acknowledged 只表示玩家已知晓，不清登记。 */
export interface MindColdDegradeRecord {
  missing: string[];
  corrupt: string[];
  /** REPORT-260：名单各帽 1000，超帽未列条数落档
   * （shown+omitted=全量）；无截断不带字段，旧档
   * 缺省不猜数。只报数不报内容。 */
  missingOmitted?: number;
  corruptOmitted?: number;
  atTurn: number;
  acknowledged: boolean;
}

/** 热层信念上限（实验室 tier 默认 400，未校准）。 */
export const MIND_MAX_HOT_BELIEFS = 400;
/** 高显著保护线（实验室 tier：≥0.8 永不驱逐，未校准）。 */
export const MIND_SALIENCE_PROTECT = 0.8;
/** 事实留热显著线（实验室 tier：≥0.3 留热，未校准）。 */
export const MIND_FACT_HOT_SALIENCE = 0.3;
/** 单冷段条目帽（显式工程参数，未校准；实验室按字节分段未定值）。 */
export const MIND_COLD_SEGMENT_ITEMS = 200;
/** 体积门（REPORT-019 按千条实测重定：单档 mind 明文 1MB、
 * 整包 4MB；超限显式报错不半写，未经真千轮长档校准）。 */
export const MIND_MAX_BYTES = 1024 * 1024;
export const MIND_MAX_TOTAL_BYTES = 4 * 1024 * 1024;
export const SUPPORTED_COLD_MANIFEST_VERSION = 1;

/** 实物资产账条目（REPORT-178）：份额此前只分债账，实物/
 * 房产不在账内（176/177 登记）。text 为物品名（同名唯一
 * 身份，179 起不同主同名并存、同主同名靠 label 号区分），quantity 为可分量（缺省 1=不可分件），owner 为
 * 当前持有人；status=estate 表示持有人已亡且无继承人声明，
 * 留亡者名下待处置，不静默抹。死亡 [承] 按份额分量守恒，
 * 不可分件归最大份额继承人（最大余数法）。 */
export interface MindAssetEntry {
  id: string;
  text: string;
  /** 同名件区分号（REPORT-179）：同主同名多件靠号区分，
   * 无号为该主该名的唯一件；转移消歧/投影带号。 */
  label?: string;
  /** 品级（REPORT-181）：[物]|品: 登记，与背包/图鉴 grade
   * 三方对账；无品为日常物不强制。 */
  grade?: string;
  owner: string;
  quantity: number;
  status: 'held' | 'estate';
  turn: number;
  /** 最近一次部分转移记账键 turn|key（REPORT-179）：同轮
   * 重放零增量，下一轮同行是新转移照常。 */
  lastXfer?: string;
}

/** 资产条数帽（超帽新登记显式拒绝不淘汰存量，未校准）。 */
export const MIND_ASSET_CAP = 500;

/** 热层 bundle（随槽持久化）。version 只认 SUPPORTED_MIND_VERSION，
 * 未知版本隔离不读（防新档被旧程序读坏），不静默降级解析。 */
export interface MindBundleData {
  version: number;
  turn: number;
  ledger: { facts: MindFact[]; beliefs: MindBelief[] };
  /** 已应用抽取批次 id（mind:{turnId}:{批id/内容哈希}，接入评审 §3）：
   * 随热层持久化、永不冷存；重复应用据此 0 增量。旧档无此字段 =
   * 尚未应用任何批次，零迁移不补键。 */
  appliedIds?: string[];
  /** 冲突/隔离挂起条目（REPORT-065）：旧档无此字段不补键，
   * 坏形状只隔离该字段/该条目，账本不受牵连。 */
  held?: MindHeldEntry[];
  /** REPORT-275：held/promises/desires 满帽淘汰终态累计条数
   * （>0 才带键，shown+evicted=曾入册全量；旧档不猜数）。 */
  heldEvicted?: number;
  /** 人工裁决队列+审计（REPORT-065）：旧档无此字段不补键。 */
  adjudication?: MindAdjudicationData;
  /** 承诺账本（REPORT-066）：旧档无此字段不补键，坏条目逐条隔离。 */
  promises?: MindPromiseEntry[];
  promisesEvicted?: number;
  /** 下一个可分配承诺 seq（单调递增，终态淘汰后不复用；
   * 缺省=旧档，读档回填，分配口自愈兜底）。 */
  promisesNextSeq?: number;
  /** 违约通知 outbox（送达 ack 后删；旧档无此字段不补键，
   * 坏条目逐条隔离，账本不受牵连）。 */
  promiseNotices?: MindPromiseNotice[];
  /** 通知满帽被挤掉累计（只作诊断不进提示词：报数即泄漏
   * 不在场者秘密存在性）。 */
  promiseNoticesOmitted?: number;
  /** [场]漏出行连续计数（REPORT-067）：旧档无此字段不补键（=0），
   * 坏值只隔离该字段。语义见 sceneGateWire assessSceneMiss。 */
  sceneMissStreak?: number;
  /** 欲望账本（REPORT-069）：旧档无此字段不补键，坏条目逐条隔离。 */
  desires?: MindDesireEntry[];
  desiresEvicted?: number;
  /** 欲望意图回响（REPORT-169）：advanceDesires 触发的意图
   * 落档供下一轮投影消费；旧档无此字段不补键，坏条目逐条隔离。 */
  desireIntents?: MindDesireIntentEcho[];
  /** 意图超帽未列计数（REPORT-262）：落档/导入超 64 帽
   * 被丢的意图条数+发生轮，投影在回响窗口内明说；
   * 恰帽无字段，旧档无此字段不补键，坏形状只隔离该字段。 */
  desireIntentsOmitted?: { turn: number; count: number };
  /** openItems 双写退役对账/阶段（REPORT-070）：旧档无此字段不
   * 补键（=双写期未开始对账），坏容器只隔离该字段。 */
  openItemsRetire?: MindOpenItemsRetireData;
  /** 冷段登记（REPORT-071）：旧档无此字段不补键（=未分层）；
   * 形状坏整字段隔离（拒绝读该 bundle，不静默丢冷记忆）。 */
  coldManifest?: MindColdManifest;
  /** 冷段缺失/损坏登记（REPORT-071）：旧档无此字段不补键；
   * 坏形状只隔离该字段（manifest 仍在，缺失可重新评估）。 */
  coldDegrade?: MindColdDegradeRecord;
  /** 世界时间账本（REPORT-150 机制、164 正式落档）：旧档无
   * 此字段不补键；坏形状只隔离该字段，账本不受牵连。
   * tick 为抽象单位，换算声明归宿主（159 对账桥），
   * 到期判定只认权威世界时钟，本字段不作第二块表。 */
  worldTime?: WorldTimeState;
  /** 实物资产账（REPORT-178）：旧档无此字段不补键，坏条目
   * 逐条隔离，账本不受牵连。 */
  assets?: MindAssetEntry[];
  /** 资产导入超帽未入账累计（REPORT-276）：导入合法条目
   * 超 500 帽被丢的件数（>0 才带键，shown+omitted=导入
   * 合法全量；坏条目隔离不计，旧档不猜数）。运行时满帽
   * 拒入走 settlementOverflow 回响，不进此计数。 */
  assetsOmitted?: number;
  /** 未结算行回响（REPORT-227）：上轮结算行超单轮帽
   * 未入账的条数，下一轮投影只报条数提醒重发；
   * 旧档无此字段不补键，坏形状只隔离该字段。 */
  settlementOverflow?: { turn: number; lines: number;
    /** REPORT-278：lines 中因承诺证据已满拒付的子集
     * （>0 才带键，≤lines）。此类重发进不了、该诺仍
     * 未了结，回响措辞与满帽腾位分开明说。 */
    evidenceLines?: number;
    /** REPORT-280：lines 中时间行格式/范围拒登的子集
     * （>0 才带键，≤lines）。重发原行进不了，须改对
     * 格式/范围，回响措辞与满帽腾位分开明说。 */
    invalidLines?: number;
    /** REPORT-283：lines 中认知/场景行隔离未登记的子集
     * （>0 才带键，≤lines，与 evidence/invalid 不重叠）。
     * 语义/污染/极性冲突隔离待裁决，重发原行进不了，
     * 回响措辞与拒登/满帽分开明说。 */
    heldLines?: number;
    /** REPORT-288：lines 中时长小于半天刻度取整为零的
     * 子集（>0 才带键，≤lines，与其余子集不重叠）。
     * 须按半天或整天重发，回响措辞分开明说。 */
    subTickLines?: number;
    /** REPORT-228：回响未真送达（总预算裁掉）时置位，
     * 窗口外继续回响直到送达，不静默过期。 */
    pendingEcho?: true };
}

/** 场景供数等级（REPORT-067，MIND-03 能力门控）：confirmed 才可作
 * 见证供数；weak 永不作见证、永不升 confirmed。 */
export type MindSceneGrade = 'confirmed' | 'weak';

/** 模型场景能力档案（实验室量跑实测登记，REPORT-012/013/015/017/018）：
 * sceneParseRate=[场]行出行率、sceneF1=在场名单 F1、spuriousLines=
 * 误出行数（量跑样本内自创入场者行数）、sampleCount=量跑样本量、
 * constraintRequired=该模型须常驻「不得自创入场者」约束句才过门、
 * verifiedAt=实测登记时间。任一缺失=未测，门控按 weak（fail-closed）。 */
export interface MindSceneCapabilityProfile {
  modelId?: string;
  sceneParseRate?: number;
  sceneF1?: number;
  spuriousLines?: number;
  sampleCount?: number;
  constraintRequired?: boolean;
  verifiedAt?: string;
}

/** confirmed 三门（实验室实测口径）：parse≥90% 且 F1≥0.8 且误出行=0。 */
export const SCENE_PARSE_RATE_MIN = 0.9;
export const SCENE_F1_MIN = 0.8;
export const SCENE_SPURIOUS_MAX = 0;
/** 样本量下限：显式工程参数，未校准（实验室量跑批大小不一，
 * 此处先定 30 防小样本偶然过门，校准待真量跑数据）。 */
export const SCENE_MIN_SAMPLES = 30;

/** 场景快照：在场/已离场名单（confirmed 供数，模型自报不算）。 */
export interface SceneSnapshot {
  version?: number;
  turn: number;
  present: string[];
  departed: string[];
}

/** 世界定义注入的词表（MIND-08）：同义组 + 反义对，缺省空表零题材词。 */
export interface WorldWordTables {
  synonymGroups?: readonly (readonly string[])[];
  antonymPairs?: readonly (readonly [string, string])[];
}

export const SUPPORTED_MIND_VERSION = 1;
export const SUPPORTED_SCENE_VERSION = 1;
