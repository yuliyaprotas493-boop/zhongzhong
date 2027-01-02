// 块协议类型（与 v59 输出协议一一对应）
import type { TujianRegistry } from './core/tujian';
import type { InspirationLibrary } from './core/inspiration';
import type { GenreId } from './text/genreMeta';
import type { MechanismId } from './text/mechanisms';
import type { Timeline } from './core/timeline';
import type { CrisisReceipt } from './core/crisis';
import type { ModelPlanItem } from './core/kernel/plan';
import type { MindBundleData, SceneSnapshot } from './core/mind/types';

export type Tone = 'bold' | 'steady' | 'warm' | 'risky';

export interface BlockBase {
  id: number;
  type: string;
}

export interface ChapterBlock extends BlockBase { type: 'chapter'; title: string }
export interface ProseBlock extends BlockBase { type: 'prose'; text: string }
export interface ThinkBlock extends BlockBase { type: 'think'; text: string; streaming?: boolean; open?: boolean }
export interface StateNoteBlock extends BlockBase { type: 'state'; text: string }
export interface RegistrationBlock extends BlockBase { type: 'registration'; character: string[]; cultivation: string[] }
export interface LedgerBlock extends BlockBase { type: 'ledger'; rows: string[]; open: boolean; mixed: boolean }
export interface ErrorBlock extends BlockBase { type: 'error'; text: string }
export interface ChoiceItem { title: string; detail: string; tone: string; opens: boolean }
export interface ChoiceSubmission {
  selected: { title: string; detail: string }[];
  freeText: string;
  advanceOnly: boolean;
}
export interface ChoiceAuthorization extends ChoiceSubmission { sourceIndex: number }
export interface ChoiceListBlock extends BlockBase { type: 'choices'; items: ChoiceItem[]; done: boolean; picked: number[]; freeText: string; sent: string | null }
export interface EndingBlock extends BlockBase { type: 'ending'; title: string; verdict: string }
export interface ProposalBlock extends BlockBase { type: 'proposal'; text: string; note: string; done: boolean; sent: string | null }
export interface FormBlock extends BlockBase { type: 'form'; kind: string; title: string; payload: any; done?: boolean; sent?: string | null }
/** 交互组件提交回执（生命周期持久化，2026-12-10）：
 *  交互块不随存档保存（由主持原文每次重放解析），已提交/已跳过的事实必须落在主持消息上，
 *  回放重建时直接读它恢复 done/sent，不依赖运行时状态。
 *  slot 按该条消息里 form / choices / proposal 的出现顺序从 0 起数（与解析顺序一致）。 */
export interface InteractiveReceipt {
  slot: number;
  /** 玩家提交的原文（折叠行的决定摘要从这里取） */
  sent: string;
  /** 提交时间（毫秒），取「最后一条可反悔的决定」时用 */
  at: number;
  /** 改过几次（改决定时 +1，摘要标「已修改」） */
  revised?: number;
}

