// MIND-02 抽取接线隔离预演（回放幂等声明先行，纯函数零模型调用）。
//
// 协议口径出处（不自创协议，逐项对实验室源码）：
// - 结算行四形：实验室 extract.js 头注与 ingest 正则——
//   [事实] 主体|谓词|内容|见证:甲,乙 / [言] 说话者→听者:内容 /
//   [谣] 来源→听者:内容（低置信）/ [密] 内容|知情:甲（无知情=纯旁白
//   事实，无人知道）。普通叙述行不抽取、不发知识（宁缺毋滥）。
// - [场] 行：实验室 sceneSnapshot.js——[场] 在场：甲、乙；离场：丙；
//   未登记人名隔离不登记、在场∩离场整行拒绝、主角不可离场、人数上限
//   24、同 turn 同内容幂等异内容拒绝。结算顺序按接入评审 §3：
//   [场] 快照先于事实抽取，本批 [场] 的 confirmed 名单即本批在场门。
// - 污染门：实验室 quarantine.js scoreLine 评分原样移植（meta 混入/
//   含糊/过短过长/缺字段/不在场/未知人物扣分），门槛取评审 §7.2 与
//   REPORT-007 推荐的 0.65（实验室代码默认 0.7，标注样本同误杀率，
//   此处按评审推荐值并登记差异）。隔离行不登记、不发知识。
// - 在场门：presence.js/presenceFeed.js 红线——只有 confirmed 在场
//   名单能当见证/听者。任务口径「不在场见证拒绝」：不在场者那一条
//   信念被拒绝并留痕，事实本身与其余在场见证不受牵连（与实验室
//   quarantine 整行隔离的差异在此登记：评分仍报 witness-absent /
//   listener-absent 理由，但仅有不在场理由时不整行隔离）。
// - 未知人物：knownAgents 给定时，人物槽位（见证/说话者/听者/谣言
//   来源与听者/知情者）出现未登记者，整行隔离（防现编人物发知识）；
//   [事实] 主体不查（主体可以是物/地，非人物槽位，与实验室 scoreLine
//   只查见证与箭头左侧的口径一致并扩到全部人物槽位）。[场] 未登记
//   名单按 sceneSnapshot 口径逐名隔离、其余照常。
// - 矛盾：extract.js 同主体同谓词反极性不登记为真相、进冲突队列，
//   绝不静默覆盖；冲突只在增量报告里（bundle 无冲突字段，持久化
//   待后续批次，见限制说明）。
// - 回放幂等声明（接入评审 §3 + persist.js appliedIds）：每批 id =
//   mind:{turnId}:{内容哈希}（调用方给 batchId 时为
//   mind:{turnId}:{batchId}），appliedIds 随 mind 热层持久化；
//   重复应用 0 增量、状态哈希不变。事实按内容 id 去重、信念按
//   持有者+文本去重是第二道防线（appliedIds 被隔离/裁剪时回放仍
//   0 账本增量）。叙述行/全隔离批在无 mind 的旧档上不新增键
//   （零迁移不破坏）；有真实账本增量才建 mind 字段。
// - 信念置信：实验室 epistemic 信念为布尔+渠道等级（observe3 >
//   tell2 > infer1），decay 按渠道半衰期衰减；生产 MindBelief 只有
//   conf 数值，故渠道映射为初始 conf：亲历/知情 1、言语 0.8、
//   谣言 0.4（工程参数未校准，接入评审 §6 同口径）。同持有者同
//   文本已有更高 conf 时不降级（亲历覆盖传闻的等级口径）。
import {
  SUPPORTED_MIND_VERSION,
  SUPPORTED_SCENE_VERSION,
  type MindBelief,
  type MindBundleData,
  type MindFact,
  type SceneSnapshot,
} from './types';

export const EXTRACT_QUARANTINE_THRESHOLD = 0.65;
export const SCENE_MAX_PRESENT = 24;
export const CONF_OBSERVE = 1;
export const CONF_TELL = 0.8;
export const CONF_RUMOR = 0.4;

