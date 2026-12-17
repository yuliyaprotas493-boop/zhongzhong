// MIND App 供给面（REPORT-078，fresh 合流副本预演，默认关）：
// 开关持久化形态 + App 向 engine/prompt 供给 mindHost 的纯
// 构造层。077 已把 prompt/engine 接线做成默认关入参；本层定
// 宿主侧三件事，合流时 App/SettingsPage 只剩薄挂接：
// 1. 开关持久化：独立 localStorage 键（命名循 text/storageKeys
//    惯例，键定义放本层保 core/mind 自包含、单一真源），
//    存 '1' 才开、'0' 关；缺失/坏值/存储抛错一律关
//    （fail-closed，同 minimalMode/settlementExperiment 形态）。
//    开关不进存档：是设备级实验开关，不是本局世界事实，
//    换档不串、旧档零迁移。
// 2. 供给构造 buildMindHostSupply：关时返回 undefined，
//    withMindHostSupply 对 options 同引用返回、零新增键，
//    与未接线逐字一致；开时供给 enabled:true + 清洗后的
//    能力档案（无档案/坏档案给 null 按 weak，不编造量跑数）
//    + knownAgents/protagonist。人物供给面只读宿主既有登记：
//    主角名取 character 姓名（道号是别名面，不作供给名，
//    防结算行名与供给名两套口径），登记人物取 tujian
//    entries 名与 dash.people 名，定序去重（主角→登记序→
//    dash 序），坏条目/空名跳过，上限 256 防无界供给
//    （工程界，未校准）。状态只读不改，旧档无登记即空面。
// 3. 计数条/子页挂接形态（074/075 定案的渲染面）：App 只读
//    readAdjudicationBadge(state, mindTurnOf(state), {enabled})
//    的 visible/badgeCount，visible=false 不渲染零占位；
//    点击以 startPage='adjudication' 开设置抽屉子页；子页
//    打开调 openAdjudicationPage、单条动作调
//    applyAdjudicationHostAction，changed 时以返回 state 的
//    mind 走宿主既有保存路径（saveState+flushSaves，失败
//    回滚），不自拼队列、不直调 decide/sweep、无批量批准、
//    过期无动作、触控 44px、米黄与白、紧凑默认。开关 UI
//    放设置「功能试用」页（同 E13 实验开关），生成期间
//    不可切换，下一轮生效（send() 轮次创建时快照供给，
//    同 ablation 口径；重试复用同一轮 options 不中途变卦）。
// 结算行格式/约束句进哪份合同是文学框定归绽，本层不注入
// 任何合同文本；未注入协议前翻开关只抽模型自发写的行。
import type { GameState } from '../../types';
import { MIND_TICKS_PER_MIND_TICK } from './timeSettle';
import { lifeRoundCount } from '../historySummary';
import type { MindSceneCapabilityProfile } from './types';
import { lookupMindSceneCapabilityProfile } from './capabilityRegistry';
import { MIND_DESIRE_KINDS } from './desireKinds';
import type { WorldClockState } from '../history/clock';

/**
 * MIND 统一 turn 尺度（REPORT-094）：已完成人生轮 + 1 = 当前轮。
 * 结算（engine 双路径）、裁决 sweep/徽章/动作（App/SettingsPage）、
 * 投影（prompt lifeRounds+1）四处同源。090 前结算与裁决用
 * messages.length（消息条数），与投影的人生轮尺度不一致，
 * 承诺 dueIn、裁决 TTL 等按「轮」计的量会被消息尺度扭曲。
 * lifeRoundCount 与 prompt completedLifeRounds 同一实现。
 */
export function mindTurnOf(state: GameState): number {
  // REPORT-103：坏 state fail-closed 回当前轮 1，不抛错毒化结算/投影。
  if (!state || typeof state !== 'object' || !Array.isArray((state as { messages?: unknown }).messages)) return 1;
  try { return lifeRoundCount(state) + 1; } catch { return 1; }
}

/** 开关持久化键：存 '1' 开，其余一切值（含缺失）关。 */
export const MIND_HOST_ENABLED_KEY = 'wanshi.mind-host.v1';

/** knownAgents 供给上限（工程界，未校准）：超限按定序截断。 */
export const MIND_KNOWN_AGENTS_MAX = 256;

