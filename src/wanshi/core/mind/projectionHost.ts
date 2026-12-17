// MIND 承诺/欲望投影宿主供给接线（REPORT-089，合流副本预演，
// 默认关）：079/080 把承诺/欲望投影门改 fail-closed 后登记了两条
// 宿主供给义务——承诺投影须给在场名单（省略即空）、欲望投影须给
// knownKinds 世界 kind 注册表（未供给即空）。本模块把三块投影
// （信念 mindBeliefs / 承诺 mindPromises / 欲望 mindDesires）串成
// 一个宿主入口，供给口径定死：
//
// - 在场名单只认 gateSceneFeed 的 confirmed 供数
//   （witnessPresent）：调用方/模型自报 present 不进本入口，
//   scene 快照与显式 scene 入参都过同一门控；在场∩离场冲突
//   整单不供数。
// - grade 非 confirmed 三块全空。承诺投影本身无等级门
//   （promiseWire 只认在场名单），本层补等级门：weak 名单
//   不可信，拿它过滤承诺等于用假名单决定泄漏面，一律不投。
// - knownKinds 只透传宿主供给，不在此编造世界 kind 数据；
//   未供给时欲望块空 + reason=kind-registry-required，其余
//   两块照常（080 口径）。kind 注册表数据归世界定义，合流
//   时由宿主从世界表供给。
// - 三块独立 key + 独立 max（信念 1200 / 承诺 600 / 欲望 400，
//   沿各 Wire 默认帽，均未校准），空块不插入、零占位；块形
//   对齐 prompt tiers {key,heading,lines,max}，heading 为空
//   （信念文本自带标题行，承诺/欲望行自带 id/持有者）。
// - 默认关：显式 enabled===true 才开（复用 hostWire 开关判定），
//   关时不读账本、blocks=[]、零新增键。
//
// REPORT-157：时间块（mindWorldTime）并入本入口为第四块，
// 同门控名单同 grade；prompt.ts 已走本入口，无 worldTime
// 时零占位、生产块集不变；worldTime 已正式落档（164）。
//
// 本批不接 prompt.ts/App.vue：合流锚点为 prompt tiers 在
// mindBeliefs 块（077 已接）之后依次插 mindPromises/
// mindDesires，accountPromptRequest 各登记独立分组，
// priorityCount 是否含三块与 077 的 mindBeliefs 一并裁决；
// App 供给 knownKinds（世界 kind 注册表）与 deadAgents 的
// 来源待合流定。文学框定（块标题措辞/是否注入）归绽。
import {
  MIND_PROJECTION_BLOCK_KEY,
  resolveMindHostWireEnabled,
  type MindHostProjectionBlock,
  type MindHostWireOptions,
} from './hostWire';
import {
  MIND_PROJECTION_DEFAULT_BUDGET_CHARS,
  projectMindBeliefs,
  type MindProjectionResult,
} from './projectionWire';
import { projectPromises } from './promiseWire';
import { beliefIdOf, factIdOf } from './extractWire';
import { desireIntentEchoText, projectDesires } from './desireWire';
import {
  buildTimeHostProjectionBlock,
  pickLinesWithOmittedNote,
  MIND_TIME_BLOCK_KEY,
  MIND_TIME_PROJECTION_DEFAULT_BUDGET_CHARS,
  type MindBundleWithTime,
} from './timeHost';
import { judgeMindDeadlinesAgainstClock } from './timeClockBridge';
import type { WorldClockState } from '../history/clock';
import {
  assessSceneCapability,
  gateSceneFeed,
} from './sceneGateWire';
import { reconcileAssetsWithBackpack } from './assetReconcile';
import { shownOpenItems } from '../openItems';
import {
  mindBlockTierFields, omittedNote, omittedReserve,
} from './omittedNote';
import type {
  MindSceneCapabilityProfile,
  MindSceneGrade,
  SceneSnapshot,
} from './types';

export const MIND_PROMISE_BLOCK_KEY = 'mindPromises';
export const MIND_DESIRE_BLOCK_KEY = 'mindDesires';
export const MIND_ASSET_BLOCK_KEY = 'mindAssets';
/** 未结算回响块（REPORT-227）：只报条数不报内容。 */
export const MIND_SETTLEMENT_OVERFLOW_BLOCK_KEY =
  'mindSettlementOverflow';
