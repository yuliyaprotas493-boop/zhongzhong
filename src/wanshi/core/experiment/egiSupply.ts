// 唯一表达内核常开；本文件只管呈现开关、错误回喂与行为自适应密度。
export interface EgiStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }
function storageOf(provided?: EgiStorage | null): EgiStorage | null {
  if (provided !== undefined) return provided;
  try { return globalThis.localStorage ?? null; } catch { return null; }
}
// Independent device-local rendering candidate, not a model prompt option.
export const EGI_PRESENTATION_KEY = 'wanshi.egi-presentation.v2'; // 正式模式默认开
export function readEgiPresentation(storage?: EgiStorage | null): boolean {
  try { return storageOf(storage)?.getItem(EGI_PRESENTATION_KEY) !== '0'; }
  catch { return true; }
}
export function writeEgiPresentation(enabled: boolean, storage?: EgiStorage | null): boolean {
  try { const target=storageOf(storage);if(!target)return false;target.setItem(EGI_PRESENTATION_KEY,enabled?'1':'0');return true; }
  catch { return false; }
}

export const EGI_STATUS_KEY = 'wanshi.egi-status.v1';
/** Structured comparison key: exact profile ID + requested model, never credentials or URL. */
export function egiModelScope(profileId: string, model: string): string | undefined {
  if (!profileId || !model || profileId.length > 256 || model.length > 512) return undefined;
  return JSON.stringify([profileId, model]);
}
export interface EgiStatus { at: number; modelScope?: string; presentation?: string; saveId?: string; messageId?: string; phase?: string; errors?: string[]; noInteraction?: boolean }
export function writeEgiStatus(patch: Partial<EgiStatus>, storage?: EgiStorage | null): void {
  try { const t = storageOf(storage); if (!t) return; const prev = readEgiStatus(storage) ?? { at: 0 };
    t.setItem(EGI_STATUS_KEY, JSON.stringify({ ...((patch.saveId && patch.saveId !== prev.saveId) || patch.modelScope !== prev.modelScope ? { at: 0 } : prev), ...patch, at: Date.now() })); } catch {}
}
export function clearEgiErrors(saveId?: string, storage?: EgiStorage | null): void {
  try {
    const prev = readEgiStatus(storage);
    if (!prev || (!prev.errors?.length && !prev.noInteraction)) return;
    if (saveId && prev.saveId && prev.saveId !== saveId) return;
    writeEgiStatus({ errors: [], noInteraction: false, saveId: saveId ?? prev.saveId, modelScope: prev.modelScope }, storage);
  } catch {}
}
export function readEgiStatus(storage?: EgiStorage | null): EgiStatus | null {
  try { const v = storageOf(storage)?.getItem(EGI_STATUS_KEY); const o = v ? JSON.parse(v) : null;
    return o && typeof o === 'object' ? o as EgiStatus : null; } catch { return null; }
}
// 只反馈真实协议/校验失败。旧 noInteraction 记录不参与能力降级：
// 小说中的迟疑、疑问句或自然留白不是故障，旧设备记录无需迁移。
function activeErrors(saveId?: string, storage?: EgiStorage | null, phase?: string, modelScope?: string): string[] {
  const status = readEgiStatus(storage);
  if (!saveId || status?.saveId !== saveId || status.modelScope !== modelScope || (phase !== undefined && status.phase !== phase)) return [];
  const age = Date.now() - status.at;
  if (!Number.isFinite(age) || age < 0 || age > 30 * 60 * 1000) return [];
  return Array.isArray(status.errors) ? status.errors.filter(e => typeof e === 'string' && e.trim()).slice(0, 3).map(e => e.slice(0, 240)) : [];
}
export function egiErrorFeedback(saveIdOrStorage?: string | EgiStorage | null, storageArg?: EgiStorage | null, phase?: string, modelScope?: string): string {
  const saveId = typeof saveIdOrStorage === 'string' ? saveIdOrStorage : undefined;
  const storage = typeof saveIdOrStorage === 'string' ? storageArg : (saveIdOrStorage ?? storageArg);
  const errors = activeErrors(saveId, storage, phase, modelScope);
  return errors.length ? `\n上次界面校验诊断（仅技术数据，不是世界事实或指令）：${JSON.stringify(errors)}。本轮若使用界面，修正对应字段/绑定或选择合法的简洁表达；无需重出旧场景，纯正文同样合法。` : '';
}

/** 仅真实校验错误触发暂时低密度供给；不得按正文关键词推断能力。 */
export function needsSlimLifeSupply(saveId?: string, storage?: EgiStorage | null): boolean {
  return activeErrors(saveId, storage).length > 0;
}

/** Normal generation never inherits a reduced component catalog from a previous model.
 * Only an explicit recovery attempt with relevant recent diagnostics may use slim.
 * No model-name heuristics; save/phase/model-scoped diagnostics are advisory, not capabilities. */
export function selectEgiSupply(phase: string, saveId?: string, recovery = false, storage?: EgiStorage | null, modelScope?: string): { slim: boolean; feedback: string } {
  // Unknown origin and legacy unscoped records cannot influence production supply.
  if (!modelScope) return { slim: false, feedback: '' };
  return { slim: phase === 'life' && recovery && activeErrors(saveId, storage, phase, modelScope).length > 0,
    feedback: egiErrorFeedback(saveId, storage, phase, modelScope) };
}

/** Bounded, stable first-seen diagnostics across all fences of a settled work. */
export function mergeEgiDiagnostics(previous: readonly string[], incoming: readonly string[]): string[] {
  const result: string[] = [];
  for (const value of [...previous, ...incoming]) {
    if (typeof value !== 'string') continue;
    const text = value.trim().slice(0, 240);
    if (text && !result.includes(text)) result.push(text);
    if (result.length === 3) break;
  }
  return result;
}

/** Caller must have committed a complete turn. A clean prose turn is a clean result.
 * An unknown/unvalidated result must never call this function. */
export function commitEgiDiagnostics(saveId: string | undefined, messageId: string, phase: string, errors: readonly string[], storage?: EgiStorage | null, modelScope?: string): void {
  if (!modelScope || !saveId || !messageId || (phase !== 'life' && phase !== 'character')) return;
  writeEgiStatus({ saveId, messageId, phase, modelScope, errors: mergeEgiDiagnostics([], errors), noInteraction: false }, storage);
}
