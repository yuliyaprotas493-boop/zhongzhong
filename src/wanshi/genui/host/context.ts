import type { SaveSlot } from '../../core/storage';
import { CREATION_FIELD_RULES } from '../creationRegistry';
import { CREATION_INTENT } from '../creationContract';
import { categoriesForGenre } from './categories';
import { type CapabilityGrant, deriveWorldVersion } from './capability';
import { visibleFacts } from './facts';
import { countEnvelopeFences } from '../fenceAlias';
import { MAX_WIRE_FENCE_CHARS } from '../wireBudget';

export const LIFE_INTENT = '确认行动';
/** 授权有效期：绑最新消息+世界版本是逻辑过期，TTL 是时间过期。App 合流时须在点击时重建 host context 取新 grant，不得缓存旧 grant 跨 TTL 提交。 */
export const CAPABILITY_TTL_MS = 15 * 60_000;

/** assets 是宿主另行提供的资源标识，不从消息内容读取。 */
export type HostSave = SaveSlot & { assets?: readonly string[] };
export interface HostContextInput {
  save: HostSave;
  genre: string;
  /** 现有存档消息没有独立 ID；仅接受规范的消息下标。 */
  messageId: string;
  fenceIndex: number;
  /** 注入时钟（测试/回放确定性）；缺省 Date.now()。 */
  now?: number;
}

// Only a pure count of an immutable string is cached, never a grant, receipt,
// world fact, message identity or validation result. One entry bounds retention;
// large inputs are not kept. Every invocation still reads current receipts.
let lastCount: { content: string; fences: number } | undefined;
function countCurrentContent(content: string): number {
  if (lastCount?.content === content) return lastCount.fences;
  lastCount = undefined;
  const fences = countEnvelopeFences(content);
  if (content.length <= 2 * MAX_WIRE_FENCE_CHARS) lastCount = { content, fences };
  return fences;
}

/** 消息里真实存在的信封围栏数（含 wanshi-composition 别名与疑似信封）（与已落盘 compositions 回执取大）。 */
function realFenceCount(message: { content?: unknown; compositions?: unknown[] }): number {
  const content = typeof message.content === 'string' ? message.content : '';
  const fences = countCurrentContent(content);
  const receipts = Array.isArray(message.compositions) ? message.compositions.length : 0;
  return Math.max(fences, receipts);
}

export function buildHostContext(input: HostContextInput) {
  const state = input.save.state;
  if (!state) throw new Error('存档没有状态');
  return { facts: visibleFacts(state), ...authority(input, state) };
}

// A single synchronous panel mount, never submission. No grant, projection
// or data index is shared between panels, messages, host calls or turns.
export function buildPanelContext(input: HostContextInput) {
  const state = input.save.state;
  if (!state) throw new Error('存档没有状态');
  let facts: ReturnType<typeof visibleFacts> | undefined;
  const readFacts = () => facts ??= visibleFacts(state);
  let indexed: Record<string, Record<string, unknown>> | undefined;
  return {
    ...authority(input, state),
    readFacts,
    get world() { return readFacts(); },
    get facts() { return indexed ??= indexFacts(readFacts()); },
  };
}

function indexFacts(world: ReturnType<typeof visibleFacts>) {
  const facts: Record<string, Record<string, unknown>> = Object.create(null);
  const ambiguous = new Set<string>();
  const add = (id: string, value: Record<string, unknown>) => {
    if (Object.hasOwn(facts, id) || ambiguous.has(id)) { delete facts[id]; ambiguous.add(id); }
    else facts[id] = value;
  };
  for (const entry of world.ledger?.entries ?? []) if (entry.id) add(entry.id, { value: entry.amount });
  for (const [id, entry] of Object.entries(world.tujian?.entries ?? {})) add(id, { ...entry });
  return facts;
}

function authority({ save, genre, messageId, fenceIndex, now }: HostContextInput, state: NonNullable<HostSave['state']>) {
  const ranges: Record<string, { min: number; max: number; step: number }> = {};
  for (const [name, rule] of Object.entries(CREATION_FIELD_RULES)) {
    // 当前注册表没有范围；只有以后规则明确声明完整有效范围时才授权。
    const candidate = rule as typeof rule & { min?: number; max?: number; step?: number };
    const { min, max, step } = candidate;
    if (rule.kind === 'sliderpick' && typeof min === 'number' && typeof max === 'number' && typeof step === 'number'
      && [min, max, step].every(Number.isFinite) && min <= max && step > 0) ranges[name] = { min, max, step };
  }
  const index = /^(0|[1-9]\d*)$/.test(messageId) ? Number(messageId) : -1;
  const message = Number.isSafeInteger(index) ? state.messages[index] : undefined;
  // 审判 R1/R2/R3：授权只绑最新主持消息 + 真实存在的围栏，历史权限不复活。
  // 围栏下限放行 0：流式未落盘/旧档消息 content 可能尚无围栏文本，0 号是现行轮唯一围栏；
  // 超出真实围栏数（如 999）一律零授权。
  const isLatest = index === state.messages.length - 1;
  const eligible = isLatest && message?.role === 'assistant' && message.protocol === 2 && !state.ended;
  const fenceReal = eligible && Number.isSafeInteger(fenceIndex) && fenceIndex >= 0
    && fenceIndex < Math.max(realFenceCount(message), 1);
  const live = eligible && fenceReal;
  const isCreation = live && state.phase === 'character';
  const isLife = live && state.phase === 'life';

  // U05-FAST P1：能力授权派生（创角授「落笔定命」grant、人生轮授「确认行动」grant）
  const capabilities: CapabilityGrant[] = [];
  const worldVersion = deriveWorldVersion(state);
  const expiresAt = (now ?? Date.now()) + CAPABILITY_TTL_MS;
  const binding = { saveId: save.id, messageId: index, fenceIndex, worldVersion };

  if (isCreation) {
    capabilities.push({
      id: CREATION_INTENT,
      label: '创建角色',
      scope: 'creation',
      params: { ranges },
      policy: { maxUses: 1, expiresAt, requiresUserActivation: true },
      facts: { phase: state.phase },
      ...binding,
    });
  } else if (isLife) {
    // 人生轮授「确认行动」grant（第一个非创角能力通用化：params 声明行动键等通用参数）
    capabilities.push({
      id: LIFE_INTENT,
      label: '确认行动',
      scope: 'life',
      params: { actionKey: '行动' },
      policy: { maxUses: 1, expiresAt, requiresUserActivation: true },
      facts: { phase: state.phase },
      ...binding,
    });
  }

  // allowedIntents 由 capabilities 派生（向下兼容）
  const allowedIntents = capabilities.map(c => c.id);

  // 仅接受不含路径或协议的标识，避免 URL、相对 URL 和数据 URL。
  const assets = (save.assets ?? []).filter(id => typeof id === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(id) && id !== '..');
  // 创角与人生轮同口径：宿主没登记范围的字段，模型自拟 Slider 范围照常
  // 接受（inspectCreation 另验 min<max/step>0）。此前只放行 life，创角
  // Slider 被语义层判「范围未授权」静默处置成占位，提示词却明教 Slider。
  return { categories: categoriesForGenre(genre), ranges, allowUnlistedRanges: state.phase === 'life' || state.phase === 'character', allowedIntents, assets, capabilities, worldVersion };
}
