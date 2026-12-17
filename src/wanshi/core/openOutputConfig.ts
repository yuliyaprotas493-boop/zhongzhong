/**
 * 表达全放开集中开关（2026-12-15）
 *
 * 所有曾吞掉/判死/回滚模型输出的关口统一由本模块单点控制：
 * - 默认全放开（OPEN_OUTPUT_DEFAULT = true）：能渲染就渲染，坏节点局部降级、
 *   未知类型保留已识别文字或类型占位、限额大幅放宽、guard 始终保守拦截、表达式失败按类型降级、
 *   metadata/ref 宽容保留、历史与输入完整性始终校验、协议块写偏保留为可见内容、提示词供给全开。
 * - 一键收回：将 OPEN_OUTPUT_DEFAULT 改为 false（或运行时调 setOpenOutputOverride(false)
 *   / localStorage 写 wanshi.open-output.v1 = "0" / 环境变量 WANSHI_OPEN_OUTPUT=0），
 *   全部关口立即回到严格基线。
 * - 安全底线永不放开：脚本注入/危险 HTML 消毒、原型污染键拦截、密钥脱敏、[密] 隐藏结算剥离始终生效。
 */

export const OPEN_OUTPUT_DEFAULT = true;
export const OPEN_OUTPUT_STORAGE_KEY = 'wanshi.open-output.v1';

export interface OpenOutputGates {
  /** 大幅放宽节点数/深度/字符串/选项/房间键数/克隆与流式观察限额 */
  readonly relaxLimits: boolean;
  /** 未知组件类型不丢弃、不杀树，保留显式文字或类型占位；不可越过 guard */
  readonly degradeUnknownTypes: boolean;
  /** 坏节点/缺必填/嵌套误放/隔离旧件/语义或数据冲突只局部降级，永不整树判死 */
  readonly degradeBadNodes: boolean;
  /** @deprecated 历史配置名；guard 永远 fail-closed，不再受开放档控制。 */
  readonly guardWarnOnly: boolean;
  /** 表达式除零/未知算子/引用缺失/类型不合降级为可读占位或安全值，不整树拒绝 */
  readonly degradeExpressions: boolean;
  /** metadata/ref 清理不吞内容：未声明可写引用自动补声明、多余元数据键与复合值保留原文 */
  readonly preserveMetadataAndRefs: boolean;
  /** @deprecated 保留旧配置名；事实门独立于表达设置，不允许改写已提交消息。 */
  readonly factGateRecordOnly: boolean;
  /** 协议块与围栏解析写偏/未知/未闭合不静默丢弃，降级为可见正文或原文摘录 */
  readonly preserveProtocolBlocks: boolean;
  /** 提示词供给全开：创角/瘦身/人生全量开放原语签名，去威胁句，声明能力全开 */
  readonly fullPromptSupply: boolean;
}

const ALL_OPEN: OpenOutputGates = Object.freeze({
  relaxLimits: true,
  degradeUnknownTypes: true,
  degradeBadNodes: true,
  guardWarnOnly: false,
  degradeExpressions: true,
  preserveMetadataAndRefs: true,
  factGateRecordOnly: false,
  preserveProtocolBlocks: true,
  fullPromptSupply: true,
});

const ALL_STRICT: OpenOutputGates = Object.freeze({
  relaxLimits: false,
  degradeUnknownTypes: false,
  degradeBadNodes: false,
  guardWarnOnly: false,
  degradeExpressions: false,
  preserveMetadataAndRefs: false,
  factGateRecordOnly: false,
  preserveProtocolBlocks: false,
  fullPromptSupply: false,
});

let runtimeOverride: boolean | Partial<OpenOutputGates> | null = null;

/** 运行时/测试一键切换全部或单项开关；传 null 恢复默认常量控制。 */
export function setOpenOutputOverride(override: boolean | Partial<OpenOutputGates> | null): void {
  runtimeOverride = override;
}

function readExternalSwitch(): boolean | null {
  try {
    const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
    const envVal = proc?.env?.WANSHI_OPEN_OUTPUT;
    if (envVal === '0' || envVal === 'false') return false;
    if (envVal === '1' || envVal === 'true') return true;
  } catch { /* ignore */ }
  try {
    const ls = globalThis.localStorage;
    const stored = ls?.getItem?.(OPEN_OUTPUT_STORAGE_KEY);
    if (stored === '0' || stored === 'false') return false;
    if (stored === '1' || stored === 'true') return true;
  } catch { /* ignore */ }
  return null;
}

/** 读取当前生效的全部关口开关快照。 */
export function openOutputGates(): OpenOutputGates {
  if (typeof runtimeOverride === 'boolean') return runtimeOverride ? ALL_OPEN : ALL_STRICT;
  const ext = readExternalSwitch();
  const base = (ext ?? OPEN_OUTPUT_DEFAULT) ? ALL_OPEN : ALL_STRICT;
  if (runtimeOverride && typeof runtimeOverride === 'object') {
    return { ...base, ...runtimeOverride, factGateRecordOnly: false };
  }
  return base;
}

/** 单关口快捷判定。 */
export function isOpenOutput(gate: keyof OpenOutputGates): boolean {
  return openOutputGates()[gate];
}

// ---------------------------------------------------------------------------
// 限额单源表（relaxLimits 开/关两档，供 schema/state/hostData/liveEnvelope/canonical 同源读取）
// ---------------------------------------------------------------------------

