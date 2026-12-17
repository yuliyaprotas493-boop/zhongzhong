// MIND-03 场景 confirmed 能力门控隔离预演（REPORT-067 线2，合流前
// 不接生产写入路径、不改 parser/App.vue/prompt；纯函数零模型调用、
// 不改入参）。integrationBatches MIND-03 验收口径：未登记隔离、
// 冲突整行拒、弱模型约束句在协议说明——本层只产判定与供数，
// 协议注入与写入接线待合流。
//
// 口径出处（实验室实测 REPORT-012/013/015/017/018 + 源码）：
// - [场]行 parse≥90% 且 F1≥0.8 且误出行=0 才可接 confirmed；
//   弱模型加「不得自创入场者」约束句后过门，约束句常驻；
//   未测模型默认 weak；weak 永不作见证、永不升 confirmed。
// - 供数红线（presenceFeed.js）：见证名单只能来自 confirmed
//   场景供数，调用方/模型自报 present 一律剥离留痕，自报含
//   名单外者标记 forgedClaim（实验室 gradeWithSnapshot 同口径：
//   forged 时证据降 D 拒收，降级动作归证据层，本层只标记）。
// - 漏出行补救（sceneMissRecovery.js）：空响应不计 streak、
//   weak 信号只记 streak 不改 confirmed 名单、连续≥2 下轮提醒
//   带上轮名单、程序扫描不覆盖 confirmed 名单；settled/无信号
//   清零。信号扫描只扫已登记人名邻近进出动词，提及/回忆语境
//   不产候选。
//
// 与 extractWire 的衔接（接入时照此接线，本批不改 extractWire）：
// - confirmed：gateSceneFeed.witnessPresent 即 extract 的 present
//   入参（extractPresent 同值）；本批合法 [场] 行仍由 extract
//   解析并以其名单为在场门，两路名单应一致，不一致以 [场] 行为
//   准是 extract 现行行为，接入层须对账留痕（待合流）。
// - weak：选 fail-closed 空门——extractPresent=[]（确认无人作
//   见证，见证/听者信念逐条拒绝留痕，事实本身照常登记），
//   不选 present=undefined 的「不设在场门」（那是实验室无名单
//   口径，弱模型下等于见证全放行，与 weak 永不作见证相悖）。
//   但 extract 现行行为是本批 [场] 行覆盖 present 入参，弱模型
//   写了 [场] 行时空门会被其自报名单顶掉——故 weak 时接入层
//   必须先用 stripSceneSettlementLines 剥掉 [场] 行再喂 extract
//   （feed.stripSceneLineBeforeExtract=true 标记此义务），剥下
//   的名单只进 weakCandidates，不落 scene 快照、不发知识。
//   此差异已用测试钉住（不剥行时 extract 确会认弱名单）。
//
// 与实验室的差异（登记，不静默）：
// 1. 样本量下限 SCENE_MIN_SAMPLES=30 为新增显式参数，未校准
//    （实验室只定三门，未定样本下限；防小样本偶然过门）。
// 2. verifiedAt 缺失判 weak（档案有数无登记时间=未验证）；
//    实验室靠人工登记表，未测默认 weak，本层把「未测」显式化
//    为字段缺失/坏数值一律 weak 并给 reasons。
// 3. 约束句给法：constraintRequired 为真必给（confirmed 也常驻，
//    对齐「加约束句才过门」的模型）；weak 一律给（含已验证但
//    未过门者，实验室只明说弱模型常驻，此处取同向 fail-safe）。
// 4. 信号扫描同名同向去重（实验室按动词逐条产候选可重复）；
//    动词表逐字取 sceneMissRecovery，通用进出词零题材词。
// 5. missStreak 持久化为 mind.sceneMissStreak 可选字段（旧档
//    零迁移不补键，migrate 白名单校验坏值只隔离该字段）；
//    实验室为内存计数。streak 上限钳制防坏档灌大数。
// 6. 在场∩离场冲突整单不供数（对齐 sceneSnapshot 整行拒绝），
//    weakCandidates 也不给，防冲突名单被下游误用。
import {
  SCENE_F1_MIN,
  SCENE_MIN_SAMPLES,
  SCENE_PARSE_RATE_MIN,
  SCENE_SPURIOUS_MAX,
  type MindSceneCapabilityProfile,
  type MindSceneGrade,
} from './types';

/** 常驻约束句（中性结构句，零题材词）：协议层注入用，文学框定归绽。 */
export const SCENE_CONSTRAINT_SENTENCE =
  '在场名单只能列出正文里确实在场的人，不得自创入场者；' +
  '没有把握的人不要列入在场名单。';