export const MIND_SETTLEMENT_OVERFLOW_BUDGET_CHARS = 200;
/** 供给未列回响块（REPORT-233）：只报数不报名。 */
export const MIND_SUPPLY_OMITTED_BLOCK_KEY = 'mindSupplyOmitted';
export const MIND_SUPPLY_OMITTED_BUDGET_CHARS = 200;
/** 违约通知块：outbox 详细送达（当事人到场/主角本人）。 */
export const MIND_PROMISE_BREACH_NOTICE_BLOCK_KEY =
  'mindPromiseBreachNotice';
export const MIND_PROMISE_BREACH_NOTICE_BUDGET_CHARS = 1200;
/** 资产投影默认帽（REPORT-178，未校准）。 */
export const MIND_ASSET_PROJECTION_DEFAULT_BUDGET_CHARS = 400;
/** 承诺投影默认帽（沿 promiseWire 默认 600，未校准）。 */
export const MIND_PROMISE_PROJECTION_DEFAULT_BUDGET_CHARS = 600;
/** 欲望投影默认帽（沿 desireWire 默认 400，未校准）。 */
export const MIND_DESIRE_PROJECTION_DEFAULT_BUDGET_CHARS = 400;

// REPORT-157：mind.worldTime 时间块（164 已正式落档）；
// 无此字段时时间块零占位，块集与此前一致。
type S = {
  mind?: MindBundleWithTime; scene?: SceneSnapshot;
  openItems?: readonly { kind?: string; status?: string; text?: string }[];
};

export interface MindHostProjectionBlocksInput {
  turn: number;
  capabilityProfile?: MindSceneCapabilityProfile | null;
  /** 本轮在场名单来源；缺省用 state.scene 快照。过门控供数。 */
  scene?: {
    present?: readonly string[] | null;
    departed?: readonly string[] | null;
  } | null;
  /** 世界 kind 注册表（宿主供给）；未供给欲望块 fail-closed。 */
  knownKinds?: readonly string[];
  deadAgents?: readonly string[];
  beliefBudgetChars?: number;
  beliefMaxLines?: number;
  beliefMinConf?: number;
  promiseBudgetChars?: number;
  desireBudgetChars?: number;
  desireMaxLines?: number;
  /** 时间块预算/视界/条数（REPORT-157，未校准）；坏预算
   * 只缺时间块（097 口径），不污染其余块 max。 */
  timeBudgetChars?: number;
  timeHorizonTicks?: number;
  timeMaxItems?: number;
  /** 权威世界时钟供给（REPORT-160）：供给即时间块只认
   * 159 对账桥判定，自有 tick 不再称到期/逾期；坏时钟/
   * 坏换算只缺时间块，绝不回退自有 tick（第二块表）。
   * 未供给旧口径不变。ticksPerMindTick 无声明=unknown。 */
  worldClock?: WorldClockState | null;
  ticksPerMindTick?: number;
  /** 资产块预算（REPORT-178，未校准）；坏预算只缺资产块。 */
  assetBudgetChars?: number;
  /** REPORT-233：供给名单/kind 超帽未列数（宿主供给，
   * 只报数不报名）；坏计数按 0，零未列零块。 */
  knownAgentsOmitted?: number;
  deadAgentsOmitted?: number;
  knownKindsOmitted?: number;
  /** 主角名：本人是违约当事人的通知不受场景弱门误伤。 */
  protagonist?: string;
}

export interface MindHostProjectionBlocksResult {
  enabled: boolean;
  grade?: MindSceneGrade;
  /** 非空块按信念→承诺→欲望→时间序；空投影不插入，零占位。 */
  blocks: MindHostProjectionBlock[];
  beliefs?: MindProjectionResult;
  promises?: ReturnType<typeof projectPromises>;
  desires?: ReturnType<typeof projectDesires>;
  time?: ReturnType<typeof buildTimeHostProjectionBlock>;
}

/** 三块投影宿主入口：门控供数→信念/承诺/欲望同名单同等级投影。
 * 关时 blocks=[] 且不读账本；weak/冲突时三块全空。 */