/** Indexed by the message's recognized fence order. */
export interface CompositionReceipt {
  /** Host layout anchor only, never an action or state grant. */
  revisionOf?: string;
  /** Data-only lifecycle journal; not a capability or remote idempotency key. */
  lifeRequest?: import('./core/lifeRequest').LifeRequestRecord;
  validated: boolean;
  submitted?: string;
  at: number;
  /** 结算不确定标记（U05-FAST uncertain 持久化）：execute 抛错、世界是否已变
   *  不可知时落盘；恢复后 seed 进 IntentRouter 不确定账本，阻断重结算。
   *  submitted 已落账时不带此标记（committed 事实优先，迁移时归一化剥除）。 */
  settlement?: 'uncertain';
  uncertainAt?: number;
  /** 玩家查账核对后的裁决留痕（uncertain 核对释放 UI）：confirmed-committed
   *  = 已生效（submitted 同步落标记、永久阻断重提）；confirmed-not-committed
   *  = 未生效（uncertain 已释放、可重新提交）。裁决本身不是授权，不产生能力。 */
  uncertainResolution?: 'confirmed-committed' | 'confirmed-not-committed';
  uncertainResolvedAt?: number;
}
export interface DTableBlock extends BlockBase { type: 'dtable'; head: string[]; rows: string[][] }
/** 图鉴详情卡：主持点名亮出已注册条目（[卡片] 条目名），渲染按注册表实时解析 */
export interface CardBlock extends BlockBase { type: 'card'; name: string }
/** 图集轮播：主持亮出已注册条目的生图（[图集] 条目名，顿号/逗号分隔），渲染按注册表实时解析 */
export interface GalleryBlock extends BlockBase { type: 'gallery'; names: string[] }
/** 每轮四行小计划（[计] 经营/篇幅/人物/主角所知）：解析保留、不显示、不写任何状态 */
export interface PlanBlock extends BlockBase { type: 'plan'; lines: string[] }
/** 自由生成的流式交互组件（<<<widget>>> / ```widget）：模型自主创作 HTML/CSS/JS，边吐字边实时渲染 */
export interface WidgetBlock extends BlockBase { type: 'widget'; title: string; code: string; streaming?: boolean; fence?: import('./protocol/widgetFence').WidgetFence }

export type GameBlock =
  | ChapterBlock | ProseBlock | ThinkBlock | StateNoteBlock | RegistrationBlock
  | LedgerBlock | ErrorBlock | ChoiceListBlock | EndingBlock | ProposalBlock
  | FormBlock | DTableBlock | CardBlock | GalleryBlock | PlanBlock | WidgetBlock;

export interface DashPerson { name: string; role: string; val?: number; note: string }
/** 行囊物品：A02 扩展 grade/source 可选字段，旧数据缺省合法（设计见 docs/A01-修行系统数据模型设计.md） */
/** 行囊物品：grade/source A02 可选；price/priceCurrency 最近已知成交单价
 * （结算买/卖写入，旧档缺省时投影层从 desc 显式单价派生，见 core/itemPrice）。 */
export interface DashItem { name: string; qty: number; desc: string; grade?: string; source?: string; price?: number; priceCurrency?: string }
export interface QuestItem { name: string; status: string; desc: string }

/* —— 修行系统数据模型（A02 落地，设计见 docs/A01-修行系统数据模型设计.md） —— */

/** 静态角色信息固定键：写入既有 character 容器（其类型仍为 Record<string, unknown>，键名中文与 AI 上下文一致） */
export interface CharacterFields {
  姓名: string;
  /** 剧情正式起号前不存在；无道号时界面显示姓名 */
  道号?: string;
  性别?: string;
  /** 创角原文文本（如「十六」） */
  年龄?: string;
  出身?: string;
  灵根?: string;
  [k: string]: unknown;
}

export interface LifespanInfo {
  /** 寿元上限（年），AI 报告；本地无境界→寿元数值表，不硬编码 */
  span?: number;
  /** 文字说明（如「约百二」） */
  note?: string;
}

export interface BreakthroughProgress {
  /** 目标境界/层次 */
  target: string;
  /** 条件与进度描述（叙事信息） */
  note: string;
  /** 报告幕序 */
  turn: number;
}

/** 动态修行状态：AI 报告，整体 replace 语义（同值覆盖，回放幂等）；未报告为 undefined，界面显示「未记录」，不造默认境界 */
export interface CultivationState {
  /** 境界名，如「炼气」；Tooltip.resolveGrade 可识别时获得境界色，不可识别素色降级 */
  realm: string;
  /** 阶内小等：如「三层」「中期」「圆满」 */
  realmTier?: string;
  /** 系统化年龄（数值）；显示优先于此，缺省回落 character.年龄 文本 */
  ageYears?: number;
  lifespan?: LifespanInfo;
  /** 修行状态自由文本：闭关/游历/正常…… */
  status?: string;
  /** 突破进度卡；进入新境界时由 AI 输出新状态自然清空 */
  breakthrough?: BreakthroughProgress | null;
  /** 最近一次报告时的幕序 */
  updatedAtTurn: number;
}

