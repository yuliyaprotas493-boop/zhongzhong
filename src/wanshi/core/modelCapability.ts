// 模型适配层 · 能力档案（核心架构，2026-12-15）
// 全局约束：模型无关——业务逻辑不按模型名分支，差异只走这里的能力档案。
// 每项能力三态：supported（声明或实测支持）/ unsupported（声明不支持或实测被拒）
// / unknown（没声明也没测过）。unknown 照常探针（保持既有行为），探针被拒后
// 由实测记录收敛；unsupported 不再发对应字段，不让玩家每轮白吃一次 400。
// 档案只描述「这个接口+模型能吃什么」，不描述剧情、题材或玩法。

export type CapabilityVerdict = 'supported' | 'unsupported' | 'unknown';
export type CapabilitySource = 'declared' | 'measured' | 'known-table' | 'none';

export interface DeclaredCapabilities {
  contextWindow?: number;
  vision?: boolean;
  toolUse?: boolean;
  reasoning?: boolean;
}

export interface ModelCapabilityProfile {
  /** 上下文窗口 token 数；未知就是 undefined，不编数。 */
  contextWindow?: number;
  contextWindowSource: CapabilitySource;
  toolUse: CapabilityVerdict;
  toolUseSource: CapabilitySource;
  /** 能否接受 reasoning_effort 字段（思考强度）。 */
  reasoningEffort: CapabilityVerdict;
  reasoningEffortSource: CapabilitySource;
  /** 能否接受 stream_options.include_usage（流尾用量回传）；无声明口径，只认实测。 */
  streamUsage: CapabilityVerdict;
  streamUsageSource: CapabilitySource;
  vision: CapabilityVerdict;
  visionSource: CapabilitySource;
}

function verdict(declared: boolean | undefined, measuredUnsupported: boolean): { verdict: CapabilityVerdict; source: CapabilitySource } {
  // 实测被拒压过声明：接口真拒过一次，就别再按声明硬发。
  if (measuredUnsupported) return { verdict: 'unsupported', source: 'measured' };
  if (declared === true) return { verdict: 'supported', source: 'declared' };
  if (declared === false) return { verdict: 'unsupported', source: 'declared' };
  return { verdict: 'unknown', source: 'none' };
}

export function resolveModelCapability(input: {
  declared?: DeclaredCapabilities | null;
  /** 实测记录：同接口同模型曾被严格证据拒绝工具调用（实测档案，7 天过期）。 */
  measuredToolUnsupported?: boolean;
  /** 实测记录：同接口同模型曾被严格证据拒绝 reasoning_effort 字段。 */
  measuredReasoningUnsupported?: boolean;
  /** 实测记录：同接口同模型曾被严格证据拒绝 stream_options.include_usage。 */
  measuredStreamUsageUnsupported?: boolean;
  /** 已知窗口表命中值（数据种子，不是按名分支的业务逻辑）；自填优先。 */
  knownContextWindow?: number;
}): ModelCapabilityProfile {
  const d = input.declared ?? {};
  const tool = verdict(d.toolUse, !!input.measuredToolUnsupported);
  const reasoning = verdict(d.reasoning, !!input.measuredReasoningUnsupported);
  const streamUsage = verdict(undefined, !!input.measuredStreamUsageUnsupported);
  const vision = verdict(d.vision, false);
  const declaredWindow = typeof d.contextWindow === 'number' && Number.isFinite(d.contextWindow) && d.contextWindow > 0
    ? Math.floor(d.contextWindow) : undefined;
  return {
    contextWindow: declaredWindow ?? input.knownContextWindow,
    contextWindowSource: declaredWindow ? 'declared' : input.knownContextWindow ? 'known-table' : 'none',
    toolUse: tool.verdict, toolUseSource: tool.source,
    reasoningEffort: reasoning.verdict, reasoningEffortSource: reasoning.source,
    streamUsage: streamUsage.verdict, streamUsageSource: streamUsage.source,
    vision: vision.verdict, visionSource: vision.source,
  };
}

/** 请求字段适配：unsupported 的字段不发；unknown 照常发（探针），被拒再收敛。 */
export function capabilityRequestFields(
  profile: ModelCapabilityProfile,
  thinking: string,
): { reasoning_effort?: string } {
  return profile.reasoningEffort === 'unsupported' ? {} : { reasoning_effort: thinking };
}

export function capabilityAllowsTools(profile: ModelCapabilityProfile): boolean {
  return profile.toolUse !== 'unsupported';
}

export function capabilityAllowsVision(profile: ModelCapabilityProfile): boolean {
  return profile.vision !== 'unsupported';
}