// ---- 确定性哈希（浏览器无 node:crypto，纯 TS SHA-1 与实验室
// factIdOf 同算法同归一化，id 逐字一致；已对实验室样本核对）----
function sha1Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 4, bitLen >>> 0);
  dv.setUint32(padded.length - 8, Math.floor(bitLen / 0x100000000));
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  const rol = (x: number, n: number) => (x << n) | (x >>> (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 80; i++) w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i++) {
      let f: number, k: number;
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
      else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
      else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
      else { f = b ^ c ^ d; k = 0xca62c1d6; }
      const tmp = (rol(a, 5) + f + e + k + w[i]) | 0;
      e = d; d = c; c = rol(b, 30); b = a; a = tmp;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
  }
  return [h0, h1, h2, h3, h4].map((h) => (h >>> 0).toString(16).padStart(8, '0')).join('');
}

const normContent = (s: string) =>
  s.replace(/[\s，。；、：:「」『』""'']/gu, '').toLowerCase();

/** 与实验室 extract.js factIdOf 逐字一致（sha1 归一化内容前 10 位）。 */
export const factIdOf = (content: string): string =>
  'f_' + sha1Hex(normContent(content)).slice(0, 10);

/** 信念 id（承诺账本违约信念复用同口径，REPORT-066）。 */
export const beliefIdOf = (factId: string, holder: string): string =>
  'b_' + sha1Hex(factId + '\0' + holder).slice(0, 12);

/** 规范化 JSON 哈希（键排序后 sha1 前 16 位；实验室 stateHash 为
 * sha256 同形，此处浏览器无 node:crypto 用 sha1，口径差异登记）。 */
export function mindExtractStateHash(state: {
  mind?: MindBundleData;
  scene?: SceneSnapshot;
}): string {
  const canon = (v: unknown): unknown =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, x]) => [k, canon(x)]),
        )
      : Array.isArray(v)
        ? v.map(canon)
        : v;
  return sha1Hex(JSON.stringify(canon(state))).slice(0, 16);
}

// ---- 污染评分（实验室 quarantine.js scoreLine 原样移植）----
const META = /(系统|提示词|玩家|存档|回合|token|模型|AI|指令)/;
export interface SettlementScore {
  score: number;
  reasons: string[];
  kind: string | null;
}
export function scoreSettlementLine(
  line: string,
  opts: { present?: readonly string[]; knownAgents?: ReadonlySet<string> | null } = {},
): SettlementScore {
  const present = opts.present ?? [];
  const knownAgents = opts.knownAgents ?? null;
  const reasons: string[] = [];
  let score = 1;
  const cut = (n: number, r: string) => { score -= n; reasons.push(r); };
  const m = line.match(/^\[(事实|言|谣|密)\]\s*(.+)$/);
  if (!m) return { score: 0, reasons: ['not-structured'], kind: null };
  const [, kind, body] = m;
  if (body.length < 4) cut(0.6, 'too-short');
  if (body.length > 200) cut(0.3, 'too-long');
  if (META.test(body)) cut(0.5, 'meta-leak');
  if (/[?？]{2,}|……|待定|未知|随便/.test(body)) cut(0.4, 'vague');
  const wit = body.match(/见证[:：](.+)$/)?.[1];
  if (wit && present.length)
    for (const w of wit.split(/[,，、]/).map((s) => s.trim()))
      if (w && !present.includes(w)) cut(0.5, 'witness-absent:' + w);
  const arrow = body.match(/^(.+?)→(.+?)[:：]/);
  if (arrow && present.length && kind === '言')
    for (const li of arrow[2].split(/[,，、]/).map((s) => s.trim()))
      if (li && !present.includes(li)) cut(0.5, 'listener-absent:' + li);
  if (knownAgents) {
    const names = [...(wit ? wit.split(/[,，、]/) : []), ...(arrow ? [arrow[1]] : [])]
      .map((s) => s.trim())
      .filter(Boolean);
    for (const n of names) if (!knownAgents.has(n)) cut(0.35, 'unknown-agent:' + n);
  }
  if (kind === '事实' && body.split('|').length < 3) cut(0.4, 'missing-fields');
  return { score: Math.max(0, +score.toFixed(2)), reasons, kind };
}

// ---- [场] 解析（实验室 sceneSnapshot.js parseSceneLine 原样移植）----
export function parseSceneLine(
  line: string,
): { present: string[]; departed: string[] } | { error: string; segment: string } | null {
  const m = String(line ?? '').match(/^\[场\]\s*(.+)$/);
  if (!m) return null;
  const out = { present: [] as string[], departed: [] as string[] };
  for (const part of m[1].split(/[；;]/)) {
    const p = part.match(/^\s*(在场|离场)\s*[：:]\s*(.+)$/);
    if (!p) return { error: 'bad-segment', segment: part.trim() };
    const names = p[2].split(/[、,，]/).map((s) => s.trim()).filter(Boolean);
    out[p[1] === '在场' ? 'present' : 'departed'].push(...names);
  }
  return out;
}