export type LedgerKind = 'income' | 'expense' | 'debt' | 'credit' | 'repay' | 'adjust';

export interface LedgerEntry {
  /** 新账使用主持消息下标与本幕操作编号；旧账保留原 id。 */
  id: string;
  kind: LedgerKind;
  /** 正数绝对值（方向由 kind 表达）；adjust 为带符号校正项（可负） */
  amount: number;
  /** 默认本局主币（[货币] 声明的首个，未声明时为题材首币种）；不做跨币种换算 */
  currency: string;
  desc: string;
  /** 主持消息下标；界面据此查找正文章节，不冒充游戏日期 */
  turn: number;
  /** 真实时间戳，仅用于排序 */
  at: number;
  /** AI 原行，供勘误回查 */
  raw: string;
}

export interface PendingLedgerEntry {
  id: string;
  operationId?: string;
  raw: string;
  reason: string;
  closedBy?: string;
}

export interface LedgerData {
  entries: LedgerEntry[];
  pending?: PendingLedgerEntry[];
  /** 从此主持消息起，回放只读已结算流水和待核对记录。缺省保留旧回放行为。 */
  checkedFromTurn?: number;
}

/* —— 剧情事件日志（EVENT 队列 EVENT-02）：append-only 结构化事实流，长期记忆的基础数据层 ——
   职责边界：只记「发生过什么事实」（谁、何时、什么事、是否仍有效）；
   数值归 ledger/decisions，实体静态资料归 tujian，当前态叙事归 chronicle，不在此重复保存。 */

/** 事件类型：覆盖长期剧情记忆的主要事实类别；写入口（EVENT-03/04）按白名单校验 */
export type EventKind =
  | 'relief'        // 救助/恩情（救助、施援、赠药疗伤）
  | 'promise'       // 承诺/约定（长期承诺、契约、邀约成立）
  | 'item_transfer' // 物品流转（交付、托付保管、转交、质押）
  | 'betrayal'      // 欺骗/背叛（谎言坐实、倒戈、关系破裂）
  | 'relationship'  // 关系变化（不属上述类别的恩怨/亲疏转变）
  | 'desire'        // 心愿/个人目标（人物表达想抵达的下一步；引擎脉搏据此检查是否被推进）
  | 'death'         // 死亡/永久离场
  | 'quest'         // 任务变化（完成、失败、目标重大变更）
  | 'foreshadow'    // 伏笔/悬念（埋钩、待兑现的线）
  | 'world';        // 世界/里程碑大事（境界突破、势力变动、远行启程）

/** 重要性：1=近期（影响几幕）2=中期 3=永久（长期记忆底线，注入与裁剪时最后丢弃） */
export type EventImportance = 1 | 2 | 3;

/** 有效性：active=仍有效（缺省）；closed=已了结/收束；void=被勘误作废（不删除、保留追溯线索，注入时跳过） */
export type EventStatus = 'active' | 'closed' | 'void';

