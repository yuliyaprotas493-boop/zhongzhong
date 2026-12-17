/** 安全事件仅保存固定分类和结果，不记录模型输出、存档内容、工具参数或凭据。 */
export type AuditCategory = 'import' | 'model_output' | 'tool_call' | 'visibility' | 'persistence';
export type AuditOutcome = 'rejected' | 'repaired' | 'failed';
export interface AuditEvent { category: AuditCategory; outcome: AuditOutcome; at: number }

const CAPACITY = 200;
const events: AuditEvent[] = [];
// REPORT-264：环形帽裁剪累计计数。此前超 200 条 shift
// 静默丢最旧，读方只见 200 条易当全部安全事件；
// shown+trimmed=本轮记录全量，只报数不报被裁内容。
let trimmedCount = 0;

/** 本地有界内存记录；重启即清空，调用方不得传入自由文本。 */
export function recordAudit(category: AuditCategory, outcome: AuditOutcome): void {
  events.push({ category, outcome, at: Date.now() });
  if (events.length > CAPACITY) { events.shift(); trimmedCount++; }
}
export function getAuditEvents(): ReadonlyArray<Readonly<AuditEvent>> {
  return events.map(event => ({ ...event }));
}
/** 本轮已被环形帽裁掉的条数；恰帽为 0，clear 后重置。 */
export function getAuditTrimmedCount(): number { return trimmedCount; }
export function clearAuditEvents(): void { events.length = 0; trimmedCount = 0; }