// ---- 抽取：结算行文本 → 账本增量（纯函数，不改入参、不调模型）----
export interface ExtractBatchInput {
  text: string;
  turnId: number;
  /** 调用方批 id；缺省按内容哈希生成。最终 batchId 带 turnId 前缀。 */
  batchId?: string;
  /** confirmed 在场名单（调用方供数）；undefined=无确认名单不设在场门
   * （实验室口径），[] = 确认无人（见证/听者全拒）。本批有合法 [场]
   * 行时以 [场] 名单为准（结算顺序：场快照先于抽取）。 */
  present?: readonly string[];
  /** 已登记人物；给定时未知人物隔离。不给则不查未知（无名单可查）。 */
  knownAgents?: readonly string[];
  protagonist?: string;
  /** 仅供裁决 promote（adjudicateWire）：证据已分级/人工批准后，
   * 经原抽取器入账（实验室 gate.promote 口径），跳过污染评分、
   * 未知人物与极性冲突挂起三门；在场门逐条拒绝与结构解析不跳。
   * 普通抽取禁止传此旗。 */
  promoteBypass?: boolean;
}

export interface ExtractQuarantine {
  line: string;
  score?: number;
  reasons: string[];
}
export interface ExtractRejected {
  line: string;
  agent: string;
  reason: string;
}
export interface ExtractConflict {
  line: string;
  subject: string;
  predicate: string;
  existingFactId: string;
  incomingFactId: string;
}

export interface MindExtractDelta {
  batchId: string;
  turnId: number;
  facts: MindFact[];
  beliefs: MindBelief[];
  scene?: SceneSnapshot;
  quarantined: ExtractQuarantine[];
  rejected: ExtractRejected[];
  conflicts: ExtractConflict[];
  stats: {
    structuredLines: number;
    facts: number;
    dupFacts: number;
    beliefs: number;
    quarantined: number;
    rejected: number;
    conflicts: number;
  };
}

const splitNames = (s: string): string[] =>
  s.split(/[,，、]/).map((x) => x.trim()).filter(Boolean);
const isAbsentReason = (r: string) =>
  r.startsWith('witness-absent:') || r.startsWith('listener-absent:');