export interface MindSupplyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function resolveStorage(provided?: MindSupplyStorage | null): MindSupplyStorage | null {
  if (provided) return provided;
  try {
    const storage = (globalThis as { localStorage?: MindSupplyStorage }).localStorage;
    if (storage && typeof storage.getItem === 'function'
      && typeof storage.setItem === 'function') return storage;
  } catch { /* 默认关 */ }
  return null;
}

export function isMindHostEnabled(storage?: MindSupplyStorage | null): boolean {
  try { return resolveStorage(storage)?.getItem(MIND_HOST_ENABLED_KEY) === '1'; }
  catch { return false; }
}

/** 写开关：成功 true；存储不可用/抛错 false（读侧仍按关）。 */
export function setMindHostEnabled(
  enabled: boolean, storage?: MindSupplyStorage | null,
): boolean {
  try {
    const target = resolveStorage(storage);
    if (!target) return false;
    target.setItem(MIND_HOST_ENABLED_KEY, enabled ? '1' : '0');
    return true;
  } catch { return false; }
}

/** 供给形状与 engine TurnOptions.mindHost 结构兼容（不反向
 *  import engine，保 core/mind 自包含）。 */
export interface MindHostSupply {
  enabled: true;
  capabilityProfile: MindSceneCapabilityProfile | null;
  knownAgents: readonly string[];
  protagonist?: string;
  /** 世界 kind 注册表：显式供给优先（空数组是显式空注册
   *  表全抑制）；未显式供给默认通用注册表（REPORT-093），
   *  欲望块不再恒空，未注册 kind 仍按 080 门抑制。 */
  knownKinds?: readonly string[];
  /** 已死人物名单：显式供给优先；未供给时从身份册
   *  （tujian.characters.people[].life，REPORT-092）
   *  已确认死亡者派生全部登记名，同名兼属生者歧义
   *  排除；无派生结果不带键。 */
  deadAgents?: readonly string[];
  /** REPORT-232：名单超帽未列数（>0 才带键，shown+未列
   *  =全量唯一名）。knownAgents 超帽优先保主角与 dash
   *  活跃人物；deadAgents 派生超帽保新近亡者（旧亡者
   *  已处置，新近死亡处置/欲望拦截更要紧）。未列不
   *  静默，诊断面可见；结算门不因未列放宽登记校验。 */
  knownAgentsOmitted?: number;
  deadAgentsOmitted?: number;
  /** REPORT-233：kind 注册表超帽未列数（>0 才带键）。 */
  knownKindsOmitted?: number;
  /** 权威世界时钟（REPORT-161 透传至投影对账桥）：
   *  显式供给才带键，显式 null=已表态无时钟（投影只
   *  缺时间块不回退自有 tick）；未供给不带键旧口径。
   *  来源（IDB history_hot 异步读）归宿主，本层不读。 */
  worldClock?: WorldClockState | null;
  ticksPerMindTick?: number;
}

export interface MindSupplyOptions {
  /** 显式给定时只有 ===true 开（覆盖持久化）；缺省读开关。 */
  enabled?: boolean;
  /** 模型适配层量跑登记后供给；缺失/坏形状按 weak。
   *  显式给（含 null）时以它为准，不回落登记表查表。 */
  capabilityProfile?: MindSceneCapabilityProfile | null;
  /** 当前叙事模型 id：未显式给档案时按精确 id 查登记表
   *  （capabilityRegistry），未登记按 weak 不推断。 */
  modelId?: string | null;
  storage?: MindSupplyStorage | null;
  /** 世界 kind 注册表显式供给；缺省默认通用注册表
   *  （REPORT-093），坏形状回落默认。 */
  knownKinds?: readonly string[];
  /** 已死人物名单显式供给（REPORT-091，含显式空）；
   *  缺省从身份册权威死亡状态派生（REPORT-092）。 */
  deadAgents?: readonly string[];
  /** 权威世界时钟显式供给（REPORT-161）；缺省不带键。 */
  worldClock?: WorldClockState | null;
  ticksPerMindTick?: number;
}

/** 宿主状态的最小结构面（不 import GameState，坏形状 fail-closed）。 */
export interface MindSupplyState {
  character?: unknown;
  tujian?: unknown;
  dash?: unknown;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const cleanName = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const name = v.trim();
  return name ? name : undefined;
};