/** 单条剧情事件：不复制状态数值与实体资料（那些归 ledger/tujian/chronicle），summary 为唯一叙事字段 */
export interface GameEvent {
  /** 确定性幂等键：turn+kind+summary 稳定 hash（算法对齐账目幂等键，前缀 E 区分命名空间）；AI 重复上报/回放只落一条 */
  id: string;
  /** v2 发生键：turn+kind+summary 的 128 位内容键；同三元组的第二次真实发生
   * 带不同发生键（调用方给 occurrence 区分符，或作废后重报派生），不再被
   * 32 位 id 幂等误合并。旧档缺省，读档时按三元组回填默认发生键。 */
  occurrenceKey?: string;
  /** 发生幕序（messages.length 口径，与 LedgerEntry.turn 同源） */
  turn: number;
  /** 真实时间戳，仅用于排序 */
  at: number;
  kind: EventKind;
  /** 一句话简述（建议 ≤60 字），与 turn/kind 共同构成幂等键 */
  summary: string;
  /** 相关实体名：图鉴条目名或 [关系] 人名（弱关联键，按名称对齐，不建外键） */
  entities?: string[];
  /** REPORT-249：超帽/超长未列实体数（shown+未列=distinct 全量）；无未列缺省，旧档缺省合法 */
  entitiesOmitted?: number;
  /** REPORT-249：超帽未列人物 ID 数；无未列缺省，旧档缺省合法 */
  personIdsOmitted?: number;
  /** 重要性等级；写入口缺省按 2 处理 */
  importance: EventImportance;
  /** 有效性状态；缺省（或旧数据缺字段）视为 active */
  status?: EventStatus;
  /** 来源：auto=系统在确定性节点自动生成；ai=AI 主动记录 */
  source: 'auto' | 'ai';
  /** 请求标识（EVENT-FIX-04）：同一轮 AI 请求写入的事件共享同一 reqId；旧档无此字段 */
  reqId?: string;
  /** 生成中断标记（EVENT-FIX-04）：该请求未正常结束、正文未持久化；事件反映的工具状态变更仍然真实。
      仅做标记供追踪，不影响注入/查询行为；旧档无此字段 */
  interrupted?: true;
  /** 被 ev_query 命中次数（提取强化，对齐记忆巩固：常被提取的事件升入重要档注入；旧档无此字段） */
  extracts?: number;
  /* —— 生命周期与纠错（MEMORY-02）：全部可选字段，旧档缺省合法 —— */
  closedAt?: number;
  closeNote?: string;
  voidAt?: number;
  voidReason?: string;
  revises?: string;
  revisedBy?: string;
}

/** 事件日志容器：append-only；容量上限与裁剪策略见 core/eventLog.ts */
/** REPORT-251：trimmedEvents = 超 MAX_EVENTS 容量裁剪累计丢弃条数
    （旧档缺省=0/未知，shown+裁剪=曾入册全量）；无裁剪无字段。 */
export interface EventLogData { events: GameEvent[]; trimmedEvents?: number }

/** 游戏时间：扩展位。当前无可靠计时来源，禁止本地推算；待未来 AI 协议报告后启用 */
export interface GameTimeInfo { day?: number; anchor?: string }

/** 一轮人生戏的历史摘要（v1.3.19，见 core/historySummary.ts；v1.3.20 起只记选择原话，不记轮次）：纯本地从已保存输入提取，
 * 不调模型；以主持消息下标为键，同一输入总产生同一条；旧档无此字段，按空处理。 */
export interface HistorySummary {
  v: 1 | 2;
  assistantIndex: number;
  /** 稳定轮号（第N轮地址）：盖章后不随下标前移/续写重排；旧记录缺省，本地回填补。 */
  round?: number;
  line: string;
  fingerprint: string;
  // v2（摘要四项）：决定仍是 line；承诺/钩子/变化取模型每轮末写的 [摘要] 块，缺失即无。
  promise?: string;
  hook?: string;
  change?: string;
  // REPORT-245：存档层 200 字截断的未列字数（shown 内容+未列=原长）；无截断不带，旧档零迁移。
  trunc?: { line?: number; promise?: number; hook?: number; change?: number };
}

/** 未了结的钩子 / 承诺：程序按每轮末 [摘要] 块记的账（v1.3.25；见 core/openItems.ts）。 */
export interface OpenItem {
  /** 程序给的号，单局内递增；提示词里照这个号认（钩子#3 / 承诺#2）。 */
  id: number;
  kind: 'hook' | 'promise';
  /** 一句话（去标点空白后 ≤200 字）。 */
  text: string;
  /** 到期轮次（人生轮计数）；没写期限为 null，只记未了结、不催。 */
  deadlineRound: number | null;
  /** 立账时的人生轮计数。 */
  createdRound: number;
  status: 'open' | 'done' | 'void';
  /** 了结/作废时的人生轮（旧档无此字段）。 */
  closedRound?: number;
}