export function buildMindHostProjectionBlocks<T extends S>(
  state: T,
  input: MindHostProjectionBlocksInput,
  opts?: MindHostWireOptions | null,
): MindHostProjectionBlocksResult {
  if (!resolveMindHostWireEnabled(opts))
    return { enabled: false, blocks: [] };
  // REPORT-097 探针修复：坏 turn（NaN/负/小数/Infinity）整单
  // fail-closed，不把「NaN轮」写进投影；坏预算对应块不出
  // （传 0），block.max 永不坏值（承诺 Wire 此前不验预算，
  // NaN/Infinity 会出块且 max 坏值污染 tiers 预算账）。
  if (!Number.isInteger(input.turn) || input.turn < 0)
    return { enabled: true, blocks: [] };
  const budget = (v: number | undefined, dflt: number): number =>
    v === undefined ? dflt
      : Number.isInteger(v) && v > 0 ? v : 0;
  const beliefBudget = budget(input.beliefBudgetChars,
    MIND_PROJECTION_DEFAULT_BUDGET_CHARS);
  const promiseBudget = budget(input.promiseBudgetChars,
    MIND_PROMISE_PROJECTION_DEFAULT_BUDGET_CHARS);
  const desireBudget = budget(input.desireBudgetChars,
    MIND_DESIRE_PROJECTION_DEFAULT_BUDGET_CHARS);
  const timeBudget = budget(input.timeBudgetChars,
    MIND_TIME_PROJECTION_DEFAULT_BUDGET_CHARS);
  const assetBudget = budget(input.assetBudgetChars,
    MIND_ASSET_PROJECTION_DEFAULT_BUDGET_CHARS);
  const feed = gateSceneFeed({
    scene: input.scene ?? state.scene,
    capability: assessSceneCapability(input.capabilityProfile),
  });
  // REPORT-227：未结算回响只报条数（模型自己上轮写
  // 的行数，不含内容/秘密），不受认知等级门限制；
  // weak 时认知三块仍全空，只送这一行提醒。回响窗
  // 口为超帽后 1–3 轮，同轮与过期不报。
  const overflow = state.mind?.settlementOverflow;
  const echoBlock: MindHostProjectionBlock | null =
    overflow && Number.isInteger(overflow.turn)
      && Number.isInteger(overflow.lines) && overflow.lines > 0
      && input.turn > overflow.turn
      && (input.turn - overflow.turn <= 3
        || overflow.pendingEcho === true)
      ? {
          key: MIND_SETTLEMENT_OVERFLOW_BLOCK_KEY, heading: '',
          // REPORT-277：满帽拒入同走此回响，措辞不再只说
          // 单轮上限；满帽时光重发仍进不了，须先了结旧账。
          // REPORT-278：证据满子集单独明说——该诺仍未
          // 了结、重发同一证据也进不了，不说腾位重发。
          lines: [(() => {
            const ev = Number.isInteger(overflow.evidenceLines)
              && (overflow.evidenceLines as number) > 0
              ? Math.min(overflow.evidenceLines as number,
                overflow.lines) : 0;
            // REPORT-280/281：拒登子集单独明说——原行格式/范围
            // 不对，腾位重发也进不了，须改对再发。
            const inv = Number.isInteger(overflow.invalidLines)
              && (overflow.invalidLines as number) > 0
              ? Math.min(overflow.invalidLines as number,
                overflow.lines - ev) : 0;
            // REPORT-283：隔离子集单独明说——已隔离未登记，
            // 不是腾位/改格式能进的，勿当已登记。
            const held = Number.isInteger(overflow.heldLines)
              && (overflow.heldLines as number) > 0
              ? Math.min(overflow.heldLines as number,
                overflow.lines - ev - inv) : 0;
            // REPORT-288：subTick 子集单独明说——时长小于
            // 半天刻度取整为零，须按半天或整天重发。
            const sub = Number.isInteger(overflow.subTickLines)
              && (overflow.subTickLines as number) > 0
              ? Math.min(overflow.subTickLines as number,
                overflow.lines - ev - inv - held) : 0;
            return `未结算提醒：第${overflow.turn}轮有`
              + `${overflow.lines}条结算行未入账`
              + (ev ? `，其中${ev}条是承诺证据已满、`
                + '兑现未入账，该诺仍未了结，'
                + '重发同一证据也进不了，勿当已结清' : '')
              + (inv ? `${ev ? '；' : '，'}其中${inv}条是`
                + '格式或范围不对被拒登，重发原行也进不了，'
                + '请改对格式后重发，勿当已登记' : '')
              + (held ? `${ev || inv ? '；' : '，'}其中${held}条`
                + '已隔离未登记，勿当已登记' : '')
              + (sub ? `${ev || inv || held ? '；' : '，'}其中${sub}条`
                + '时长小于半天刻度未入账，请按半天或整天'
                + '重发，勿当已推进或已登记' : '')
              + (overflow.lines > ev + inv + held + sub
                ? '；仍需登记的请先了结旧账腾位后本轮重发，'
                  + '勿当已登记。' : '。');
          })()],
          max: MIND_SETTLEMENT_OVERFLOW_BUDGET_CHARS,
        }
      : null;
  // REPORT-233：232 未列数只到诊断面，模型不知名单被截，
  // 易把被截旧人物当未登记、把未列 kind 当不存在。回响
  // 只报数不报名（不泄漏名单内容），不受认知等级门限制，
  // weak 时与未结算回响同送；结算门不因回响放宽。
  const omittedCount = (v: number | undefined): number =>
    Number.isInteger(v) && (v as number) > 0 ? v as number : 0;
  const supplyParts = [
    omittedCount(input.knownAgentsOmitted)
      ? `登记人物名单另有${input.knownAgentsOmitted}人未列` : '',
    omittedCount(input.deadAgentsOmitted)
      ? `已确认亡者名单另有${input.deadAgentsOmitted}人未列` : '',
    omittedCount(input.knownKindsOmitted)
      ? `欲望类别注册表另有${input.knownKindsOmitted}类未列` : '',
  ].filter(Boolean);
  const supplyBlock: MindHostProjectionBlock | null =
    supplyParts.length ? {
      key: MIND_SUPPLY_OMITTED_BLOCK_KEY, heading: '',
      lines: [`供给提醒：${supplyParts.join('；')}，`
        + '未列不等于不存在，勿据此断言未登记。'],
      max: MIND_SUPPLY_OMITTED_BUDGET_CHARS,
    } : null;
  // 违约通知 outbox：详细内容只给当事人到场（confirmed）
  // 或主角本人是当事人的轮次；不在场/weak 非主角不泄漏
  // 内容也不报数（计数即泄漏面），通知保留等到场，无过期。
  // 当前账目当事人（继承拆分后）与通知快照当事人都认。
  const breachNotices = (state.mind?.promiseNotices ?? [])
    .filter((n) => n && Number.isInteger(n.turn)
      && n.turn < input.turn && typeof n.id === 'string' && n.id
      && typeof n.text === 'string' && n.text);
  const presentSet = new Set(feed.grade === 'confirmed'
    ? feed.witnessPresent : []);
  const eligibleNotices = breachNotices.filter((n) => {
    const current = (state.mind?.promises ?? []).filter(
      (p) => p.id === n.id || p.id.startsWith(n.id + '~h'));
    const parties = new Set<string>();
    for (const who of [n.debtor, n.creditor]) if (who) parties.add(who);
    for (const p of current) {
      if (p.debtor) parties.add(p.debtor);
      if (p.creditor) parties.add(p.creditor);
    }
    if (input.protagonist && parties.has(input.protagonist))
      return true;
    return feed.grade === 'confirmed'
      && [...parties].some((who) => presentSet.has(who));
  }).sort((a, b) => a.turn - b.turn || a.id.localeCompare(b.id));
  const breachShown = (() => {
    if (!eligibleNotices.length) return { block: null, shown: [] as typeof eligibleNotices };
    const kindLabel = { hook: '伏笔', debt: '债', oath: '誓',
      threat: '威胁', prophecy: '预言' } as const;
    const allLines = eligibleNotices.map((n) => {
      const why = n.cause === 'death' ? '欠誓者身故' : '逾期未兑';
      const overdue = [
        n.overdueTurns != null && n.overdueTurns > 0
          ? `逾期${n.overdueTurns}轮` : '',
        n.overdueTicks != null && n.overdueTicks > 0
          ? `逾期${Math.ceil(n.overdueTicks / 2)}天` : '',
      ].filter(Boolean).join('、');
      const current = (state.mind?.promises ?? [])
        .find((p) => p.id === n.id);
      const statusNote = !current ? '账目已不在册'
        : current.status === 'paid' ? '后来已迟到补兑'
        : current.status === 'dissolved' ? '后来已原谅消解'
        : '仍未了结';
      return `[${n.id}·违约通知] 第${n.turn}轮已违约：`
        + `${n.debtor ?? '某人'}欠${n.creditor ?? '某人'}`
        + `「${n.text}」（${kindLabel[n.kind] ?? n.kind}，${why}`
        + `${overdue ? '，' + overdue : ''}，${statusNote}）。`
        + '当事人已知此事，正文须让其反应、追讨、补兑或原谅'
        + '有下文，勿当没发生；此事只有当事人知情，在场'
        + '其他人未必知道，勿让不知情者直接得知。';
    });
    const head = '违约通知（程序结算确认，非模型自报）：';
    const budget = MIND_PROMISE_BREACH_NOTICE_BUDGET_CHARS;
    const reserve = allLines.length > 1
      ? omittedReserve(allLines.length) : 0;
    const lines = [head];
    let used = head.length + 1;
    for (const line of allLines) {
      if (lines.length > 1
        && used + line.length + 1 + reserve > budget) break;
      lines.push(line);
      used += line.length + 1;
    }
    const omitted = allLines.length - (lines.length - 1);
    if (omitted > 0) lines.push(omittedNote(omitted));
    return {
      block: {
        key: MIND_PROMISE_BREACH_NOTICE_BLOCK_KEY, heading: '',
        lines, max: budget,
        ...mindBlockTierFields(lines, { nonCountableFirst: 1 }),
      } as MindHostProjectionBlock,
      shown: eligibleNotices.slice(0, lines.length - 1
        - (omitted > 0 ? 1 : 0)),
    };
  })();
  const breachBlock = breachShown.block;
  const shownNotices = breachShown.shown;
  const noticeBlocks = [breachBlock, echoBlock, supplyBlock]
    .filter((b): b is MindHostProjectionBlock => b !== null);
  if (feed.grade !== 'confirmed')
    return { enabled: true, grade: feed.grade,
      blocks: noticeBlocks };
  const present = feed.witnessPresent;
  // 只排除通知块真展示条目对应的债权人/继承人程序信念。
  // 被通知帽截掉的条目不排除，免得信念陪绑后整笔藏账。
  const excludeBeliefs = shownNotices.flatMap((n) => {
    const holders = new Set<string>();
    if (n.creditor) holders.add(n.creditor);
    for (const p of state.mind?.promises ?? [])
      if ((p.id === n.id || p.id.startsWith(n.id + '~h')) && p.creditor)
        holders.add(p.creditor);
    const text = `${n.debtor ?? '某人'}违了「${n.text}」`;
    const fid = 'breach_' + n.id.replace('#', '_');
    return [...holders].flatMap((holder) => [
      { id: beliefIdOf(fid, holder), holder, text },
      // 旧档 legacy 信念只在 turn 也对齐时排除，防同文异账误杀。
      { id: beliefIdOf(factIdOf(text), holder), holder, text,
        turn: n.turn },
    ]);
  });
  const beliefInput = {
    mind: state.mind,
    grade: feed.grade,
    present,
    budgetChars: beliefBudget,
    maxLines: input.beliefMaxLines,
    minConf: input.beliefMinConf,
  };
  const beliefs = projectMindBeliefs({
    ...beliefInput, excludeBeliefs,
  });
  const beliefsFull = excludeBeliefs.length
    ? projectMindBeliefs(beliefInput) : null;
  const promiseOpts = {
    turn: input.turn,
    budgetChars: promiseBudget,
    presentAgents: present,
    nowTick: state.mind?.worldTime?.tick ?? 0,
    // REPORT-185/188：仍在 openItems 展示的钩子逐条不重复投
    // （双注入）；已清副本的钩子走承诺块公开可见不藏账。
    // 185 全有全无致一条脏钩子残留时全部钩子被排除。
    // REPORT-194：只排除清单真展示的那几条（同排序同上限
    // 单源 shownOpenItems，round=turn-1 与 prompt 口径同源）；
    // 超展示上限/被承诺挤出的钩子不排除，照投不藏账。
    // 退役停双注入时清单可多展示钩子，此处按未退役展示集
    // 排除是其子集，差集至多双注入、绝不藏账（183 原则）。
    excludeHookTexts: shownOpenItems(state.openItems, input.turn - 1)
      .filter(i => i.kind === 'hook')
      .map(i => i.text),
    // 违约通知真展示者抑制 breached 行防同轮讲两遍；继承
    // 拆分行同属一笔通知，一并抑制。被通知帽截掉者照投。
    excludePromiseIds: shownNotices.flatMap((n) => [
      n.id,
      ...(state.mind?.promises ?? [])
        .filter((p) => p.id.startsWith(n.id + '~h'))
        .map((p) => p.id),
    ]),
  };
  const promises = projectPromises(state, promiseOpts);
  const promisesFull = shownNotices.length
    ? projectPromises(state, { ...promiseOpts, excludePromiseIds: [] })
    : null;
  const desires = projectDesires(state, {
    grade: feed.grade,
    present,
    knownKinds: input.knownKinds,
    budgetChars: desireBudget,
    maxLines: input.desireMaxLines,
    deadAgents: input.deadAgents,
    // REPORT-197：轮转选取靠后在场者多轮浮现
    turn: input.turn,
  });
  // REPORT-192：五块 lines 逐行拆（join 还原逐字不变），
  // 总预算装配按行取舍时先行行进，不整段一行被整块拒。
  const blocks: MindHostProjectionBlock[] = [...noticeBlocks];
  // REPORT-205：五块接 tier 尾行预留+拒行重算，总预算
  // 裁行时尾行必进、未列数按真展示补齐，装得下逐字不变。
  // 总预算若拒掉通知行，fallback 恢复未排除全量，宁双注入
  // 不藏账；通知完整注入时去重版逐字生效。排除后为空也要
  // 留空块承载 fallback。
  const beliefLines = beliefs.text ? beliefs.text.split('\n') : [];
  const beliefFullLines = beliefsFull?.text
    ? beliefsFull.text.split('\n') : [];
  if (beliefLines.length || beliefFullLines.length) blocks.push({
    key: MIND_PROJECTION_BLOCK_KEY, heading: '',
    lines: beliefLines,
    max: beliefBudget,
    ...mindBlockTierFields(beliefLines, { nonCountableFirst: 1 }),
    ...(beliefFullLines.length ? { fallback: {
      ifKeyNotInjected: MIND_PROMISE_BREACH_NOTICE_BLOCK_KEY,
      lines: beliefFullLines,
      ...mindBlockTierFields(beliefFullLines,
        { nonCountableFirst: 1 }),
    } } : {}),
  });
  const promiseLines = promises.text ? promises.text.split('\n') : [];
  const promiseFullLines = promisesFull?.text
    ? promisesFull.text.split('\n') : [];
  if (promiseLines.length || promiseFullLines.length) blocks.push({
    key: MIND_PROMISE_BLOCK_KEY, heading: '',
    lines: promiseLines,
    max: promiseBudget,
    ...mindBlockTierFields(promiseLines),
    ...(promiseFullLines.length ? { fallback: {
      ifKeyNotInjected: MIND_PROMISE_BREACH_NOTICE_BLOCK_KEY,
      lines: promiseFullLines,
      ...mindBlockTierFields(promiseFullLines),
    } } : {}),
  });
  // REPORT-169：意图回响并入欲望块（同门控名单/可见性门），
  // 预算与欲望行共享 desireBudget，不另开块不另占预算。
  const intentEcho = desireBudget > 0 ? desireIntentEchoText(state, {
    turn: input.turn, present, knownKinds: input.knownKinds,
    deadAgents: input.deadAgents,
    budgetChars: Math.max(0, desireBudget - desires.text.length),
  }) : '';
  if (desires.text || intentEcho) blocks.push({
    key: MIND_DESIRE_BLOCK_KEY, heading: '',
    lines: (desires.text + intentEcho).split('\n'),
    max: desireBudget,
    ...mindBlockTierFields((desires.text + intentEcho).split('\n')),
  });
  // REPORT-157：时间块同门控名单同 grade 进统一入口，
  // 宿主不再单独自报 presentAgents 调 timeHost 决定秘密
  // 期限泄漏面；无 worldTime/坏预算零占位。
  const time = timeBudget <= 0
    ? { enabled: true, block: null }
    : input.worldClock !== undefined
      ? buildClockJudgedTimeBlock(state, input, present, timeBudget)
      : buildTimeHostProjectionBlock(state, {
          grade: feed.grade,
          presentAgents: present,
          horizonTicks: input.timeHorizonTicks,
          maxItems: input.timeMaxItems,
          budgetChars: timeBudget,
        }, { enabled: true });
  if (time.block) blocks.push(time.block);
  // REPORT-178 资产块：持有人在场或遗产态（待处置是世界
  // 事实）才投影，不在场者私产不因投影泄漏；同门控名单
  // 同 grade，无资产零占位。REPORT-191：超预算逐行选取
  // （遗产待处置优先、其后对账行、再普通资产），长行
  // 跳过不带没整块，不截行造假。
  if (assetBudget > 0 && state.mind?.assets?.length) {
    const presentSet = new Set(present);
    // REPORT-198：不预截候选——旧 slice(0,32) 在排遗产
    // 优先之前，登记靠后的遗产永远进不了候选，遗产优先
    // 是假的。普通资产按持有人轮转选取（每人首件先于
    // 他人次件，持有人序随轮旋转），一人多件不挤掉其余
    // 在场者；输出序仍遗产→对账→普通登记序，装得下时
    // 逐字不变。
    const visible = state.mind.assets
      .filter((a) => a.status === 'estate' || presentSet.has(a.owner));
    const lineOf = (a: typeof visible[number]) => {
      const name = (a.label ? `${a.text}·${a.label}` : a.text)
        + (a.grade ? `（${a.grade}）` : '');
      return a.status === 'estate'
        ? `遗产：${name}${a.quantity > 1 ? `×${a.quantity}` : ''}（${a.owner}遗产待处置）`
        : `资产：${name}${a.quantity > 1 ? `×${a.quantity}` : ''}（${a.owner}）`;
    };
    const estate = visible.filter((a) => a.status === 'estate')
      .map((a) => ({ line: lineOf(a) }));
    const held = visible.filter((a) => a.status !== 'estate')
      .map((a) => ({ line: lineOf(a), owner: a.owner }));
    // REPORT-180 对账行：主角在场才明说资产账与背包差异，
    // 不在场不泄漏主角私产；只读明说不自动改权威背包。
    const rec = reconcileAssetsWithBackpack(state);
    const recVisible = !!(rec.protagonist
      && presentSet.has(rec.protagonist));
    const recLines = (recVisible
      ? rec.issues.map((i) => `对账：${i.detail}`) : [])
      .map((line) => ({ line }));
    // REPORT-225：对账预截未列不作普通行进 display（会被
    // 预算选取当一条裁掉又重复计），作基数并入块尾行；
    // 主角不在场基数恒 0，不泄漏差异条数。
    const recOmitted = recVisible ? rec.omittedIssues : 0;
    const owners: string[] = [];
    for (const h of held)
      if (!owners.includes(h.owner)) owners.push(h.owner);
    const rot = owners.length
      ? ((input.turn % owners.length) + owners.length)
        % owners.length : 0;
    const ownerOrder = [...owners.slice(rot), ...owners.slice(0, rot)];
    const heldByOwner = new Map(ownerOrder.map((o) => [
      o, held.filter((h) => h.owner === o)]));
    const heldPriority: typeof held = [];
    for (let i = 0; heldPriority.length < held.length; i++)
      for (const o of ownerOrder) {
        const item = heldByOwner.get(o)?.[i];
        if (item) heldPriority.push(item);
      }
    const display = [...estate, ...recLines, ...held];
    // REPORT-201 截断明说：只计可见资产/对账行被帽截数，
    // 不在场私产不计数。REPORT-225：候选全量含对账预截
    // 未列，尾行预留按全量位数；display 装得下但加尾行
    // 超帽时同样预留，不静默丢预截明说。
    const candidateCount = display.length + recOmitted;
    const totalLen = display.reduce(
      (s, d) => s + d.line.length + 1, -1);
    const reserve = omittedReserve(candidateCount);
    const pickBudget = (totalLen > assetBudget
      || (recOmitted > 0 && totalLen + reserve > assetBudget))
      && assetBudget > reserve
      ? assetBudget - reserve : assetBudget;
    const picked = new Set<{ line: string }>();
    let used = 0;
    for (const item of [...estate, ...recLines, ...heldPriority]) {
      const cost = item.line.length + (picked.size ? 1 : 0);
      if (used + cost > pickBudget) continue;
      picked.add(item);
      used += cost;
    }
    let text = display.filter((d) => picked.has(d))
      .map((d) => d.line).join('\n');
    const omitted = display.length - picked.size + recOmitted;
    if (omitted > 0 && text.length + (text ? 1 : 0)
      + omittedNote(omitted).length <= assetBudget)
      text += (text ? '\n' : '') + omittedNote(omitted);
    if (text) blocks.push({
      key: MIND_ASSET_BLOCK_KEY, heading: '', lines: text.split('\n'),
      max: assetBudget,
      ...mindBlockTierFields(text.split('\n')),
    });
  }
  return {
    enabled: true, grade: feed.grade, blocks,
    beliefs, promises, desires, time,
  };
}