/** 结算行常驻核心合同文本（REPORT-088 选项 A，总控定案合流）：
 * 约束句+五形格式进核心合同段，挂 mindHost enabled 门内
 * （独立审判条件①）；默认关提示词逐字不变。文本增量
 * 由 tests/mindSettlementContract.test.ts 逐字钉住，改字须改测试。 */
export const MIND_SETTLEMENT_CONTRACT_TEXT =
  '人物认知结算行（结算区，每行一条，只记正文已发生的事，无则不写）：' +
  '[场] 在场：甲、乙；离场：丙；' +
  '[事实] 主体|谓词|内容|见证:甲,乙；' +
  '[言] 说话者→听者:内容；' +
  '[谣] 来源→听者:内容；' +
  '[密] 内容|知情:甲；' +
  '[期] 期限内容|后:N天|知情:甲（人人可知写|公开）；' +
  '[期取消] 期限内容；' +
  '[诺] 内容|类:誓|欠:甲|对:乙|后:N轮或N天（定额加|额:N，计息加|息:N）；[诺结] 内容|据:证据（分期部分付加|付:N，已违约的后来真兑现了照样写[诺结]补兑，违约记录保留）；[诺改] 内容|延:N轮或N天|许:债权人；[诺免] 内容|许:债权人|据:证据（债权人亲口原谅/放弃追讨、整笔免除剩余才写，已违约的也照此消解，违约记录保留；威胁类由发威胁的欠方写许:欠方撤回；债务人自己放弃履行不写此行，摘要#N已放弃/[报]作废只销清单副本、不免承诺账；程序发违约通知时当事人已知违约，正文须有反应/追讨/补兑/原谅的下文，不得当没发生）；[承] 亡者|承:继承人（多继承人写承:丙60%、丁40%，无份额等分）；' +
  '[欲] 持有人|类:求财|向:目标|力:N；[欲足] 类|向:目标（只满足一人加|人:甲，部分满足加|降:N）；' +
  '[物] 物品|主:甲（可分量加|量:N，同名多件加|号:区分，有品级加|品:灵品）；[物转] 物品|给:乙（同名多件加|从:甲或|号:区分，部分转移加|量:N）。' +
  SCENE_CONSTRAINT_SENTENCE;

export interface MindSceneCapabilityAssessment {
  grade: MindSceneGrade;
  /** 未过门/未测的机器可读理由码；confirmed 时为空数组。 */
  reasons: string[];
  /** 档案带 verifiedAt 且为非空字符串才算已验证。 */
  verified: boolean;
  modelId?: string;
  /** 须常驻注入协议说明的约束句；不需要时缺省。 */
  constraintSentence?: string;
}

const isRate = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
const isCount = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** 能力门控判定：三门全过+样本达下限+已验证才 confirmed，
 * 任一缺失/未测/坏数值/不过门一律 weak（fail-closed）。 */
export function assessSceneCapability(
  profile?: MindSceneCapabilityProfile | null,
): MindSceneCapabilityAssessment {
  const p: MindSceneCapabilityProfile =
    profile && typeof profile === 'object' ? profile : {};
  const reasons: string[] = [];
  if (!profile || typeof profile !== 'object') reasons.push('unverified-profile');

  if (p.sceneParseRate === undefined) reasons.push('missing-parse-rate');
  else if (!isRate(p.sceneParseRate)) reasons.push('invalid-parse-rate');
  else if (p.sceneParseRate < SCENE_PARSE_RATE_MIN)
    reasons.push('parse-rate-below-gate');

  if (p.sceneF1 === undefined) reasons.push('missing-f1');
  else if (!isRate(p.sceneF1)) reasons.push('invalid-f1');
  else if (p.sceneF1 < SCENE_F1_MIN) reasons.push('f1-below-gate');

  if (p.spuriousLines === undefined) reasons.push('missing-spurious-lines');
  else if (!isCount(p.spuriousLines)) reasons.push('invalid-spurious-lines');
  else if (p.spuriousLines > SCENE_SPURIOUS_MAX)
    reasons.push('spurious-lines-present');

  if (p.sampleCount === undefined) reasons.push('missing-sample-count');
  else if (!isCount(p.sampleCount)) reasons.push('invalid-sample-count');
  else if (p.sampleCount < SCENE_MIN_SAMPLES)
    reasons.push('sample-count-below-floor');

  const verified =
    typeof p.verifiedAt === 'string' && p.verifiedAt.trim().length > 0;
  if (!verified) reasons.push('missing-verified-at');

  const grade: MindSceneGrade = reasons.length === 0 ? 'confirmed' : 'weak';
  const needConstraint = p.constraintRequired === true || grade === 'weak';
  return {
    grade,
    reasons,
    verified,
    ...(typeof p.modelId === 'string' && p.modelId ? { modelId: p.modelId } : {}),
    ...(needConstraint
      ? { constraintSentence: SCENE_CONSTRAINT_SENTENCE }
      : {}),
  };
}