/** 抵押登记：102 货物交割 P0。押出去的物品仍在行囊里，但被锁住——卖不得、再押不得，
 * 只有赎回（releasedQty）才能解锁。id 与流水操作号同口径（L2:{turn}:{内容哈希}），
 * 同一行重报即命中同一 id 而跳过；redeemIds 记已应用的赎回行内容号，赎回重报同样跳过。
 * 旧档无此字段，按空处理；qty 全赎回的条目留作 tombstone，只作回放幂等，不再是有效抵押。 */
export interface Pledge {
  id: string;
  item: string;
  qty: number;
  party: string;
  /** 担保的借款额；0 = 金额未标明（模型写了「未知」时照样登记锁定，见 settlement.ts）。 */
  amount: number;
  currency: string;
  turn: number;
  releasedQty: number;
  redeemIds: string[];
}

export type TurnKind = 'story' | 'meta' | 'system';

/**
 * 推断标注（2026-12-15）：模型新断言与写工具调用的出处账。
 * 只证明“谁在何处主张过”，不把 Hypothesis 升级为事实；工具参数
 * 落盘前脱敏限额（见 core/awareness/annotations.ts）。旧档无此
 * 字段按空处理，不回填猜测。分享导出整表剥离（参数含打算/灵感/
 * 图鉴内核等未公开内容）。
 */
export interface InferenceAnnotation {
  /** 确定性 id：attempt+来源+目标（+callId），重试/重放同 id 去重。 */
  id: string;
  trust: 'Hypothesis' | 'Supported Inference';
  sourceKind: 'model-block' | 'tool-call';
  /** 目标定位：event:<id> / chronicle:<册> / character:<键> / tool:<name>。 */
  target: string;
  /** 主张摘录（截断后；未列字数见 propositionOmittedChars）。 */
  proposition: string;
  propositionOmittedChars?: number;
  attemptId: string;
  /** 主持消息身份（落定时盖章；旧标注/导入脱钩时同步重映射）。 */
  messageId?: string;
  turnId?: string;
  round?: number;
  /** 模型原文行号（1 起）；工具产生/定位不到时缺省，不猜。 */
  line?: number;
  callId?: string;
  toolName?: string;
  /** 脱敏后的工具参数 JSON（限额截断，未列字数单独记）。 */
  toolArgs?: string;
  toolArgsOmittedChars?: number;
  /** 参数/摘录里脱敏替换次数（>0 说明出现过凭证形文本）。 */
  redactions?: number;
}

/** Reader-owned pointers to a public passage in this exact message version.
 * No executable widget state, extra prose or copies of model input are stored. */
export interface StoryMark {
  part: 'line' | 'object' | 'input';
  ordinal: number;
  kind: 'favorite' | 'clue';
  at: number;
}

