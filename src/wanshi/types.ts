// 块协议类型（与 v59 输出协议一一对应）
import type { TujianRegistry } from './core/tujian';
import type { InspirationLibrary } from './core/inspiration';
import type { GenreId } from './text/genres';
import type { MechanismId } from './text/mechanisms';
import type { Timeline } from './core/timeline';
import type { CrisisReceipt } from './core/crisis';
import type { ModelPlanItem } from './core/kernel/plan';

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
export interface DTableBlock extends BlockBase { type: 'dtable'; head: string[]; rows: string[][] }
/** 图鉴详情卡：主持点名亮出已注册条目（[卡片] 条目名），渲染按注册表实时解析 */
export interface CardBlock extends BlockBase { type: 'card'; name: string }
/** 图集轮播：主持亮出已注册条目的生图（[图集] 条目名，顿号/逗号分隔），渲染按注册表实时解析 */
export interface GalleryBlock extends BlockBase { type: 'gallery'; names: string[] }
/** 每轮四行小计划（[计] 经营/篇幅/人物/主角所知）：解析保留、不显示、不写任何状态 */
export interface PlanBlock extends BlockBase { type: 'plan'; lines: string[] }

export type GameBlock =
  | ChapterBlock | ProseBlock | ThinkBlock | StateNoteBlock | RegistrationBlock
  | LedgerBlock | ErrorBlock | ChoiceListBlock | EndingBlock | ProposalBlock
  | FormBlock | DTableBlock | CardBlock | GalleryBlock | PlanBlock;

export interface DashPerson { name: string; role: string; val: number; note: string }
/** 行囊物品：A02 扩展 grade/source 可选字段，旧数据缺省合法（设计见 docs/A01-修行系统数据模型设计.md） */
export interface DashItem { name: string; qty: number; desc: string; grade?: string; source?: string }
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
  天赋?: string[];
  容貌?: string;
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
  /** 发生幕序（messages.length 口径，与 LedgerEntry.turn 同源） */
  turn: number;
  /** 真实时间戳，仅用于排序 */
  at: number;
  kind: EventKind;
  /** 一句话简述（建议 ≤60 字），与 turn/kind 共同构成幂等键 */
  summary: string;
  /** 相关实体名：图鉴条目名或 [关系] 人名（弱关联键，按名称对齐，不建外键） */
  entities?: string[];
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
export interface EventLogData { events: GameEvent[] }

/** 游戏时间：扩展位。当前无可靠计时来源，禁止本地推算；待未来 AI 协议报告后启用 */
export interface GameTimeInfo { day?: number; anchor?: string }

/** 一轮人生戏的历史摘要（v1.3.19，见 core/historySummary.ts；v1.3.20 起只记选择原话，不记轮次）：纯本地从已保存输入提取，
 * 不调模型；以主持消息下标为键，同一输入总产生同一条；旧档无此字段，按空处理。 */
export interface HistorySummary {
  v: 1 | 2;
  assistantIndex: number;
  line: string;
  fingerprint: string;
  // v2（摘要四项）：决定仍是 line；承诺/钩子/变化取模型每轮末写的 [摘要] 块，缺失即无。
  promise?: string;
  hook?: string;
  change?: string;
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
  status: 'open' | 'done';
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

export interface GameState {
  genre?: GenreId;
  /** 玩法（机制，可选，不选就是在那个世界里按正常路子走；世界和玩法分开选，见 mechanisms.ts） */
  mechanism?: MechanismId;
  phase: 'character' | 'life' | 'ended';
  step: number;
  character: Record<string, unknown>;
  stats: Record<string, number>;
  messages: { role: 'user' | 'assistant'; content: string; images?: string[]; image?: string; silent?: boolean; planning?: boolean }[];
  decisions: { type: string; text: string; at: number }[];
  dash: { items: DashItem[]; people: DashPerson[] };
  chronicle: Record<string, string>;
  chronicleTurns: number;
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
  /** 抽定身份：本局程序随机抽到的身份值（见 core/tools.ts identityDraw；字段名按题材取 identityPools.ts；旧档无此字段） */
  identityDraw?: string;
  /** 模型自己列的打算（plan_update 整表替换；旧档无此字段即按空处理，不用迁移） */
  modelPlan?: ModelPlanItem[];
  /** 最近一次险境裁决的提交回执，对应已保存的主持消息下标。 */
  timeline?: Timeline;
  lastCrisis?: CrisisReceipt & { turn: number };
  /** 游戏时间扩展位（当前无可靠来源，不写入） */
  gameTime?: GameTimeInfo;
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