export interface SceneFeedInput {
  scene?: {
    present?: readonly string[] | null;
    departed?: readonly string[] | null;
  } | null;
  /** assessSceneCapability 的输出；缺失/坏形状按 weak（fail-closed）。 */
  capability?: MindSceneCapabilityAssessment | null;
  /** 调用方/模型自报 present：一律剥离留痕，永不进供数名单。 */
  selfReportedPresent?: readonly string[] | null;
}

export interface SceneFeed {
  grade: MindSceneGrade;
  /** 见证供数名单：仅 confirmed 非空（weak 恒空，fail-closed）。 */
  witnessPresent: string[];
  /** weak 候选名单（只喂提示/机会低档，永不作见证）；冲突时为空。 */
  weakCandidates: string[];
  /** 喂 extractWire 的 present 入参：confirmed=见证名单，weak=[] 空门。 */
  extractPresent: string[];
  departed: string[];
  /** weak/冲突时接入层须先剥[场]行再喂 extract（见头注）。 */
  stripSceneLineBeforeExtract: boolean;
  selfReportIgnored: boolean;
  forgedClaim: boolean;
  forgedNames: string[];
  reasons: string[];
}

const cleanNames = (
  v: readonly string[] | null | undefined,
  reasons: string[],
  tag: string,
): string[] => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) {
    reasons.push(tag + '-malformed');
    return [];
  }
  const out: string[] = [];
  for (const n of v) {
    if (typeof n !== 'string' || !n.trim()) {
      reasons.push(tag + '-bad-name');
      continue;
    }
    const name = n.trim();
    if (!out.includes(name)) out.push(name);
  }
  return out;
};

/** 场景供数门控：confirmed 给见证名单，weak 降级候选且见证为空；
 * 自报 present 剥离留痕，伪造标记 forgedClaim（presenceFeed 口径）。 */
export function gateSceneFeed(input: SceneFeedInput): SceneFeed {
  const reasons: string[] = [];
  const cap = input?.capability;
  // 判定结果须形状完整（grade+空 reasons+已验证）才认 confirmed，
  // 手拼 {grade:'confirmed'} 不算过门。
  const confirmed =
    !!cap &&
    cap.grade === 'confirmed' &&
    cap.verified === true &&
    Array.isArray(cap.reasons) &&
    cap.reasons.length === 0;
  if (!confirmed) reasons.push('capability-weak');

  const present = cleanNames(input?.scene?.present, reasons, 'present');
  const departed = cleanNames(input?.scene?.departed, reasons, 'departed');
  const conflict = present.some((n) => departed.includes(n));
  if (conflict) reasons.push('present-departed-conflict');
  const usable = conflict
    ? []
    : present.filter((n) => !departed.includes(n));

  const witnessPresent = confirmed ? usable : [];
  const weakCandidates = confirmed ? [] : usable;

  const selfRaw = input?.selfReportedPresent;
  const selfReportIgnored = selfRaw !== undefined && selfRaw !== null;
  const selfNames = selfReportIgnored
    ? cleanNames(selfRaw, reasons, 'self-report')
    : [];
  if (selfReportIgnored) reasons.push('self-report-stripped');
  const forgedNames = selfNames.filter((n) => !witnessPresent.includes(n));
  const forgedClaim = forgedNames.length > 0;
  if (forgedClaim) reasons.push('forged-presence-claim');

  return {
    grade: confirmed ? 'confirmed' : 'weak',
    witnessPresent,
    weakCandidates,
    extractPresent: [...witnessPresent],
    departed,
    stripSceneLineBeforeExtract: !confirmed || conflict,
    selfReportIgnored,
    forgedClaim,
    forgedNames,
    reasons,
  };
}

/** 剥掉结算文本中的 [场] 行（weak 接入 extract 前的 fail-closed 义务）。 */
export function stripSceneSettlementLines(text: string): string {
  return String(text ?? '')
    .split('\n')
    .filter((l) => !/^\s*\[场\]/.test(l))
    .join('\n');
}