export function extractSettlementDelta(
  input: ExtractBatchInput,
  existing?: MindBundleData,
): MindExtractDelta {
  // 坏入参隔离（REPORT-101）：坏 turnId/文本/名单不入账、不抛错，
  // 隔离留痕显式可见；batchId 不带 NaN/Infinity 污染 appliedIds。
  const badInput = !input || typeof input !== 'object'
    || typeof input.text !== 'string'
    || !Number.isInteger(input.turnId) || input.turnId < 0
    || (input.knownAgents !== undefined
      && (!Array.isArray(input.knownAgents)
        || input.knownAgents.some((x) => typeof x !== 'string')))
    || (input.present !== undefined
      && (!Array.isArray(input.present)
        || input.present.some((x) => typeof x !== 'string')))
    || (input.protagonist !== undefined
      && typeof input.protagonist !== 'string')
    || (input.batchId !== undefined && typeof input.batchId !== 'string');
  if (badInput) {
    const reason = typeof input?.text !== 'string' ? 'bad-text'
      : 'bad-turn-or-names';
    return {
      batchId: `mind:invalid:${sha1Hex(reason).slice(0, 16)}`,
      turnId: Number.isInteger(input?.turnId) ? input.turnId : -1,
      facts: [], beliefs: [],
      quarantined: [{ line: '', reasons: [reason] }],
      rejected: [], conflicts: [],
      stats: { structuredLines: 0, facts: 0, dupFacts: 0, beliefs: 0,
        quarantined: 1, rejected: 0, conflicts: 0 },
    };
  }
  const turnId = input.turnId;
  const rawBatch = input.batchId
    ? input.batchId.startsWith('mind:')
      ? input.batchId
      : `mind:${turnId}:${input.batchId}`
    : `mind:${turnId}:${sha1Hex(input.text).slice(0, 16)}`;
  // 批 id 须能过迁移 ID_CAP 校验持久化，超长调用方 id 折叠为哈希。
  const batchId = rawBatch.length <= 128
    ? rawBatch
    : `mind:${turnId}:${sha1Hex(rawBatch).slice(0, 16)}`;
  const known = input.knownAgents
    ? new Set([...input.knownAgents, ...(input.protagonist ? [input.protagonist] : [])])
    : null;

  const delta: MindExtractDelta = {
    batchId,
    turnId,
    facts: [],
    beliefs: [],
    quarantined: [],
    rejected: [],
    conflicts: [],
    stats: { structuredLines: 0, facts: 0, dupFacts: 0, beliefs: 0, quarantined: 0, rejected: 0, conflicts: 0 },
  };
  const quarantine = (line: string, reasons: string[], score?: number) => {
    delta.quarantined.push({ line, reasons, ...(score !== undefined ? { score } : {}) });
    delta.stats.quarantined++;
  };

  const lines = input.text.split('\n').map((l) => l.trim()).filter(Boolean);

  // 第一遍：[场] 快照（结算顺序在抽取之前），定本批 confirmed 名单。
  let present: readonly string[] | undefined = input.present;
  let sceneSeen = false;
  for (const line of lines) {
    if (!/^\[场\]/.test(line)) continue;
    delta.stats.structuredLines++;
    if (sceneSeen) { quarantine(line, ['multiple-scene-lines']); continue; }
    sceneSeen = true;
    const parsed = parseSceneLine(line);
    if (!parsed || 'error' in parsed) {
      quarantine(line, ['scene-bad-segment:' + (parsed && 'segment' in parsed ? parsed.segment : '')]);
      continue;
    }
    const presentNames = [...new Set(parsed.present)];
    const departedNames = [...new Set(parsed.departed)];
    if (presentNames.length > SCENE_MAX_PRESENT) { quarantine(line, ['too-many-present']); continue; }
    if (presentNames.some((n) => departedNames.includes(n))) {
      quarantine(line, ['present-departed-conflict']); continue;
    }
    if (input.protagonist && departedNames.includes(input.protagonist)) {
      quarantine(line, ['protagonist-cannot-depart']); continue;
    }
    const unknown = known
      ? [...presentNames, ...departedNames].filter((n) => !known.has(n))
      : [];
    if (unknown.length) quarantine(line, unknown.map((n) => 'unknown-agent:' + n));
    const cleanPresent = known ? presentNames.filter((n) => known.has(n)) : presentNames;
    const cleanDeparted = known ? departedNames.filter((n) => known.has(n)) : departedNames;
    delta.scene = {
      version: SUPPORTED_SCENE_VERSION,
      turn: turnId,
      present: cleanPresent,
      departed: cleanDeparted,
    };
    present = cleanPresent;
  }
  const presentSet = present === undefined ? null : new Set(present);

  // 既有账本索引：事实 id/归一文本、主体|谓词极性、信念持有者+文本。
  const factIds = new Set<string>();
  const factTexts = new Set<string>();
  const polaritySeen = new Map<string, { factId: string; polarity: boolean }>();
  for (const f of existing?.ledger?.facts ?? []) {
    // 既有账本坏条目跳过索引不抛错（隔离归 migrate，不在此吞）。
    if (!f || typeof f !== 'object' || typeof f.text !== 'string')
      continue;
    if (f.id) factIds.add(f.id);
    factTexts.add(normContent(f.text));
    const sp = f.source?.split('|');
    if (sp && sp.length === 2)
      polaritySeen.set(sp[0] + '\0' + sp[1], {
        factId: f.id ?? factIdOf(f.text),
        polarity: !/^(不|没|未|无)/.test(f.text.trim()),
      });
  }
  const beliefBest = new Map<string, number>();
  for (const b of existing?.ledger?.beliefs ?? [])
    if (b && typeof b === 'object' && typeof b.text === 'string'
      && b.holder && Number.isFinite(b.conf))
      beliefBest.set(b.holder + '\0' + normContent(b.text), b.conf);

  const addBelief = (line: string, holder: string, text: string, conf: number) => {
    const key = holder + '\0' + normContent(text);
    if ((beliefBest.get(key) ?? -1) >= conf) return;
    beliefBest.set(key, conf);
    const prevIdx = delta.beliefs.findIndex(
      (b) => b.holder === holder && normContent(b.text) === normContent(text),
    );
    const belief: MindBelief = {
      id: beliefIdOf(factIdOf(text), holder),
      text,
      conf,
      turn: turnId,
      holder,
    };
    if (prevIdx >= 0) delta.beliefs[prevIdx] = belief;
    else delta.beliefs.push(belief);
    delta.stats.beliefs = delta.beliefs.length;
    void line;
  };

  /** 登记事实；返回 factId，或 null=冲突挂起（不登记不发知识）。 */
  const registerFact = (
    line: string,
    content: string,
    subject?: string,
    predicate?: string,
  ): string | null => {
    const id = factIdOf(content);
    if (factIds.has(id) || factTexts.has(normContent(content))) {
      delta.stats.dupFacts++;
      return id;
    }
    if (subject && predicate) {
      const polarity = !/^(不|没|未|无)/.test(content.trim());
      const prev = polaritySeen.get(subject + '\0' + predicate);
      if (prev && prev.polarity !== polarity && !input.promoteBypass) {
        delta.conflicts.push({
          line, subject, predicate,
          existingFactId: prev.factId, incomingFactId: id,
        });
        delta.stats.conflicts++;
        return null;
      }
      polaritySeen.set(subject + '\0' + predicate, { factId: id, polarity });
    }
    factIds.add(id);
    factTexts.add(normContent(content));
    delta.facts.push({
      id,
      text: content,
      turn: turnId,
      ...(subject && predicate ? { source: `${subject}|${predicate}` } : {}),
    });
    delta.stats.facts = delta.facts.length;
    return id;
  };

  // 第二遍：四形结算行。污染门先行；未知人物整行隔离；在场门逐条拒绝。
  for (const line of lines) {
    if (/^\[场\]/.test(line)) continue;
    if (!/^\[(事实|言|谣|密)\]/.test(line)) continue; // 叙述/他协议行不抽
    delta.stats.structuredLines++;

    // 人物槽位先解析（未知人物判定需要全槽位，评分只查一部分）。
    let m: RegExpMatchArray | null;
    let persons: string[] = [];
    if ((m = line.match(/^\[事实\]\s*(.+?)\|(.+?)\|(.+?)(?:\|见证[:：](.+))?$/)))
      persons = m[4] ? splitNames(m[4]) : [];
    else if ((m = line.match(/^\[(言|谣)\]\s*(.+?)→(.+?)[:：](.+)$/)))
      persons = [m[2].trim(), ...splitNames(m[3])];
    else if ((m = line.match(/^\[密\]\s*(.+?)(?:\|知情[:：](.+))?$/)))
      persons = m[2] ? splitNames(m[2]) : [];

    const { score, reasons } = scoreSettlementLine(line, {
      present: present ?? [],
      knownAgents: known,
    });
    const unknownPersons = known && !input.promoteBypass
      ? persons.filter((p) => !known.has(p)) : [];
    const hardReasons = reasons.filter((r) => !isAbsentReason(r));
    if (unknownPersons.length) {
      quarantine(line, [...new Set([...hardReasons, ...unknownPersons.map((p) => 'unknown-agent:' + p)])], score);
      continue;
    }
    if (!input.promoteBypass &&
        score < EXTRACT_QUARANTINE_THRESHOLD && hardReasons.length) {
      quarantine(line, reasons, score);
      continue;
    }
    if (!m) { quarantine(line, ['not-structured'], score); continue; }

    if (line.startsWith('[事实]')) {
      const [, subject, predicate, content, wit] = m as unknown as [string, string, string, string, string?];
      const id = registerFact(line, content.trim(), subject.trim(), predicate.trim());
      if (!id) continue;
      const witnesses = wit ? splitNames(wit) : [...(present ?? [])];
      for (const w of witnesses) {
        if (presentSet && !presentSet.has(w)) {
          delta.rejected.push({ line, agent: w, reason: 'witness-absent' });
          delta.stats.rejected++;
          continue;
        }
        addBelief(line, w, content.trim(), CONF_OBSERVE);
      }
    } else if (line.startsWith('[言]')) {
      const [, , speakerRaw, listenersRaw, content] = m as unknown as [string, string, string, string, string];
      const speaker = speakerRaw.trim();
      if (presentSet && !presentSet.has(speaker)) {
        quarantine(line, ['speaker-absent:' + speaker], score);
        continue;
      }
      const id = registerFact(line, content.trim());
      if (!id) continue;
      addBelief(line, speaker, content.trim(), CONF_OBSERVE);
      for (const li of splitNames(listenersRaw)) {
        if (li === speaker) continue;
        if (presentSet && !presentSet.has(li)) {
          delta.rejected.push({ line, agent: li, reason: 'listener-absent' });
          delta.stats.rejected++;
          continue;
        }
        addBelief(line, li, content.trim(), CONF_TELL);
      }
    } else if (line.startsWith('[谣]')) {
      const [, , , listenersRaw, content] = m as unknown as [string, string, string, string, string];
      const id = registerFact(line, content.trim());
      if (!id) continue;
      // 谣言来源未必知真相：只给听者低置信信念，不给来源发知识。
      for (const li of splitNames(listenersRaw))
        addBelief(line, li, content.trim(), CONF_RUMOR);
    } else if (line.startsWith('[密]')) {
      const [, content, who] = m as unknown as [string, string, string?];
      const id = registerFact(line, content.trim());
      if (!id) continue;
      for (const w of who ? splitNames(who) : [])
        addBelief(line, w, content.trim(), CONF_OBSERVE);
      // 无知情名单 = 纯旁白事实：登记真相，无人知道（防全知）。
    }
  }
  return delta;
}