export interface GameState {
  /** Plain conversation in the same slot format. Absent in existing interactive stories. */
  chat?: true;
  storyStart?: { line:string; profile:Record<string,string>; direct?:boolean; simple?:true };
  messageOrigin?: {parent:string;index:number;anchorTurnId?:string};
  genre?: GenreId;
  /** 玩法（机制，可选，不选就是在那个世界里按正常路子走；世界和玩法分开选，见 mechanisms.ts） */
  mechanism?: MechanismId;
  phase: 'character' | 'life' | 'ended';
  step: number;
  character: Record<string, unknown>;
  stats: Record<string, number>;
  messages: { role: 'user' | 'assistant'; content: string; keeps?: StoryMark[]; /** 稳定消息身份（内容版本）：编辑/重生成换新，fork 前缀原样复制；旧档缺省，本地回填。 */ id?: string; /** 稳定轮身份：同轮 user+assistant 共用，续写继承；旧档缺省。 */ turnId?: string; /** 稳定轮号（第N轮）：盖章后不重排，删消息留空号；旧档缺省。 */ round?: number; turnKind?: TurnKind; images?: string[]; image?: string; silent?: boolean; planning?: boolean; interactive?: InteractiveReceipt[]; compositions?: CompositionReceipt[]; /** 协议版本：2 = GenUI 内核；缺省 = 旧行协议（旧档永久走 legacy） */ protocol?: number; /** Host-stamped wire boundary revision; absent on older messages. */ wireFraming?: 1 | 2; /** Host-stamped semantics revision; absent on legacy messages. */ wireNormalization?: 1 }[];
  decisions: { type: string; text: string; at: number }[];
  dash: { items: DashItem[]; people: DashPerson[] };
  chronicle: Record<string, string>;
  chronicleTurns: number;
  /** REPORT-256：案底存储封帽未保存字数；无截断缺省，旧档不猜数。 */
  caseFactsOmittedChars?: number;
  ended: boolean;
  updatedAt: string | null;
  /** 最近一次 [状] 结算的五维增减，用于浮动动画（对齐 v59 renderStats deltas） */
  lastDeltas?: Record<string, number>;
  /** 图鉴注册系统：品阶梯子与注册条目（旧档迁移自动补空表） */
  tujian?: TujianRegistry;
  /** 灵感库：AI 自己管的点子库（旧档迁移自动种下两条种子） */
  inspirations?: InspirationLibrary;
  /** 历史摘要：滑出原文窗口的人生轮，每轮一行玩家行动节选（见 core/historySummary.ts；旧档无此字段） */
  historySummaries?: Record<number, HistorySummary>;
  /** 当前存档的自动压缩重点；未设置时缺省。 */
  compactionFocus?: string;
  /** 未了结的钩子与承诺：程序按每轮末 [摘要] 块记的账（见 core/openItems.ts；旧档无此字段，从新轮开始积累） */
  openItems?: OpenItem[];
  /** 下一个可分配的未了结号（单调递增，终态裁剪/清副本后不复用；
   * 缺省=旧档，读档按四源下限回填，分配口自愈兜底）。 */
  openItemsNextId?: number;
  /** 终态容量帽累计淘汰数（>0 才带键；只落档计数，不进清单投影）。 */
  openItemsEvicted?: number;
  /** MIND 四账本热层（认知/承诺/欲望/抽取，见 core/mind/；旧档无此字段
   * 零迁移、行为逐字不变。命名避让：ledger 是钱账，本字段叫 mind） */
  mind?: MindBundleData;
  /** 场景快照：在场/已离场名单（旧档无此字段，按弱线索处理） */
  scene?: SceneSnapshot;
  /** 动态修行状态（AI 协议报告；未报告为 undefined，迁移不造默认） */
  cultivation?: CultivationState;
  /** 结构化账目（append-only + 确定性 id 去重；余额/欠账由 core/ledger.ts 计算，不持久化） */
  ledger?: LedgerData;
  /** 抵押登记（102 货物交割 P0；旧档无此字段，按空处理，见 core/settlement.ts） */
  pledges?: Pledge[];
  /** 剧情事件日志（EVENT-02）：长期记忆基础数据层；数据层见 core/eventLog.ts，旧档迁移自动补空表 */
  eventLog?: EventLogData;
  /** 清账日：上次定期盘点的幕数（每 20 幕触发一次，见 core/gc.ts；旧档无此字段） */
  gcTurn?: number;
  /** 开局底牌：本局已抽中的底牌名（首抽 + 重抽，至多 3 抽，见 core/tools.ts openingDraw；旧档无此字段） */
  openingDraws?: string[];
  /** 开局底牌最近抽中记录（W-C1-W2C-A，第 33 模块接管）：本槽最近至多 5 张底牌名，
   * 抽牌时优先避开；随槽状态保存，不再写独立 localStorage 键。旧全局 recent 不迁移，
   * 新槽从空开始（迁移策略 §1.5：只丢可再生的防重复记忆，不丢事实）。 */
  openingRecent?: string[];
  /** 抽定身份：本局程序随机抽到的身份值（见 core/tools.ts identityDraw；字段名按题材取 identityPools.ts；旧档无此字段） */
  identityDraw?: string;
  /**
   * 本槽世界种子（C2-W2，第 22 模块）：种子跟着槽走，不再是全局一个。
   * 由槽身份确定性派生（core/random/worldSeed.ts deriveSlotSeed），旧档缺失时
   * 回填（见 core/storage.ts ensureSlotSeed），回填值只管回填后的抽取，不冒充
   * 旧档原有种子；新档种子随新槽身份自然不同。缺失时抽取走全局占位种子。
   */
  worldSeed?: string;
  /** 模型自己列的打算（plan_update 整表替换；旧档无此字段即按空处理，不用迁移） */
  modelPlan?: ModelPlanItem[];
  /** 最近一次险境裁决的提交回执，对应已保存的主持消息下标。 */
  timeline?: Timeline;
  lastCrisis?: CrisisReceipt & { turn: number };
  /** 游戏时间扩展位（当前无可靠来源，不写入） */
  gameTime?: GameTimeInfo;
  /** 推断标注出处账（容量帽见 annotations.ts；旧档无此字段按空处理） */
  inferenceAnnotations?: InferenceAnnotation[];
  /** 标注容量帽累计淘汰数（>0 才带键；只作诊断，不进提示词报数）。 */
  inferenceAnnotationsOmitted?: number;
  /** 后台辅助模型性格一致性巡检结果（仅内部纠偏提示用，不进正文） */
  natureAudit?: { nudge?: string; turn?: number };
  /** 仙侠宗族/宗门权力与下放结构（由程序开局幂等初始化，随剧情演进） */
  powerMap?: import('./core/xianxiaEconomy').PowerMapData;
}