// ---- 漏出行信号扫描（sceneMissRecovery 动词表逐字，通用进出词）----
const ENTER = ['推门进来', '走进来', '走了进来', '进来坐下', '推门而入', '走进', '步入', '来到', '现身'];
const LEAVE = ['起身告辞', '告辞离开', '转身离去', '起身离开', '离开了', '走出', '离去', '告辞'];
const MENTION = /提起|回忆|想起|信中|听说|梦里/;

export interface PresenceSignal {
  name: string;
  dir: 'enter' | 'leave';
  evidence: string;
  grade: 'weak';
}

/** 只扫已登记人名邻近的进出动词，产 weak 候选（永不升 confirmed）；
 * 提及/回忆语境邻近出现不产候选；同名同向去重。 */
export function scanPresenceSignals(
  text: string,
  registered: readonly string[],
): PresenceSignal[] {
  const out: PresenceSignal[] = [];
  const body = String(text ?? '');
  for (const name of registered ?? []) {
    if (typeof name !== 'string' || !name) continue;
    for (const [dir, verbs] of [['enter', ENTER], ['leave', LEAVE]] as const) {
      let found: PresenceSignal | null = null;
      for (const v of verbs) {
        let i = body.indexOf(name);
        while (i >= 0 && !found) {
          const win = body.slice(
            Math.max(0, i - 12),
            i + name.length + 16,
          );
          if (win.includes(v) && !MENTION.test(win))
            found = { name, dir, evidence: win.trim(), grade: 'weak' };
          i = body.indexOf(name, i + 1);
        }
        if (found) break;
      }
      if (found) out.push(found);
    }
  }
  return out;
}

export type SceneMissKind =
  | 'empty-response'
  | 'settled'
  | 'no-change'
  | 'suspected-miss';

export interface SceneMissInput {
  text: string;
  hasSceneLine: boolean;
  registered: readonly string[];
  missStreak?: number;
  /** 上轮 confirmed 在场名单（提醒带名单用；不给则明说无记录）。 */
  prevPresent?: readonly string[];
}

export interface SceneMissResult {
  kind: SceneMissKind;
  missStreak: number;
  action: 'retry-or-error,not-counted' | 'none' | 'record-only' | 'inject-reminder-next-turn';
  signals: PresenceSignal[];
  /** 程序扫描永不覆盖 confirmed 名单（恒真，钉住口径）。 */
  confirmedUnchanged: true;
  /** streak≥2 时下轮提示词提醒文本（中性结构句，文学框定归绽）。 */
  reminder?: string;
}

const STREAK_CAP = 1_000_000;
const cleanStreak = (v: unknown): number =>
  typeof v === 'number' && Number.isInteger(v) && v > 0
    ? Math.min(v, STREAK_CAP)
    : 0;

/** 漏出行状态机纯函数（sceneMissRecovery 口径）：空响应不计、
 * settled 清零、无信号清零、weak 信号只记 streak，连续≥2 出提醒。 */
export function assessSceneMiss(input: SceneMissInput): SceneMissResult {
  const streak = cleanStreak(input?.missStreak);
  const base = { signals: [] as PresenceSignal[], confirmedUnchanged: true as const };
  if (!String(input?.text ?? '').trim())
    return {
      ...base, kind: 'empty-response', missStreak: streak,
      action: 'retry-or-error,not-counted',
    };
  if (input.hasSceneLine)
    return { ...base, kind: 'settled', missStreak: 0, action: 'none' };
  const signals = scanPresenceSignals(input.text, input.registered ?? []);
  if (!signals.length)
    return { ...base, kind: 'no-change', missStreak: 0, action: 'none', signals };
  const next = Math.min(streak + 1, STREAK_CAP);
  if (next < 2)
    return {
      kind: 'suspected-miss', missStreak: next, action: 'record-only',
      signals, confirmedUnchanged: true,
    };
  const prev = (input.prevPresent ?? []).filter(
    (n) => typeof n === 'string' && n.trim(),
  );
  const reminder =
    (prev.length
      ? `上一轮在场名单为：${prev.join('、')}。`
      : '上一轮在场名单无记录。') +
    '本轮请在结算区输出一行[场] 在场：…；离场：…，' +
    SCENE_CONSTRAINT_SENTENCE;
  return {
    kind: 'suspected-miss', missStreak: next,
    action: 'inject-reminder-next-turn',
    signals, confirmedUnchanged: true, reminder,
  };
}