/** 能力档案清洗：只留已知字段且类型对的，未知键/坏值剥掉；
 *  非对象或清洗后为空给 null（weak），不编造量跑数。 */
function sanitizeProfile(
  profile: MindSceneCapabilityProfile | null | undefined,
): MindSceneCapabilityProfile | null {
  if (!isRecord(profile)) return null;
  const out: MindSceneCapabilityProfile = {};
  const num = (key: 'sceneParseRate' | 'sceneF1' | 'spuriousLines' | 'sampleCount') => {
    const v = profile[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[key] = v;
  };
  num('sceneParseRate'); num('sceneF1'); num('spuriousLines'); num('sampleCount');
  const modelId = cleanName(profile.modelId);
  if (modelId) out.modelId = modelId;
  const verifiedAt = cleanName(profile.verifiedAt);
  if (verifiedAt) out.verifiedAt = verifiedAt;
  if (typeof profile.constraintRequired === 'boolean')
    out.constraintRequired = profile.constraintRequired;
  return Object.keys(out).length ? out : null;
}

export function buildMindHostSupply(
  state: MindSupplyState | null | undefined,
  opts?: MindSupplyOptions | null,
): MindHostSupply | undefined {
  const enabled = opts && 'enabled' in opts
    ? opts.enabled === true
    : isMindHostEnabled(opts?.storage);
  if (!enabled) return undefined;
  const protagonist = isRecord(state?.character)
    ? cleanName(state.character['姓名']) : undefined;
  // REPORT-232：先收全量唯一名再选。旧口径先到先得，
  // 图鉴旧条目填满帽后 dash 活跃人物被静默截掉，结算
  // 把活跃人物当未登记误拒。超帽时优先保主角与 dash
  // 活跃人物，余位按旧定序填；输出仍旧定序，不超帽
  // 逐字不变。未列数明说，不静默。
  const allKnown: string[] = [];
  const seen = new Set<string>();
  const dashNames = new Set<string>();
  const add = (v: unknown, dash = false) => {
    const name = cleanName(v);
    if (!name) return;
    if (dash) dashNames.add(name);
    if (seen.has(name)) return;
    seen.add(name);
    allKnown.push(name);
  };
  add(protagonist);
  const entries = isRecord(state?.tujian) ? state.tujian.entries : undefined;
  if (isRecord(entries))
    for (const entry of Object.values(entries))
      if (isRecord(entry)) add(entry.name);
  const people = isRecord(state?.dash) ? state.dash.people : undefined;
  if (Array.isArray(people))
    for (const person of people)
      if (isRecord(person)) add(person.name, true);
  let knownAgents = allKnown;
  let knownAgentsOmitted = 0;
  if (allKnown.length > MIND_KNOWN_AGENTS_MAX) {
    const keep = new Set<string>();
    if (protagonist) keep.add(protagonist);
    for (const n of dashNames)
      if (keep.size < MIND_KNOWN_AGENTS_MAX) keep.add(n);
    for (const n of allKnown) {
      if (keep.size >= MIND_KNOWN_AGENTS_MAX) break;
      keep.add(n);
    }
    knownAgents = allKnown.filter((n) => keep.has(n));
    knownAgentsOmitted = allKnown.length - knownAgents.length;
  }
  // REPORT-091 透传清洗：显式给数组才带键（空数组保留为
  // 显式空注册表），非数组坏形状省略按未供给；条目去
  // 空白去重、坏条目跳过，上限同 knownAgents 防无界。
  const cleanList = (v: unknown):
    { list: readonly string[]; omitted: number } | undefined => {
    if (!Array.isArray(v)) return undefined;
    const out: string[] = [];
    const seenList = new Set<string>();
    let omitted = 0;
    for (const item of v) {
      const name = cleanName(item);
      if (!name || seenList.has(name)) continue;
      seenList.add(name);
      if (out.length >= MIND_KNOWN_AGENTS_MAX) { omitted++; continue; }
      out.push(name);
    }
    return { list: out, omitted };
  };
  const kindsSupply = opts && 'knownKinds' in opts
    ? cleanList(opts.knownKinds) : undefined;
  const knownKinds = kindsSupply?.list ?? MIND_DESIRE_KINDS;
  // REPORT-233：cleanList 的未列计数此前被丢弃，kind 超帽
  // 静默；与名单同口径明说（shown+未列=全量唯一 kind）。
  const knownKindsOmitted = kindsSupply?.omitted ?? 0;
  // REPORT-092 deadAgents 权威派生：身份册 life.status
  // ==='dead' 且 confirmed===true 才算已确认死亡（与
  // settlement C11 同源口径，不靠文本猜）；取其全部登记
  // 名。名字同时属于任一非已确认死亡者即歧义，排除不
  // 猜（防误抑同名生者欲望）。显式供给（含显式空）优先
  // 不派生；派生为空不带键。坏形状逐条跳过。
  const deriveDeadAgents = ():
    { list: readonly string[]; omitted: number } | undefined => {
    const characters = isRecord(state?.tujian) ? state.tujian.characters : undefined;
    const people = isRecord(characters) ? characters.people : undefined;
    if (!isRecord(people)) return undefined;
    const deadNames: string[] = [];
    const livingNames = new Set<string>();
    for (const person of Object.values(people)) {
      // REPORT-097 探针修复：任一人物记录坏形状，歧义面
      // 不可知（坏记录可能正是同名生者），整单不派生不猜；
      // 此前逐条跳过会把同名生者误抑。
      if (!isRecord(person) || !Array.isArray(person.names))
        return undefined;
      const life = isRecord(person.life) ? person.life : undefined;
      const confirmedDead = life?.status === 'dead' && life.confirmed === true;
      for (const record of person.names) {
        const name = isRecord(record) ? cleanName(record.value) : undefined;
        if (!name) continue;
        if (confirmedDead) { if (!deadNames.includes(name)) deadNames.push(name); }
        else livingNames.add(name);
      }
    }
    const eligible = deadNames.filter((n) => !livingNames.has(n));
    // REPORT-232：超帽保新近亡者。旧口径 slice(0,帽) 保
    // 最早亡者，新近死亡被截后处置漏做、死者欲望漏拦；
    // 旧亡者多已处置。未列数明说。
    const out = eligible.slice(-MIND_KNOWN_AGENTS_MAX);
    return out.length
      ? { list: out, omitted: eligible.length - out.length }
      : undefined;
  };
  const deadSupply = opts && 'deadAgents' in opts
    ? cleanList(opts.deadAgents) : deriveDeadAgents();
  const deadAgents = deadSupply?.list;
  const deadAgentsOmitted = deadSupply?.omitted ?? 0;
  return {
    enabled: true,
    capabilityProfile: sanitizeProfile(
      opts && 'capabilityProfile' in opts
        ? opts.capabilityProfile
        : lookupMindSceneCapabilityProfile(opts?.modelId)),
    knownAgents,
    ...(knownAgentsOmitted > 0 ? { knownAgentsOmitted } : {}),
    ...(protagonist ? { protagonist } : {}),
    knownKinds,
    ...(deadAgents ? { deadAgents } : {}),
    ...(deadAgentsOmitted > 0 ? { deadAgentsOmitted } : {}),
    ...(knownKindsOmitted > 0 ? { knownKindsOmitted } : {}),
    ...(opts && 'worldClock' in opts
      ? { worldClock: opts.worldClock ?? null } : {}),
    // REPORT-165 换算声明落定：1刻=半天=500000时钟刻度，
    // 显式供给优先，未供给默认声明，对账桥不再 unknown。
    ticksPerMindTick: opts && 'ticksPerMindTick' in opts
      ? opts.ticksPerMindTick : MIND_TICKS_PER_MIND_TICK,
  };
}

/** 把供给并入轮次 options：关时或调用方已显式给 mindHost
 *  （含显式 null 关）时同引用返回、零新增键；开时返回新
 *  对象，原 options 不改。App send() 轮次创建时调用一次。 */
export function withMindHostSupply<T extends object>(
  options: T,
  state: MindSupplyState | null | undefined,
  opts?: MindSupplyOptions | null,
): T | (T & { mindHost: MindHostSupply }) {
  if ('mindHost' in options) return options;
  const supply = buildMindHostSupply(state, opts);
  return supply ? { ...options, mindHost: supply } : options;
}