// ---- 坏行拒登计数（REPORT-283）：隔离/冲突行此前只入
// held 队列，模型无回响当已登记。格式/范围拒（改对重发
// 能进）计 invalid 子集；语义/污染/极性冲突隔离计 held
// 子集。在场门逐条拒绝不在 quarantined（事实已登记）
// 天然不计；[场] 未知名单部分应用（scene 已落）不计，
// 与 281 未知人不计同口径。同批同行去重（280/281 先例）。
const FORMAT_REASONS = new Set([
  'multiple-scene-lines', 'too-many-present',
  'present-departed-conflict', 'protagonist-cannot-depart',
  'not-structured', 'missing-fields', 'too-short', 'too-long',
]);
export function classifyExtractOmitted(delta: MindExtractDelta): {
  lines: number; invalidLines: number; heldLines: number;
} {
  const seen = new Set<string>();
  let invalidLines = 0;
  let heldLines = 0;
  for (const q of delta.quarantined) {
    if (!q.line || seen.has(q.line)) continue;
    seen.add(q.line);
    if (delta.scene && /^\[场\]/.test(q.line)
      && q.reasons.every((r) => r.startsWith('unknown-agent:')))
      continue;
    if (q.reasons.some((r) => FORMAT_REASONS.has(r)
      || r.startsWith('scene-bad-segment:'))) invalidLines++;
    else heldLines++;
  }
  for (const c of delta.conflicts) {
    if (!c.line || seen.has(c.line)) continue;
    seen.add(c.line);
    heldLines++;
  }
  return { lines: invalidLines + heldLines, invalidLines, heldLines };
}