// REPORT-160：供权威时钟时的时间块。只认对账桥判定，
// 自有 tick 展示（第N刻/已逾期）不出声；桥拒绝（坏时钟/
// 坏换算/坏账）只缺时间块，不回退自有 tick。无可见期限
// 零占位；超预算逐行选取（191，不截行）。
function buildClockJudgedTimeBlock<T extends S>(
  state: T,
  input: MindHostProjectionBlocksInput,
  present: readonly string[],
  budget: number,
): ReturnType<typeof buildTimeHostProjectionBlock> {
  const none = { enabled: true, block: null };
  const wt = state.mind?.worldTime;
  if (!wt || !Array.isArray(wt.deadlines)) return none;
  const maxItems = input.timeMaxItems ?? 8;
  if (!Number.isInteger(maxItems) || maxItems <= 0) return none;
  const judged = judgeMindDeadlinesAgainstClock(
    wt.deadlines, input.worldClock as WorldClockState, {
      presentAgents: present,
      ticksPerMindTick: input.ticksPerMindTick,
      // REPORT-167：原点只认落档锚点，未锚定传 null 判
      // unknown，不假设 tick 0 与时钟 elapsed 0 同原点。
      originTicks: wt.clockAnchorTicks ?? null,
    });
  if (!judged.ok) return none;
  // REPORT-166：桥只判 pending，fired 终态被跳过——到期回响
  // 在此同可见性门补回（public 或 knownBy∩在场），秘密不漏。
  const presentSet = new Set(present);
  const firedLines = wt.deadlines
    .filter((d: any) => d && d.status === 'fired'
      && typeof d.text === 'string'
      && (d.public === true || (Array.isArray(d.knownBy)
        && d.knownBy.some((k: any) => presentSet.has(k)))))
    .map((d: any) => `期限：${String(d.text).replace(/\s+/g, ' ')}（已到期）`);
  if (!judged.judgements.length && !firedLines.length) return none;
  const rank = { due: 0, unknown: 1, 'not-due': 2 } as const;
  const lines = [...judged.judgements]
    .sort((a, b) => rank[a.status] - rank[b.status]
      || (a.remainingTicks ?? Infinity)
        - (b.remainingTicks ?? Infinity))
    .map(j => `期限：${j.text}（${
      j.status === 'due' ? '已到期'
        : j.status === 'not-due' ? '未到期' : '到期未知'}）`);
  // REPORT-191/199：条数帽与预算选取都未结期限优先于
  // 到期回响（回响占满帽时临近期限不被挤掉），输出序
  // 仍回响在前，装得下时逐字不变；长行跳过不带没整块。
  const display = [...firedLines, ...lines];
  const priorityAll = [
    ...lines.map((_, i) => firedLines.length + i),
    ...firedLines.map((_, i) => i),
  ];
  const capSet = new Set(
    priorityAll.slice(0, Math.min(maxItems, 32)));
  const capped = display.filter((_, i) => capSet.has(i));
  const cappedPriority = priorityAll.filter(i => capSet.has(i))
    .map(i => [...capSet].sort((a, b) => a - b).indexOf(i));
  const text = pickLinesWithOmittedNote(capped, budget,
    cappedPriority, { omittedBase: display.length - capped.length });
  if (!text) return none;
  return { enabled: true, block: {
    key: MIND_TIME_BLOCK_KEY, heading: '', lines: text.split('\n'),
    max: budget,
    ...mindBlockTierFields(text.split('\n')),
  } };
}
