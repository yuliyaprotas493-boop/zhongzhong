// 承诺/欲望账写入方（REPORT-168 整链）：此前两账有机制
// （066/069）、落档、投影（089/090），唯独没有生产写入与
// 每轮推进调用——模型写什么都进不了账，逾期永不升级、
// 欲望永不久拖。本层把结算行接成写入链，与四账本同轮：
// - [诺] 内容|类:誓|欠:甲|对:乙|后:N轮（或后:N天，REPORT-170
//   按天落 dueTick 与世界时间统一）立承诺（类缺省伏笔；
//   类只认伏笔/债/誓/威胁/预言及英文码，坏类不入账）。
// - [诺结] 内容|据:证据 按内容精确匹配 open 承诺兑现，
//   无据不结清（promiseWire 证据门原口径）；加 |付:N
//   分期部分付不清零（REPORT-173，[诺] 加 |额:N 定额，
//   还一半不再只能全结或不结；坏额/坏付不回落）。
// - [诺免] 内容|许:债权人|据:证据 债权人原谅/放弃消解
//   （open/breached 均可，终态 dissolved 不冒充 paid，
//   违约事实保留；许≠债权人计回响不静默）。
// - [欲] 持有人|类:求财|向:目标|力:N 立欲望（类须在通用
//   注册表内，未注册类可载秘密不入账；持有人须已登记）。
// - [欲足] 类|向:目标 世界事件满足同类同向欲望（shock 幂等）；
//   加 |人:甲 只满足该持有人（REPORT-171，一人得偿不连带全场）；
//   加 |降:N 部分满足只降急迫不清零（REPORT-172，得偿一半
//   欲望仍在，满足须显式写无降行）。
// - 每轮推进：advancePromises 升级/违约事实、advanceDesires
//   久拖/意图，同轮重放零增量（两账既有幂等口径）。
// 回放幂等：立账 dup 拒绝、兑现同证据零增量、满足 shockId
// 按 turnId+内容确定性生成。坏行跳过不入账不抛；无账行且
// 无存量账时同引用零变化，不建空账。
import { MIND_DESIRE_KINDS } from './desireKinds';
import { addDesire, advanceDesires, shockDesires } from './desireWire';
import {
  advancePromises, buryPromise, forgivePromise, payoffPromise, promiseOnDeath,
  renegotiatePromise,
} from './promiseWire';
import {
  MIND_ASSET_CAP, SUPPORTED_MIND_VERSION,
  type MindAssetEntry, type MindBundleData, type MindPromiseEvent,
  type MindPromiseKind,
  type SceneSnapshot,
} from './types';

type S = { mind?: MindBundleData; scene?: SceneSnapshot };

const PROMISE_KINDS: Record<string, MindPromiseKind> = {
  伏笔: 'hook', 债: 'debt', 誓: 'oath', 威胁: 'threat', 预言: 'prophecy',
  hook: 'hook', debt: 'debt', oath: 'oath', threat: 'threat', prophecy: 'prophecy',
};
const hash = (s: string): string => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
};
const parts = (body: string) => body.split('|').map((p) => p.trim());
const field = (ps: string[], key: string): string | undefined => {
  for (const p of ps.slice(1)) {
    const m = p.match(new RegExp(`^${key}[:：]\\s*(.+)$`));
    if (m) return m[1].trim();
  }
  return undefined;
};

export interface LedgerSettlementResult<T> {
  state: T;
  applied: boolean;
  /** REPORT-226/276/277：超 64 帽或账本满帽未结算行数。 */
  omittedLines?: number;
  /** REPORT-278：omittedLines 中证据已满拒付的子集。 */
  omittedEvidenceLines?: number;
  /** REPORT-281/282：omittedLines 中格式/范围不对拒登
   * 的子集（含 [承] 坏份额；与 280 时间行同口径；
   * 语义无操作不计）。 */
  omittedInvalidLines?: number;
  /** 本轮阶梯变化事件（逾期/死亡违约含富字段；通知另有
   * mind.promiseNotices outbox 落档，不靠边沿事件送达）。 */
  promiseEvents: MindPromiseEvent[];
}