/** 兼容协商只认明确报错，绝不因请求中回显了字段就删掉这个字段。
 * 结构化错误的 param 优先；如 include_usage invalid 这样的弱证据只对本轮有效。 */
export function isFieldRejection(detail: string, field: 'reasoning_effort' | 'stream_options' | 'include_usage' | 'tool_choice' | 'tools'): boolean {
  let message = detail.trim();
  if (message.startsWith('{')) {
    try {
      const data = JSON.parse(message);
      const err = data.error ?? data;
      if (err.param != null && String(err.param).toLowerCase() !== field
        && !(field === 'stream_options' && String(err.param).toLowerCase() === 'stream_options.include_usage')) return false;
      if (/^(?:context_length_exceeded|model_not_found|group_disabled)$/i.test(String(err.code ?? ''))) return false;
      message = typeof err === 'string' ? err : String(err.message ?? '');
    } catch { return false; }
  }
  const text = message.trim().replace(/['"\x60]/g, '');
  const match = text.match(/^(?:unsupported|unknown|invalid|unrecognized|unexpected) (?:(?:request )?(?:parameter|argument|field)(?: supplied)?[：:]?\s+)?([\w.]+)(?:$|[.:;,，。]|\s+(?:is|for)\s)/i)
    ?? text.match(/^([\w.]+) (?:(?:is|are) )?(?:not supported|unsupported|invalid|not allowed)\b/i)
    ?? text.match(/^(?:不支持|未知|无效)(?:的)?(?:参数|字段)?[：:\s]*([\w.]+)/)
    ?? text.match(/^([\w.]+)\s*(?:不支持|无效|不可用)/);
  const rejected = match?.[1].replace(/\.$/, '').toLowerCase();
  return rejected === field || (field === 'stream_options' && rejected === 'stream_options.include_usage');
}

/** 严格证据：接口明确说某个字段不被接受，才够格记进实测档案（7 天不发）。
 * 负能力记忆比一次性兼容重试需要强得多的证据：不从回显的请求、无关报错里学。
 * JSON 报错认 param 点名 + unknown/unrecognized/unsupported_parameter 码，
 * 或 message 是整句「unsupported parameter: X」「X is not supported」；
 * param 点名别的字段时直接否决，免得把别的错记到这个字段头上。 */
export function isStrictFieldRejection(detail: string, fields: readonly string[]): boolean {
  const option = new RegExp(`^(?:${fields.map(f => f.replace(/\./g, '\\.')).join('|')})$`, 'i');
  let message = String(detail || '').trim();
  if (message.startsWith('{')) {
    try {
      const data = JSON.parse(message);
      const err = data.error ?? data;
      if (err.param != null && !option.test(String(err.param))) return false;
      if (err.param && /^(?:unknown|unrecognized|unsupported)_parameter$/i.test(String(err.code ?? ''))) return true;
      message = typeof err === 'string' ? err : String(err.message ?? '');
    } catch { return false; }
  }
  const text = message.trim().replace(/['"`]/g, '').replace(/\.$/, '');
  const field = text.match(/^(?:unsupported|unknown|unrecognized|unexpected) (?:request )?(?:parameter|argument|field)(?: supplied)?:?\s+([\w.]+)$/i)
    ?? text.match(/^([\w.]+) (?:is )?(?:not supported|unsupported)$/i);
  return !!field && option.test(field[1]);
}

/** stream_options.include_usage 的严格拒绝（原引擎 rejectsStreamUsage，口径不变）。 */
export function isStrictStreamUsageRejection(detail: string): boolean {
  return isStrictFieldRejection(detail, ['stream_options', 'stream_options.include_usage', 'include_usage']);
}

/** 工具调用的严格拒绝：param 点名 tools，或整句明说工具/函数调用不受支持。
 * 单独拒绝 tool_choice 或其它参数错误不能把接口误记 7 天不用工具。 */
export function isStrictToolRejection(detail: string): boolean {
  if (isStrictFieldRejection(detail, ['tools'])) return true;
  let message = String(detail || '').trim();
  if (message.startsWith('{')) {
    try {
      const data = JSON.parse(message);
      const err = data.error ?? data;
      if (err.param != null) return false; // param 点名别的字段，上面已判过 tools
      message = typeof err === 'string' ? err : String(err.message ?? '');
    } catch { return false; }
  }
  const text = message.trim().replace(/['"`]/g, '').replace(/\.$/, '');
  return /^(?:tool use|tool calling|function calling|tools?) (?:is |are )?(?:not supported|unsupported)(?: by .+)?$/i.test(text)
    || /^(?:this )?(?:model|api|endpoint|provider) does not support (?:tool use|tool calling|function calling|tools?)$/i.test(text)
    || /^does not support (?:tool use|tool calling|function calling|tools?)$/i.test(text);
}