export function newGameState(genre: GenreId = 'xianxia', mechanism?: MechanismId): GameState {
  return {
    genre,
    mechanism,
    phase: 'character', step: 0, character: {},
    stats: { health: 60, wealth: 30, mood: 60, wisdom: 30, bond: 30 },
    messages: [], decisions: [],
    dash: { items: [], people: [] },
    chronicle: {}, chronicleTurns: 0,
    ended: false, updatedAt: null,
  };
}

/** A conversation shares the transport and save envelope, never a default genre. */
export function newChatState(): GameState {
  const state = newGameState();
  delete state.genre;
  state.phase = 'life';
  state.chat = true;
  return state;
}

// Shared identity and proposed Module 33 transaction result contracts.
export type IdentityKind = 'person' | 'item' | 'event' | 'message' | 'save' | 'branch' | 'entry' | 'fence';
export type StableId = `w1:${IdentityKind}:${string}`;

/**
 * 存档槽身份信封（第 33 模块迁移策略 §1.2，C1-W1 落成）。
 * 信封挂在 SaveSlot 上，不进 GameState。revision 为 undefined = 未迁移槽，只读，
 * 拒绝一切 execute 写；revision 为数字（含 0）= 已迁移槽，可走 execute。
 */
export interface SaveSlotEnvelope {
  /** 库常量，恒为 'wanshi'。 */
  storeId?: string;
  /** 分支：旧槽迁移时填 'main'；fork 产生 w1:branch:<uuid>。 */
  branchId?: string;
  /** 槽版本：每槽独立，迁移时记 0，每次 execute 提交成功 +1。 */
  revision?: number;
  /** 旧槽 mint 的跨系统引用 w1:save:<uuid>，不替换 slot.id。 */
  canonicalSaveId?: StableId;
  /** 迁移版本串，策略 §1.4 冻结点 'mig-v1'（C16 未建版本登记表，归属待定）。 */
  migrationVersion?: string;
}