/** 解析并结算本轮承诺/欲望行 + 每轮推进。 */
export function settleLedgerSettlementLines<T extends S>(
  state: T,
  text: string,
  turnId: number,
  knownAgents?: readonly string[],
  /** 门控确认的在场名单（REPORT-169 机会供数）：null=在场
   * 未知（weak），机会 fail-closed 不触发意图；确认不在场
   * 者机会低（暗中谋划），在场者机会高（找上门）。 */
  presentAgents?: readonly string[] | null,
  /** 权威已死名单（REPORT-175，身份册已确认死亡派生）：
   * 死亡处置只认它，模型结算行不能杀人；[承] 行只声明
   * 继承人，亡者不在名单整行无效。未供给不处置。 */
  deadAgents?: readonly string[],
): LedgerSettlementResult<T> {
  const none: LedgerSettlementResult<T> = { state, applied: false, promiseEvents: [] };
  if (!state || typeof state !== 'object' || typeof text !== 'string'
    || !Number.isInteger(turnId) || turnId < 0) return none;
  const allLines = text.split('\n').map((l) => l.trim())
    .filter((l) => /^\[(?:诺结|诺改|诺免|诺|欲足|欲|承|物转|物)\]/.test(l));
  const lines = allLines.slice(0, 64);
  // REPORT-276：满帽拒入（新登记/拆分转移/遗产拆分）同计
  // omittedLines 走既有回响，不静默拒；同轮两遍去重。
  let omittedLines = allLines.length - lines.length;
  let omittedEvidenceLines = 0;
  // REPORT-281：坏行拒登计数，同行两遍（物转/处置）去重。
  let omittedInvalidLines = 0;
  const invalidKeys = new Set<string>();
  const countInvalid = (line: string) => {
    if (invalidKeys.has(line)) return;
    invalidKeys.add(line);
    omittedLines++;
    omittedInvalidLines++;
  };
  const capRejectKeys = new Set<string>();
  const countCapReject = (key: string, evidence = false) => {
    if (capRejectKeys.has(key)) return;
    capRejectKeys.add(key);
    omittedLines++;
    if (evidence) omittedEvidenceLines++;
  };
  const promiseEvents: MindPromiseEvent[] = [];
  const seenPromiseEvents = new Set<string>();
  const collectPromiseEvents = (events: readonly MindPromiseEvent[]) => {
    for (const e of events) {
      const key = `${e.id}:${e.turn}:${e.cause}:${e.tier}`;
      if (seenPromiseEvents.has(key)) continue;
      seenPromiseEvents.add(key);
      promiseEvents.push(e);
    }
  };
  const hasStock = !!(state.mind?.promises?.length || state.mind?.desires?.length
    || state.mind?.assets?.length);
  // REPORT-228：无新账可结也不能吞超帽计数（重发同批
  // 前 64 行全重复时，后行仍未入账须明说）。
  const noneOmitted = () => omittedLines || promiseEvents.length
    ? { ...none, promiseEvents, omittedLines,
      ...(omittedEvidenceLines ? { omittedEvidenceLines } : {}),
      ...(omittedInvalidLines ? { omittedInvalidLines } : {}) }
    : none;
  if (!lines.length && !hasStock) return noneOmitted();
  let cur: T = state;
  let applied = false;
  // REPORT-175 死亡处置先于本轮推进：债转继承人（[承] 声明
  // 且继承人已登记、未死、非亡者本人）、誓/威胁消解、欠誓
  // 者亡违约；无承行债留亡者名下待遗产不静默抹。处置后
  // 终态/债权人已换，同轮重放零增量。
  const dead = new Set((deadAgents ?? [])
    .filter((n) => typeof n === 'string' && n.trim()).map((n) => n.trim()));
  // REPORT-177：处置抽成一遍可复用——立账前处置存量，
  // 立账后再处置当轮新立的对亡者账（175/176 登记：原
  // 只在立账前，新债/新誓拖到下轮，期间照常推进催讨）。
  // 二次处置同 [承] 声明；已处置终态/已转债权人不再命中，
  // 同轮重放零增量。
  const disposeDead = () => {
  {
    const heirs = new Map<string, { name: string; share: number }[]>();
    // REPORT-282：[承] 格式/范围坏行计拒登子集（与 281
    // 同口径），模型当已分家产不再静默。亡者未确认死亡/
    // 继承人未登记/继承人已死是语义无操作不计（改格式
    // 也进不了）；同批已有合法声明的坏行不误报。
    const badHeirLines: { line: string; who: string }[] = [];
    for (const line of lines) {
      const m = line.match(/^\[承\]\s*(.+)$/);
      if (!m) continue;
      const ps = parts(m[1]);
      const who = (ps[0] ?? '').trim();
      const heirRaw = field(ps, '承');
      if (!who) { badHeirLines.push({ line, who }); continue; }
      if (!dead.has(who)) continue;
      if (!heirRaw) { badHeirLines.push({ line, who }); continue; }
      // REPORT-176 多继承人：承:丙60%、丁40% 按份额拆债，
      // 无份额等分。部分带份额/和≠100/零份额/重复/坏继承人
      // 整行不转，不回落单人全承（宁漏不误分）。
      const segs = heirRaw.split(/[、,，]/).map((s) => s.trim())
        .filter(Boolean);
      const parsed = segs.map((s) => {
        const mm = s.match(/^(.+?)(\d+(?:\.\d+)?)%$/);
        return mm ? { name: mm[1].trim(), share: Number(mm[2]) }
          : { name: s, share: null as number | null };
      });
      const anyShare = parsed.some((h) => h.share !== null);
      const list = parsed.map((h) => ({
        name: h.name,
        share: h.share ?? (anyShare ? NaN : 100 / parsed.length),
      }));
      const formatBad = list.length === 0 || list.length > 8
        || new Set(list.map((h) => h.name)).size !== list.length
        || list.some((h) => !h.name || h.name === who
          || !Number.isFinite(h.share) || h.share <= 0 || h.share > 100)
        || Math.abs(list.reduce((a, h) => a + h.share, 0) - 100) >= 1e-6;
      const semanticBad = list.some((h) => dead.has(h.name)
        || (!!knownAgents && !knownAgents.includes(h.name)));
      if (!formatBad && !semanticBad) heirs.set(who, list);
      else if (formatBad) badHeirLines.push({ line, who });
    }
    for (const bad of badHeirLines)
      if (!bad.who || !heirs.has(bad.who)) countInvalid(bad.line);
    if (!(dead.size
      && (cur.mind?.promises?.length || cur.mind?.assets?.length)))
      return;
    for (const agent of dead) {
      const r = promiseOnDeath(cur, agent, {
        heirs: heirs.get(agent) ?? null, turn: turnId,
        deadAgents: [...dead],
        nowTick: cur.mind?.worldTime?.tick ?? null,
      });
      if (r.ok && r.state !== cur) { cur = r.state; applied = true; }
      collectPromiseEvents(r.events);
      // REPORT-277：拆债超帽不转计回响，两遍处置去重。
      if (r.reason === 'cap-exceeded')
        countCapReject(`heir-debt:${agent}`);
    }
    // REPORT-178 实物遗产：亡者名下资产同 [承] 份额处置。
    // 有继承人按量最大余数法分（总量守恒、不可分件归最大
    // 份额者、零份不建条）；无继承人转 estate 留亡者名下
    // 待处置不静默抹，下轮补 [承] 仍可分。拆分超帽整件
    // 留遗产态不淘汰存量。已分资产持有人已换，重放零增量。
    if (cur.mind?.assets?.length) {
      const next: MindAssetEntry[] = [];
      let changed = false;
      for (const a of cur.mind.assets) {
        if (!dead.has(a.owner)) { next.push(a); continue; }
        const list = heirs.get(a.owner);
        if (!list?.length) {
          if (a.status !== 'estate') changed = true;
          next.push(a.status === 'estate' ? a : { ...a, status: 'estate' });
          continue;
        }
        const raw = list.map((h) => a.quantity * h.share / 100);
        const qty = raw.map((v) => Math.floor(v));
        let rest = a.quantity - qty.reduce((x, y) => x + y, 0);
        const order = list.map((h, i) => i).sort((x, y) =>
          (raw[y] - qty[y]) - (raw[x] - qty[x])
          || list[y].share - list[x].share || x - y);
        for (const i of order) { if (rest <= 0) break; qty[i]++; rest--; }
        const pieces = list.map((h, i) => ({ h, q: qty[i] }))
          .filter((p) => p.q > 0);
        if (next.length + pieces.length
          + (cur.mind.assets.length - next.length - 1) > MIND_ASSET_CAP) {
          countCapReject(`heir:${a.id}`);
          if (a.status !== 'estate') changed = true;
          next.push(a.status === 'estate' ? a : { ...a, status: 'estate' });
          continue;
        }
        changed = true;
        pieces.forEach((p, i) => next.push({
          ...a,
          id: i === 0 ? a.id : `${a.id}~h${i}`,
          owner: p.h.name, quantity: p.q, status: 'held',
        }));
      }
      if (changed) {
        cur = { ...cur, mind: { ...cur.mind, assets: next } };
        applied = true;
      }
    }
  }
  };
  disposeDead();
  const seenTransfer = new Set<string>();
  // REPORT-178 转移 helper：存量先转、同轮新登记后再转一遍
  // （登记行在转移行前时首遍无物可转），已转重放零增量。
  const applyTransfer = (line: string) => {
    const xfer = line.match(/^\[物转\]\s*(.+)$/);
    if (!xfer) return false;
    const ps = parts(xfer[1]);
    const body = (ps[0] ?? '').replace(/\s+/g, ' ').trim();
    const to = field(ps, '给');
    const from = field(ps, '从');
    const label = field(ps, '号');
    const qtySeg = ps.slice(1).find((x) => /^量[:：]/.test(x));
    const qty = qtySeg ? Number(field(ps, '量')) : undefined;
    const assets = cur.mind?.assets ?? [];
    // REPORT-179 消歧：同名多件须 |从:原主 或 |号:区分，
    // 候选不唯一整行不转（宁漏不误转）；坏量/超量不回落
    // 整件。部分转移总量守恒：源减、目标同名同号合并或
    // 新建，拆分超帽整行不转。已转重放候选已换主/量已
    // 分，零增量（量行重放源量不足或目标已满额须防二次
    // 分：同轮同行只在首遍生效靠下方 seenTransfer 记账）。
    if (!body || !to
      || (qtySeg && !(Number.isInteger(qty) && qty! > 0))) {
      countInvalid(line); return true;
    }
    if (dead.has(to)
      || (knownAgents && !knownAgents.includes(to))) return true;
    const cands = assets.map((a, i) => ({ a, i })).filter(({ a }) =>
      a.text === body && a.owner !== to
      && (!from || a.owner === from)
      && (!label || a.label === label));
    if (cands.length !== 1) return true;
    const { a: src, i: idx } = cands[0];
    const move = qty ?? src.quantity;
    if (move > src.quantity) return true;
    const key = `${body}|${from ?? ''}|${label ?? ''}|${to}|${qty ?? 'all'}`;
    if (seenTransfer.has(key)
      || assets.some((a) => a.lastXfer === `${turnId}|${key}`))
      return true;
    seenTransfer.add(key);
    let next: MindAssetEntry[];
    if (move === src.quantity) {
      next = assets.map((a, i) => i === idx
        ? { ...a, owner: to, status: 'held' as const } : a);
    } else {
      const dst = assets.findIndex((a) => a.text === body
        && a.owner === to && (a.label ?? '') === (src.label ?? ''));
      if (dst < 0 && assets.length >= MIND_ASSET_CAP) {
        countCapReject(`xfer:${key}`);
        return true;
      }
      next = assets.map((a, i) => i === idx
        ? { ...a, quantity: a.quantity - move }
        : i === dst ? { ...a, quantity: a.quantity + move,
            status: 'held' as const, lastXfer: `${turnId}|${key}` } : a);
      if (dst < 0) next = [...next, { ...src,
        id: `${src.id}~t${hash(key)}`, owner: to,
        quantity: move, status: 'held' as const,
        lastXfer: `${turnId}|${key}` }];
    }
    cur = { ...cur, mind: { ...cur.mind!, assets: next } };
    applied = true;
    return true;
  };
  // 先结清/满足，再立新账，最后推进（本轮立的账本轮不逾期）。
  for (const line of lines) {
    if (applyTransfer(line)) continue;
    // REPORT-174：[诺改] 内容|延:N轮或N天|许:债权人。债权人
    // 门在机制层（许≠债权人不改）；无许/坏延整行不改，
    // 不回落无条件延期。先于本轮推进结算，改期赶在升级前。
    const renego = line.match(/^\[诺改\]\s*(.+)$/);
    if (renego) {
      const ps = parts(renego[1]);
      const body = (ps[0] ?? '').replace(/\s+/g, ' ').trim();
      const extMatch = field(ps, '延')?.match(/^(\d+)(轮|天)$/);
      const by = field(ps, '许');
      const renegoCands = (cur.mind?.promises ?? [])
        .filter((p) => p.text === body
          && (p.status === 'open' || p.status === 'breached'));
      const entry = renegoCands.length === 1
        && renegoCands[0].status === 'open' ? renegoCands[0] : undefined;
      if (!body || !by || !extMatch || Number(extMatch[1]) <= 0)
        countInvalid(line);
      // 已违约改期不复活、多候选不猜：计回响明说未生效，
      // 不再静默吞（模型当已延期）。
      else if (renegoCands.length && !entry) countInvalid(line);
      else if (entry) {
        const n = Number(extMatch[1]);
        const r = renegotiatePromise(cur, entry.id, {
          byCreditor: by,
          extendBy: extMatch[2] === '轮' ? n : 0,
          extendTicks: extMatch[2] === '天' ? n * 2 : undefined,
          turn: turnId,
          renegotiateId: `t${turnId}-${hash(`${body}:${n}${extMatch[2]}:${by}`)}`,
        });
        if (r.ok && r.state !== cur) { cur = r.state; applied = true; }
      }
      continue;
    }
    const forgive = line.match(/^\[诺免\]\s*(.+)$/);
    if (forgive) {
      const ps = parts(forgive[1]);
      const body = (ps[0] ?? '').replace(/\s+/g, ' ').trim();
      const by = field(ps, '许');
      const evidence = field(ps, '据');
      // 只免整笔剩余：付/延/额段整行拒（防以为部分减免却全免）；
      // 亡者不能原谅（breached debt 转继承人后许须写继承人）。
      const partialSeg = ps.slice(1).some((x) => /^(?:付|延|额)[:：]/.test(x));
      const cands = (cur.mind?.promises ?? [])
        .filter((p) => p.text === body
          && (p.status === 'open' || p.status === 'breached'));
      const entry = cands.length === 1 ? cands[0] : undefined;
      if (!body || !by || !evidence || partialSeg || dead.has(by)) countInvalid(line);
      else if (cands.length > 1) countInvalid(line);
      else if (entry) {
        const r = forgivePromise(cur, entry.id, {
          byCreditor: by, evidence, turn: turnId,
        });
        if (r.ok && r.state !== cur) { cur = r.state; applied = true; }
        // 许≠债权人/无债权人（钩子）计回响明说未生效，
        // 不静默吞（模型当已原谅、账还催）。
        else if (!r.ok) countInvalid(line);
      }
      continue;
    }
    const settle = line.match(/^\[诺结\]\s*(.+)$/);
    if (settle) {
      const ps = parts(settle[1]);
      const body = (ps[0] ?? '').replace(/\s+/g, ' ').trim();
      const evidence = field(ps, '据');
      // REPORT-173：|付:N 分期部分付。段在而值坏（空/非数/
      // ≤0）整行不付不结清，不回落全结（宁漏不误结）。
      const paySeg = ps.slice(1).find((p) => /^付[:：]/.test(p));
      const payRaw = paySeg ? field(ps, '付') : undefined;
      const pay = payRaw !== undefined ? Number(payRaw) : undefined;
      const payOk = !paySeg || (pay !== undefined
        && Number.isFinite(pay) && pay > 0);
      // 迟到补兑：候选含 breached，唯一才结、多候选不猜计回响；
      // 无候选（已结清重放）零增量不计，幂等成立。
      const settleCands = (cur.mind?.promises ?? [])
        .filter((p) => p.text === body
          && (p.status === 'open' || p.status === 'breached'));
      const entry = settleCands.length === 1 ? settleCands[0] : undefined;
      if (!body || !evidence || !payOk) countInvalid(line);
      else if (settleCands.length > 1) countInvalid(line);
      else if (entry) {
        const r = payoffPromise(cur, entry.id, {
          evidence: evidence as string,
          amount: paySeg ? pay : null, turn: turnId,
        });
        if (r.ok && r.state !== cur) { cur = r.state; applied = true; }
        // REPORT-278：证据已满拒付此前被忽略，模型当已
        // 结清。计 omittedLines 并单列子集走回响；重复
        // 证据/证据不存在/坏行本就不付，不计；同行去重。
        else if (r.reason === 'evidence-cap-exceeded')
          countCapReject(
            `payoff:${body}:${evidence}:${paySeg ? pay : ''}`, true);
      }
      continue;
    }
    const satiate = line.match(/^\[欲足\]\s*(.+)$/);
    if (satiate) {
      const ps = parts(satiate[1]);
      const kind = (ps[0] ?? '').trim();
      const target = field(ps, '向');
      // REPORT-171：|人: 在而值坏/空整行不满足任何人，
      // 不回落全满足（宁漏不误满足）。
      const holderSeg = ps.slice(1).find((p) => /^人[:：]/.test(p));
      const holder = holderSeg ? field(ps, '人') : undefined;
      // REPORT-172：|降:N 部分满足。段在而值坏（空/非数/
      // ≤0/>10）整行不满足任何人，不回落全满足（宁漏不误）。
      const dropSeg = ps.slice(1).find((p) => /^降[:：]/.test(p));
      const dropRaw = dropSeg ? field(ps, '降') : undefined;
      const drop = dropRaw !== undefined ? Number(dropRaw) : undefined;
      const dropOk = !dropSeg || (drop !== undefined
        && Number.isFinite(drop) && drop > 0 && drop <= 10);
      if (!MIND_DESIRE_KINDS.includes(kind)
        || (holderSeg && !holder) || !dropOk) countInvalid(line);
      else {
        const r = shockDesires(cur, {
          kind, target: target ?? null, holder: holder ?? null,
          satisfies: !dropSeg, delta: dropSeg ? -(drop as number) : undefined,
          turn: turnId,
          shockId: `t${turnId}-sat-${hash(`${turnId}:${kind}:${target ?? ''}:${holder ?? ''}:${dropSeg ? drop : ''}`)}`,
        });
        if (r.ok && r.hit > 0 && r.state !== cur) { cur = r.state; applied = true; }
      }
      continue;
    }
  }
  for (const line of lines) {
    const bury = line.match(/^\[诺\]\s*(.+)$/);
    if (bury) {
      const ps = parts(bury[1]);
      const body = (ps[0] ?? '').replace(/\s+/g, ' ').trim();
      const kindRaw = field(ps, '类') ?? '伏笔';
      const kind = PROMISE_KINDS[kindRaw];
      const dueRaw = field(ps, '后');
      const dueMatch = dueRaw?.match(/^(\d+)(轮|天)$/);
      const dueN = dueMatch ? Number(dueMatch[1]) : null;
      if (!body || body.length > 400 || !kind) {
        countInvalid(line); continue;
      }
      if (dueRaw && (!dueMatch || (dueN as number) <= 0)) {
        countInvalid(line); continue;
      }
      // REPORT-173：|额:N 定额（stakes 量纲 0–10）。段在而
      // 值坏不立账，不回落默认额5（宁漏不误定额）。
      const amtSeg = ps.slice(1).find((p) => /^额[:：]/.test(p));
      const amtRaw = amtSeg ? field(ps, '额') : undefined;
      const amt = amtRaw !== undefined ? Number(amtRaw) : undefined;
      if (amtSeg && !(amt !== undefined && Number.isFinite(amt)
        && amt > 0 && amt <= 10)) { countInvalid(line); continue; }
      // REPORT-174：|息:N 每轮息率百分数（机制 interest
      // 0–1）。段在而值坏不立账，不回落无息（宁漏不误计息）。
      const intSeg = ps.slice(1).find((p) => /^息[:：]/.test(p));
      const intRaw = intSeg ? field(ps, '息') : undefined;
      const intPct = intRaw !== undefined ? Number(intRaw) : undefined;
      if (intSeg && !(intPct !== undefined && Number.isFinite(intPct)
        && intPct > 0 && intPct <= 100)) {
        countInvalid(line); continue;
      }
      const nowTick = cur.mind?.worldTime?.tick ?? 0;
      const r = buryPromise(cur, {
        kind, text: body,
        debtor: field(ps, '欠') ?? null,
        creditor: field(ps, '对') ?? null,
        dueIn: dueMatch?.[2] === '轮' ? dueN : null,
        dueTick: dueMatch?.[2] === '天' ? nowTick + (dueN as number) * 2 : null,
        stakes: amtSeg ? amt : undefined,
        interest: intSeg ? (intPct as number) / 100 : undefined,
        turn: turnId, knownAgents,
      });
      if (r.ok && r.state !== cur) { cur = r.state; applied = true; }
      // REPORT-277：全活跃满帽 cap-exceeded 此前被忽略静默
      // 拒入，模型当已登记。计 omittedLines 走既有回响；
      // dup/坏行/未知人等本就不登记的不计；同文去重。
      else if (r.reason === 'cap-exceeded')
        countCapReject(`promise:${kind}:${body}`);
      // REPORT-281：机制层格式拒（bad-*）同计拒登子集；
      // dup/unknown-agent 语义无操作不计。
      else if (r.reason?.startsWith('bad-')) countInvalid(line);
      continue;
    }
    const desire = line.match(/^\[欲\]\s*(.+)$/);
    if (desire) {
      const ps = parts(desire[1]);
      const holder = (ps[0] ?? '').trim();
      const kind = field(ps, '类') ?? '';
      const target = field(ps, '向') ?? null;
      const driveRaw = field(ps, '力');
      const drive = driveRaw ? Number(driveRaw) : undefined;
      // REPORT-177：死者欲望不入账（175 只拦推进，存量
      // 清理靠意图面；新立直接拒，宁漏不记死人欲望）。
      if (!holder || !MIND_DESIRE_KINDS.includes(kind)) {
        countInvalid(line); continue;
      }
      if (dead.has(holder)) continue;
      if (driveRaw && !(typeof drive === 'number'
        && Number.isFinite(drive) && drive >= 0 && drive <= 10)) {
        countInvalid(line); continue;
      }
      const r = addDesire(cur, {
        holder, kind, target, drive, turn: turnId, knownAgents,
      });
      if (r.ok && r.state !== cur) { cur = r.state; applied = true; }
      // REPORT-277：同承诺口径，欲望全活跃满帽拒入计回响。
      else if (r.reason === 'cap-exceeded')
        countCapReject(`desire:${holder}:${kind}:${target ?? ''}`);
      else if (r.reason === 'invalid-input') countInvalid(line);
      continue;
    }
    // REPORT-178：[物] 物品|主:甲|量:N 登记实物（量缺省 1
    // 不可分件）。同名唯一身份重复登记拒（重放零增量）；
    // 量段在而坏（非正整数）整行不登记不回落 1；主须已
    // 登记（亡者可登记遗产，立账后二次处置同轮分/留态）。
    const asset = line.match(/^\[物\]\s*(.+)$/);
    if (asset) {
      const ps = parts(asset[1]);
      const body = (ps[0] ?? '').replace(/\s+/g, ' ').trim();
      const owner = field(ps, '主');
      const qtySeg = ps.slice(1).find((p) => /^量[:：]/.test(p));
      const qtyRaw = qtySeg ? field(ps, '量') : undefined;
      const qty = qtySeg ? Number(qtyRaw) : 1;
      const label = field(ps, '号');
      const gradeSeg = ps.slice(1).find((p) => /^品[:：]/.test(p));
      const grade = gradeSeg ? field(ps, '品') : undefined;
      const assets = cur.mind?.assets ?? [];
      // REPORT-179 身份=text+owner+label：不同主同名并存，
      // 同主同名靠号区分；同身份重复登记拒（重放零增量）。
      if (!body || body.length > 200 || !owner
        || (label !== undefined && (!label || label.length > 64))
        || (gradeSeg && (!grade || grade.length > 64))
        || !(Number.isInteger(qty) && qty > 0 && qty <= 1000000)) {
        countInvalid(line); continue;
      }
      if ((knownAgents && !knownAgents.includes(owner))
        || assets.some((a) => a.text === body && a.owner === owner
          && (a.label ?? '') === (label ?? ''))) continue;
      if (assets.length >= MIND_ASSET_CAP) { omittedLines++; continue; }
      const mind = cur.mind ?? {
        version: SUPPORTED_MIND_VERSION, turn: turnId,
        ledger: { facts: [], beliefs: [] },
      };
      cur = { ...cur, mind: { ...mind,
        turn: Math.max(mind.turn, turnId), assets: [...assets, {
        id: `asset-${hash(`${body}|${owner}|${label ?? ''}`)}`,
        text: body, ...(label ? { label } : {}),
        ...(grade ? { grade } : {}), owner,
        quantity: qty, status: 'held' as const, turn: turnId,
      }] } };
      applied = true;
    }
  }
  for (const line of lines) applyTransfer(line);
  disposeDead();
  // 每轮推进（有存量才推；同轮重放两账各自幂等零增量）。
  if (cur.mind?.promises?.length) {
    const r = advancePromises(cur, turnId, cur.mind?.worldTime?.tick ?? null);
    if (r.state !== cur) { cur = r.state; applied = true; }
    collectPromiseEvents(r.events);
  }
  if (cur.mind?.desires?.length) {
    // REPORT-169：此前无 opportunities 供给，opp 恒 0.3、
    // score 上限 3<4，意图永不触发。机会由门控在场名单派生。
    const opportunities: Record<string, number> = {};
    if (presentAgents) {
      const present = new Set(presentAgents);
      for (const d of cur.mind.desires)
        opportunities[d.holder] = present.has(d.holder) ? 0.8 : 0.45;
    }
    const r = advanceDesires(cur, {
      turn: turnId, opportunities,
      deadAgents: dead.size ? [...dead] : undefined,
    });
    if (r.state !== cur) { cur = r.state; applied = true; }
    // 意图落档供下一轮投影消费（此前触发也无人消费）：
    // 按欲望 id 保留最新一条，满足/消失/过期（>5 轮）清理。
    if (cur.mind) {
      const active = new Set((cur.mind.desires ?? [])
        .filter((d) => !d.satiated && !dead.has(d.holder))
        .map((d) => d.id));
      const kept = new Map<string, NonNullable<typeof cur.mind.desireIntents>[number]>();
      for (const it of cur.mind.desireIntents ?? [])
        if (active.has(it.id) && turnId - it.turn <= 5) kept.set(it.id, it);
      for (const it of r.intents)
        kept.set(it.id, { ...it, turn: turnId });
      const next = [...kept.values()].slice(-64);
      // REPORT-262：超 64 帽被丢的意图计数落档，投影明说；
      // 本轮重算不拿旧计数冒充，恰帽/未超帽删字段逐字不变。
      const omittedCount = kept.size - next.length;
      const nextOmitted = omittedCount > 0
        ? { turn: turnId, count: omittedCount } : undefined;
      const prev = cur.mind.desireIntents;
      if (JSON.stringify(prev ?? []) !== JSON.stringify(next)
        || JSON.stringify(cur.mind.desireIntentsOmitted)
          !== JSON.stringify(nextOmitted)) {
        const mind = { ...cur.mind, desireIntents: next };
        if (nextOmitted) mind.desireIntentsOmitted = nextOmitted;
        else delete mind.desireIntentsOmitted;
        cur = { ...cur, mind };
        applied = true;
      }
    }
  }
  if (!applied && cur === state) return noneOmitted();
  return { state: cur, applied, promiseEvents,
    ...(omittedLines ? { omittedLines } : {}),
    ...(omittedEvidenceLines ? { omittedEvidenceLines } : {}),
    ...(omittedInvalidLines ? { omittedInvalidLines } : {}) };
}