export interface CompositionLimitProfile {
  readonly maxDepth: number;
  readonly maxNodes: number;
  readonly maxString: number;
  readonly maxOptions: number;
  readonly maxColumns: number;
  readonly maxRows: number;
  readonly maxSeries: number;
  readonly maxExpressionDepth: number;
}

export const STRICT_COMPOSITION_LIMITS: CompositionLimitProfile = Object.freeze({
  maxDepth: 10,
  maxNodes: 120,
  maxString: 2000,
  maxOptions: 50,
  maxColumns: 5,
  maxRows: 50,
  maxSeries: 12,
  maxExpressionDepth: 12,
});

export const OPEN_COMPOSITION_LIMITS: CompositionLimitProfile = Object.freeze({
  maxDepth: 24,
  maxNodes: 600,
  maxString: 16000,
  maxOptions: 200,
  maxColumns: 24,
  maxRows: 300,
  maxSeries: 48,
  maxExpressionDepth: 32,
});

export function activeCompositionLimits(): CompositionLimitProfile {
  return isOpenOutput('relaxLimits') ? OPEN_COMPOSITION_LIMITS : STRICT_COMPOSITION_LIMITS;
}

export interface StateLimitProfile {
  readonly maxKeysPerRoom: number;
  readonly maxKeysPerFence: number;
  readonly maxInitialBytes: number;
  readonly maxSubmitIntentSetItems: number;
  readonly maxRepeatItems: number;
  readonly maxRepeatClonedNodes: number;
  readonly maxWireFenceChars: number;
  readonly maxWireRepairChars: number;
  readonly maxLiveScanned: number;
  readonly maxLiveStack: number;
  readonly maxCanonicalNodes: number;
  readonly maxCanonicalDepth: number;
}

export const STRICT_STATE_LIMITS: StateLimitProfile = Object.freeze({
  maxKeysPerRoom: 8,
  maxKeysPerFence: 64,
  maxInitialBytes: 8 * 1024,
  maxSubmitIntentSetItems: 8,
  maxRepeatItems: 50,
  maxRepeatClonedNodes: 240,
  maxWireFenceChars: 1024 * 1024,
  maxWireRepairChars: 256 * 1024,
  maxLiveScanned: 262144,
  maxLiveStack: 64,
  maxCanonicalNodes: 800,
  maxCanonicalDepth: 24,
});

export const OPEN_STATE_LIMITS: StateLimitProfile = Object.freeze({
  maxKeysPerRoom: 64,
  maxKeysPerFence: 256,
  maxInitialBytes: 128 * 1024,
  maxSubmitIntentSetItems: 32,
  maxRepeatItems: 200,
  maxRepeatClonedNodes: 1200,
  maxWireFenceChars: 2 * 1024 * 1024,
  maxWireRepairChars: 1024 * 1024,
  maxLiveScanned: 1048576,
  maxLiveStack: 128,
  maxCanonicalNodes: 2400,
  maxCanonicalDepth: 48,
});

export function activeStateLimits(): StateLimitProfile {
  return isOpenOutput('relaxLimits') ? OPEN_STATE_LIMITS : STRICT_STATE_LIMITS;
}

// ---------------------------------------------------------------------------
// 安全底线消毒（永不随放开开关关闭）
// 脚本注入 / 危险 HTML 标签与事件属性 / javascript: 协议 / API 密钥一律消毒后再进可见降级文本
// ---------------------------------------------------------------------------

const DANGEROUS_TAG_BLOCK = /<\s*(script|iframe|object|embed|style|svg|math|link|meta|base)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi;
const DANGEROUS_TAG_SELF = /<\s*\/?\s*(script|iframe|object|embed|style|link|meta|base|form)\b[^>]*\/?>/gi;
const DANGEROUS_EVENT_ATTR = /\bon[a-z]{2,24}\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const DANGEROUS_JS_URI = /\b(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/gi;
const SECRET_PATTERNS: readonly { re: RegExp; replacement: string }[] = [
  { re: /Bearer\s+[A-Za-z0-9._\-~+/=]{8,}/g, replacement: 'Bearer [REDACTED]' },
  { re: /\bsk-[A-Za-z0-9_-]{8,}\b/g, replacement: '[REDACTED]' },
  { re: /\bAIza[0-9A-Za-z_-]{20,}\b/g, replacement: '[REDACTED]' },
  {
    re: /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|password|passwd|secret|private[_-]?key)["']?\s*[:=]\s*["']?)[^\s"',}\]]+/gi,
    replacement: '$1[REDACTED]',
  },
];

/** 可见降级文本安全消毒：永不关闭。 */
export function sanitizeVisibleOutputText(input: unknown, maxLen?: number): string {
  const raw = typeof input === 'string'
    ? input
    : typeof input === 'number' || typeof input === 'boolean'
      ? String(input)
      : input === null || input === undefined
        ? ''
        : (() => { try { return JSON.stringify(input) ?? ''; } catch { return ''; } })();
  if (!raw) return '';
  let out = raw
    .replace(DANGEROUS_TAG_BLOCK, '[已过滤脚本块]')
    .replace(DANGEROUS_TAG_SELF, '[已过滤危险标签]')
    .replace(DANGEROUS_EVENT_ATTR, '')
    .replace(DANGEROUS_JS_URI, '[已过滤协议]:');
  for (const { re, replacement } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    out = out.replace(re, replacement);
  }
  const cap = maxLen ?? activeCompositionLimits().maxString;
  return out.length > cap ? `${out.slice(0, Math.max(1, cap - 1))}…` : out;
}
