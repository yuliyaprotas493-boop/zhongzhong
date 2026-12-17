// [实验副本] 绽的 creationCore.ts 原样复制，未改签名与语义。
// 来源：~/workspace/goals/second-chance/work/creation-core-20261211/creation-core/creationCore.ts
// 只用于第二阶段最小架构实验；生产代码不得 import 本目录。
/** 创角业务契约核心。无 UI、无模型调用、无存档写入、无第二套解析器。 */
export interface CreationPromptInput {
  fields: readonly string[];
  genreRules: string;
  /** 当前工作副本权威 CREATION_RULES 原文，不能用旧版替代。 */
  protocol: string;
  identityDraw?: string;
  openingDraws?: readonly string[];
  /** 已有程序抽定身份的原字段名；不由模型重命名。 */
  identityField?: string;
  /** 当前题材/玩法必要的已有创角上下文；只传可信宿主数据，不传人生轮输出合同。 */
  existingFacts?: string;
  /** 现有 GenUI 能力目录中创角实际需要的部分；若协议已自足则省略。 */
  componentGuide?: string;
}

function requiredFields(fields: readonly string[]): string[] {
  if (!fields.length || fields.some(f => typeof f !== 'string' || !f.trim() || f !== f.trim()) || new Set(fields).size !== fields.length) {
    throw new Error('创角契约字段为空、非法或重复');
  }
  return [...fields];
}

/** 在 requestContext 的所有实验分支之前调用。只负责创角表单生成轮。 */
export function creationRequired(input: CreationPromptInput): Record<string, string> {
  const fields = requiredFields(input.fields);
  if (!input.protocol.trim()) throw new Error('缺少当前创角输出协议');
  return {
    contract: '本轮仅生成角色创建交互，不开始人生正文，不替玩家确认未选择的角色字段。按照下面的创角协议一次提供全部必需字段与提交入口。',
    genreRules: input.genreRules,
    creationFacts: JSON.stringify({ fields, identityField: input.identityField ?? null, identityDraw: input.identityDraw ?? null, openingDraws: input.openingDraws ?? [] }),
    existingCreationFacts: input.existingFacts ?? '',
    creation: input.protocol,
    creationComponents: input.componentGuide ?? '',
  };
}

/** 在最终请求发送边界使用，检查实际 system 消息，不接受仅检查模板文件。 */
export function assertCreationRequest(systemText: string, required: Readonly<Record<string, string>>): void {
  if (!required.creation?.trim()) throw new Error('创角协议未注册');
  for (const [key, text] of Object.entries(required)) {
    if (text && !systemText.includes(text)) throw new Error(`创角必需段未进入最终请求: ${key}`);
  }
}

/** 使用实际 JSON.stringify 后、fetch 前的请求体。当前项目使用 messages 协议。 */
export function assertCreationPayload(payloadBody: string, required: Readonly<Record<string, string>>): void {
  const body: unknown = JSON.parse(payloadBody);
  if (!body || typeof body !== 'object' || !('messages' in body) || !Array.isArray(body.messages)) throw new Error('请求缺少 messages');
  const system = body.messages[0];
  if (system?.role !== 'system' || typeof system.content !== 'string') throw new Error('请求缺少首条 system 消息');
  assertCreationRequest(system.content, required);
}

/** 只能由现有解析/校验/绑定运行时投影生成；绝不能直接反序列化模型自报的对象。 */
export interface ValidatedControl {
  nodeId: string;
  field: string;
  draftId: string;
  /** 现有注册表和绑定校验已经证明是可编辑该字段的控件。 */
  editable: boolean;
}
export interface ValidatedSubmit {
  nodeId: string;
  draftId: string;
  /** 由宿主解析实际 action handler 得出，不采用模型自行声称的 action。 */
  route: 'creation.submit' | 'other';
  usable: boolean;
}
export interface CreationScope {
  saveId: string;
  branchId?: string;
  turnId: string;
  generationId: string;
  draftId: string;
}
export interface CreationContract {
  scope: CreationScope;
  fields: readonly string[];
}
export interface CreationEvidence {
  scope: CreationScope;
  controls: readonly ValidatedControl[];
  submits: readonly ValidatedSubmit[];
}
function sameScope(a: CreationScope, b: CreationScope): boolean {
  return a.saveId === b.saveId && a.branchId === b.branchId && a.turnId === b.turnId && a.generationId === b.generationId && a.draftId === b.draftId;
}
export interface CreationCoverage {
  covered: string[];
  missing: string[];
  hasSubmit: boolean;
  complete: boolean;
}
/** 无组件数量判断；仅检查经过现有系统校验的有效字段绑定与提交路径。 */
export function inspectCreation(contract: CreationContract, evidence: CreationEvidence): CreationCoverage {
  const fields = requiredFields(contract.fields);
  if (!sameScope(contract.scope, evidence.scope)) throw new Error('过期或跨存档的创角交互');
  const draftId = contract.scope.draftId;
  const bindings = new Set(evidence.controls.filter(c => c.editable && c.draftId === draftId).map(c => c.field));
  const covered = fields.filter(f => bindings.has(f));
  const missing = fields.filter(f => !bindings.has(f));
  const hasSubmit = evidence.submits.some(s => s.usable && s.route === 'creation.submit' && s.draftId === draftId);
  return { covered, missing, hasSubmit, complete: missing.length === 0 && hasSubmit };
}

/** 只给出现有 CreationForm/creationPlan 的恢复参数，不创建另一套表单。 */
export function creationRecovery(coverage: CreationCoverage): { fields: string[]; addSubmit: boolean } | null {
  return coverage.complete ? null : { fields: [...coverage.missing], addSubmit: !coverage.hasSubmit };
}

export type FieldValidator = (field: string, value: unknown) => { ok: true; value: string } | { ok: false; reason: string };
export type SubmissionCheck = { ok: true; answers: Record<string, string> } | { ok: false; errors: string[] };

/** 正式提交前，读取宿主共享草稿而非模型输出。字段规则调用现有 creationRegistry/提交校验。 */
export function validateCreationSubmission(contract: CreationContract, activeScope: CreationScope, draft: Readonly<Record<string, unknown>>, validate: FieldValidator): SubmissionCheck {
  if (!sameScope(contract.scope, activeScope)) return { ok: false, errors: ['创角会话已过期'] };
  const fields = requiredFields(contract.fields);
  const allowed = new Set(fields);
  const errors: string[] = [];
  const answers: Record<string, string> = Object.create(null);
  for (const key of Object.keys(draft)) if (!allowed.has(key)) errors.push(`未授权字段：${key}`);
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(draft, field)) { errors.push(`缺少字段：${field}`); continue; }
    const result = validate(field, draft[field]);
    if (!result.ok) { errors.push(`${field}：${result.reason}`); continue; }
    if (typeof result.value !== 'string' || !result.value.trim()) { errors.push(`${field}：空值`); continue; }
    answers[field] = result.value;
  }
  return errors.length ? { ok: false, errors } : { ok: true, answers };
}

/** 原始协议合规与恢复结果不能合并；实际可操作性仍须真实浏览器验收。 */
export function creationAudit(request: 'present' | 'missing' | 'unknown', protocol: 'valid' | 'invalid' | 'unknown', original: CreationCoverage, final: CreationCoverage, recoveryAttempted: boolean) {
  return {
    request,
    modelProtocol: request === 'present' ? protocol : 'not-assessable' as const,
    originalCoverage: original,
    finalCoverage: final,
    recoveryAttempted,
    recoverySucceeded: recoveryAttempted && final.complete,
    interactionPlanComplete: final.complete,
  };
}