/** 迁移/读档时被隔离的坏记录：原样保留、可查，绝不静默丢弃（策略 §1.4 底线、A-9）。 */
export interface QuarantinedRecord {
  /** 记录种类：ledger/openItems/pledges/historySummaries/eventLog 等。 */
  kind: string;
  /** 在槽内的位置，如 [slotId, 'ledger', '3']。 */
  position: readonly string[];
  /** 为什么被隔离。 */
  reason: string;
  /** 原始记录（JSON 可序列化），原样保留。 */
  raw: unknown;
}
export interface IdentityScope { readonly storeId: string; readonly slotId: string | null; readonly branchId: string | null }
export interface ScopeDescriptor extends IdentityScope { readonly kind: IdentityKind; readonly objectId: StableId; readonly revision: number }
export type IdentityErrorCode = 'INVALID_SCHEMA' | 'UNAUTHORIZED' | 'CONFLICT' | 'IDEMPOTENCY_CONFLICT' | 'INVARIANT_VIOLATION' | 'UNRESOLVED_DEPENDENCY' | 'AMBIGUOUS_FACT' | 'UNSUPPORTED_LEGACY' | 'STORAGE_UNAVAILABLE' | 'QUOTA_EXCEEDED' | 'NO_HANDLER';
// Outcome payload is intentionally unspecified by the proposed contract.
export type CommandOutcome = unknown;
export type TransactionResult =
  | { status: 'committed' | 'duplicate'; batchId: string; revision: number; outcomes: CommandOutcome[]; pendingIds: string[]; publicationId?: string }
  | { status: 'rejected'; code: IdentityErrorCode; commandId?: string; details: string };

/** 迁移映射：一条旧记录 → 稳定 ID（mint 或祖父化原样保留）。 */
export interface MigrationMapping {
  /** 记录种类：message/event/entry/person/item/ledger/pledge/openItem/chronicle/ladder 等。 */
  kind: string;
  /** 在槽内的位置，如 [slotId, 'messages', '3']。 */
  position: readonly string[];
  /** 稳定 ID（mint 的 w1:… 或祖父化保留的原 ID）。 */
  id: string;
  /** 确定性回填的完整 SHA-256（mint 的才有；祖父化没有）。 */
  fullHash?: string;
  /** 旧 ID（与新 ID 不同时记）。 */
  sourceAlias?: string;
  /** 祖父化：原 ID 即稳定 ID，不 mint。 */
  grandfathered?: boolean;
}

/** 槽迁移记录（随槽信封持久化在 IDB v2 slots store 里）。 */
export interface SlotMigrationRecord {
  reportId: string;
  migrationVersion: string;
  sourceFingerprint: string;
  mappings: MigrationMapping[];
  quarantined: QuarantinedRecord[];
  decisions: string[];
}

/** IDB v2 slots store 的一条槽记录：信封 + state + 迁移记录。 */
export interface V2SlotRecord extends SaveSlotEnvelope {
  id: string;
  name: string;
  state: GameState | null;
  savedAt: string;
  migration?: SlotMigrationRecord;
  /**
   * 本槽世界种子的顶层镜像（C2-W2）：与 state.worldSeed 同值，权威值在 state 里。
   * 本波只加字段不填——记录由 execute 构造，填镜像要改门，留给开门的波次。
   */
  worldSeed?: string;
}

/** IDB v2 tx store 的一条幂等记录：(storeId, batchId) 唯一。 */
export interface V2TxRecord {
  storeId: string;
  batchId: string;
  batchHash: string;
  /** 语义哈希：同语义重试（baseRevision/at/批号派生 id 不同）判 duplicate 的依据。旧记录可缺。 */
  semanticHash?: string;
  /** 附带快照指纹：同语义+同快照才许 duplicate 返回，不重放快照。 */
  snapshotHash?: string;
  revision: number;
  result: TransactionResult;
  createdAt: string;
}
