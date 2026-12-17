/** 玩家原文的保守投影；推断不是授权。 */
export type Provenance = '明确' | '推断' | '未知';
export interface IntentValue { value: string; provenance: Exclude<Provenance, '未知'>; quote: string }
export interface IntentField { provenance: Provenance; values: IntentValue[] }
export const intentKeys = ['actor', 'objective', 'target', 'method', 'resources', 'constraints', 'timing', 'riskTolerance', 'contingency'] as const;
export type IntentKey = typeof intentKeys[number];
export type IntentCandidate = { original: string } & Record<IntentKey, IntentField>;

const empty = (): IntentField => ({ provenance: '未知', values: [] });
/** 只识别有明确语法线索的片段；未匹配并不代表没有限制。 */
export function parseIntent(original: string): IntentCandidate {
  const result = { original } as IntentCandidate;
  for (const key of intentKeys) result[key] = empty();
  const add = (key: IntentKey, value: string, quote: string, provenance: '明确' | '推断' = '明确') => {
    if (!value.trim() || !quote || !original.includes(quote)) return;
    const field = result[key];
    field.values.push({ value: value.trim(), quote, provenance });
    field.provenance = field.values.some(v => v.provenance === '明确') ? '明确' : '推断';
  };
  const patterns: Partial<Record<IntentKey, RegExp>> = {
    actor: /(?:让|委托)([^，。；！？]+?)(?:去|来|帮我)/g,
    objective: /(?:我想|我要|打算|希望|目标是)([^，。；！？]+)/g,
    target: /(?:调查|打听|寻找|拜访|购买|询问)([^，。；！？\s]+)/g,
    method: /(?:通过|用|采用)([^，。；！？]+?)(?:的方法|的方式)/g,
    resources: /(?:预算|花费|使用资金)(?:是|为|不超过|最多)?[^，。；！？]+/g,
    constraints: /(?:不要|不能|不得|禁止|先别|尽量不)[^，。；！？]+/g,
    timing: /(?:每月|每天|每年)(?:确认|暂停|询问)|(?:三年|一年|一个月|三天)(?:内|后)?/g,
    riskTolerance: /(?:风险(?:上限|承受范围|承受能力)(?:是|为)?|只接受)[^，。；！？]+/g,
    contingency: /(?:如果|若|一旦)[^，。；！？]+(?:就|则|先)[^，。；！？]+/g,
  };
  for (const key of intentKeys) {
    const pattern = patterns[key];
    if (!pattern) continue;
    for (const match of original.matchAll(pattern)) add(key, match[1] ?? match[0], match[0]);
  }
  if (!result.actor.values.length && /(?:我|本人)/.test(original)) {
    const quote = original.match(/我|本人/)![0];
    add('actor', '当前玩家角色', quote, '推断');
  }
  return result;
}

export type ActionLevel = 'A0' | 'A1' | 'A2' | 'A3';
export type ResponseLevel = 'C0' | 'C1' | 'C2' | 'C3';
/** 两个标签独立记录，不存在 A/C 自动转换；范围与时效由调用方提供可信证据。 */
export interface AuthorizationRecord {
  id: string; source: string; actionLevel: ActionLevel; responseLevel: ResponseLevel;
  status: 'active' | 'revoked' | 'expired';
}
export function authorizationViews(record: AuthorizationRecord) {
  return { action: { recordId: record.id, level: record.actionLevel }, response: { recordId: record.id, level: record.responseLevel } };
}
export interface AuthorizationCheck {
  explicitRequest: boolean; withinScope: boolean; constraintsSatisfied: boolean;
  validContext: boolean; majorDecision: boolean; explicitMajorApproval: boolean;
}
/** 这些布尔值必须由可信证据建立，未知一律传 false。C3 本身不授予权限。 */
export function isAuthorized(record: AuthorizationRecord, check: AuthorizationCheck): boolean {
  return record.status === 'active' && !!record.source.trim() && check.explicitRequest && check.withinScope
    && check.constraintsSatisfied && check.validContext && (!check.majorDecision || check.explicitMajorApproval);
}

export type StopReason = '重大不可逆行动' | '关键意图缺失' | '实质取舍未决' | '时间控制点到达';
export interface Stop { reason: StopReason; missing: string[]; question: string }
export interface StopContext {
  intent: IntentCandidate; requiredFields: IntentKey[];
  majorIrreversibleDecision: boolean; explicitMajorApproval: boolean;
  unresolvedTradeoff: boolean; timeControlReached: boolean;
}
/** 返回所有已知停点，不选择玩家的下一步。 */
export function evaluateStops(ctx: StopContext): Stop[] {
  const stops: Stop[] = [];
  if (ctx.majorIrreversibleDecision && !ctx.explicitMajorApproval) stops.push({ reason: '重大不可逆行动', missing: ['玩家明确授权'], question: '是否授权进行这一重大不可逆行动？' });
  const missing = ctx.requiredFields.filter(key => ctx.intent[key].provenance === '未知');
  if (missing.length) stops.push({ reason: '关键意图缺失', missing, question: `请说明：${missing.join('、')}。` });
  if (ctx.unresolvedTradeoff) stops.push({ reason: '实质取舍未决', missing: ['玩家对取舍的决定'], question: '你希望如何取舍？' });
  if (ctx.timeControlReached) stops.push({ reason: '时间控制点到达', missing: ['玩家后续指示'], question: '已到你设定的时间控制点，接下来如何进行？' });
  return stops;
}

export interface Affordance<T> { option: T; evidence: 'known' | 'unknown'; possible: boolean; permitted: boolean }
/** 只筛选输入候选，不创建选项；未知可能性须保留为调查方向而非可执行承诺。 */
export function availableOptions<T>(realBranch: boolean, candidates: Affordance<T>[]): Affordance<T>[] {
  if (!realBranch) return [];
  return candidates.filter(candidate => candidate.possible && candidate.permitted);
}