// ---- 应用增量（纯函数：返回新状态对象，不改入参）----
export interface ExtractApplyResult<S extends { mind?: MindBundleData; scene?: SceneSnapshot }> {
  state: S;
  applied: boolean;
  duplicate: boolean;
  addedFacts: number;
  addedBeliefs: number;
  upgradedBeliefs: number;
  sceneApplied: boolean;
  sceneRejected?: string;
  reason?: string;
}

export function applyExtractDelta<
  S extends { mind?: MindBundleData; scene?: SceneSnapshot },
>(state: S, delta: MindExtractDelta): ExtractApplyResult<S> {
  const base = {
    applied: false, duplicate: false, addedFacts: 0, addedBeliefs: 0,
    upgradedBeliefs: 0, sceneApplied: false,
  };
  // 坏形状显式拒绝（REPORT-101）：appliedIds 非字符串数组时
  // includes 子串匹配会误判 duplicate 静默吞批；坏 delta/state
  // 同理不抛错、不半应用，reason 可见。
  const isRec = (v: unknown): v is Record<string, unknown> =>
    !!v && typeof v === 'object' && !Array.isArray(v);
  if (!isRec(state) || !isRec(delta)
    || typeof delta.batchId !== 'string' || !delta.batchId
    || !Number.isInteger(delta.turnId) || delta.turnId < 0
    || !Array.isArray(delta.facts) || !Array.isArray(delta.beliefs)
    || delta.facts.some((f) => !isRec(f) || typeof f.text !== 'string')
    || delta.beliefs.some((b) => !isRec(b)
      || typeof b.text !== 'string' || !Number.isFinite(b.conf))
    || !isRec(delta.stats)
    || typeof delta.stats.structuredLines !== 'number')
    return { ...base, state, reason: 'bad-delta-shape' };
  if (state.mind !== undefined && (!isRec(state.mind)
    || !isRec(state.mind.ledger)
    || !Array.isArray(state.mind.ledger.facts)
    || !Array.isArray(state.mind.ledger.beliefs)
    || (state.mind.appliedIds !== undefined
      && (!Array.isArray(state.mind.appliedIds)
        || state.mind.appliedIds.some((x) => typeof x !== 'string')))))
    return { ...base, state, reason: 'bad-state-shape' };
  if (state.mind?.appliedIds?.includes(delta.batchId))
    return { ...base, state, duplicate: true, reason: 'batch-already-applied' };

  const existingFacts = state.mind?.ledger.facts ?? [];
  const existingBeliefs = state.mind?.ledger.beliefs ?? [];
  const factIds = new Set(existingFacts
    .map((f) => f?.id).filter(Boolean));
  const factTexts = new Set(existingFacts
    .filter((f) => f && typeof f.text === 'string')
    .map((f) => normContent(f.text)));
  const newFacts = delta.facts.filter(
    (f) => !(f.id && factIds.has(f.id)) && !factTexts.has(normContent(f.text)),
  );
  const beliefIndex = new Map<string, number>();
  existingBeliefs.forEach((b, i) => {
    if (b?.holder && typeof b.text === 'string')
      beliefIndex.set(b.holder + '\0' + normContent(b.text), i);
  });
  const beliefs = [...existingBeliefs];
  let addedBeliefs = 0;
  let upgradedBeliefs = 0;
  for (const b of delta.beliefs) {
    const key = (b.holder ?? '') + '\0' + normContent(b.text);
    const idx = beliefIndex.get(key);
    if (idx === undefined) {
      beliefIndex.set(key, beliefs.length);
      beliefs.push(b);
      addedBeliefs++;
    } else if (b.conf > beliefs[idx].conf) {
      beliefs[idx] = { ...beliefs[idx], conf: b.conf, turn: b.turn };
      upgradedBeliefs++;
    }
  }

  let scene = state.scene;
  let sceneApplied = false;
  let sceneRejected: string | undefined;
  if (delta.scene) {
    const prev = state.scene;
    if (prev && delta.scene.turn < prev.turn) sceneRejected = 'stale-turn';
    else if (
      prev && delta.scene.turn === prev.turn &&
      JSON.stringify([prev.present, prev.departed]) !==
        JSON.stringify([delta.scene.present, delta.scene.departed])
    ) sceneRejected = 'same-turn-conflict';
    else if (
      !prev ||
      JSON.stringify([prev.present, prev.departed]) !==
        JSON.stringify([delta.scene.present, delta.scene.departed])
    ) {
      scene = delta.scene;
      sceneApplied = true;
    }
  }

  const ledgerEffect = newFacts.length + addedBeliefs + upgradedBeliefs > 0;
  if (!ledgerEffect && !sceneApplied) {
    // 无账本增量：旧档不新增键（零迁移）；已有 mind 且本批有结构化行
    // 时只记 appliedIds，使回放明确 0 应用（哈希自此稳定）。
    if (state.mind && delta.stats.structuredLines > 0) {
      const mind: MindBundleData = {
        ...state.mind,
        appliedIds: [...(state.mind.appliedIds ?? []), delta.batchId],
      };
      return { ...base, state: { ...state, mind }, applied: true, sceneRejected, reason: 'no-ledger-effect-recorded' };
    }
    return { ...base, state, sceneRejected, reason: 'no-ledger-effect' };
  }

  const next: S = { ...state };
  if (sceneApplied) next.scene = scene;
  if (ledgerEffect || state.mind) {
    next.mind = {
      // 展开旧 bundle 保住 held/adjudication 等热层字段，不被抽取应用抹掉。
      ...state.mind,
      version: state.mind?.version ?? SUPPORTED_MIND_VERSION,
      turn: Math.max(state.mind?.turn ?? 0, delta.turnId),
      ledger: { facts: [...existingFacts, ...newFacts], beliefs },
      appliedIds: [...(state.mind?.appliedIds ?? []), delta.batchId],
    };
  }
  // scene-only 批不建 mind：[场] 同 turn 幂等口径使回放 0 应用。
  return {
    ...base,
    state: next,
    applied: true,
    addedFacts: newFacts.length,
    addedBeliefs,
    upgradedBeliefs,
    sceneApplied,
    sceneRejected,
  };
}
