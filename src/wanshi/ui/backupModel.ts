/** Global model preferences and the explicit hand-off for the future engine integration. */
export type ModelRef = { profileId: string; modelId: string };
export type ModelPreferences = { backupEnabled: boolean; backup: ModelRef; summary: ModelRef | null };
export const MODEL_PREFERENCES_KEY = 'wanshi.model.preferences.v1';
export const SUMMARY_TIMEOUT_MS = 60_000;
const DEFAULT_REF: ModelRef = { profileId: 'api-default-gemini', modelId: 'qwen4-35b-a3b' };
export function defaultModelPreferences(): ModelPreferences {
  return { backupEnabled: true, backup: { ...DEFAULT_REF }, summary: { ...DEFAULT_REF } };
}
function modelRef(value: unknown): ModelRef | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<ModelRef>;
  return typeof v.profileId === 'string' && !!v.profileId && typeof v.modelId === 'string' && !!v.modelId
    ? { profileId: v.profileId, modelId: v.modelId } : null;
}
export function readModelPreferences(storage: Pick<Storage, 'getItem'> = localStorage): ModelPreferences {
  const defaults = defaultModelPreferences();
  try {
    const raw = storage.getItem(MODEL_PREFERENCES_KEY);
    if (!raw) return defaults;
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object') return defaults;
    return { backupEnabled: typeof v.backupEnabled === 'boolean' ? v.backupEnabled : true,
      backup: modelRef(v.backup) ?? defaults.backup,
      summary: v.summary === null ? null : modelRef(v.summary) ?? defaults.summary };
  } catch { return defaults; }
}
export function writeModelPreferences(value: ModelPreferences, storage: Pick<Storage, 'setItem'> = localStorage): boolean {
  try { storage.setItem(MODEL_PREFERENCES_KEY, JSON.stringify(value)); return true; } catch { return false; }
}
export type ModelChoice = ModelRef & { enabled: boolean; label: string };
export function resolveModel(ref: ModelRef | null, active: ModelRef, choices: ModelChoice[]): ModelChoice | null {
  const target = ref ?? active;
  return choices.find(c => c.enabled && c.profileId === target.profileId && c.modelId === target.modelId) ?? null;
}
export type Failure = { code?: number; detail: string; kind: 'auth' | 'model' | 'exhausted' | 'timeout' | 'offline' | 'abort' | 'other'; consecutiveTimeouts?: number; hasPartialText?: boolean };
export function shouldOfferBackup(failure: Failure): boolean {
  return failure.kind === 'auth' || failure.kind === 'model' || failure.kind === 'exhausted'
    || (failure.kind === 'timeout' && (failure.consecutiveTimeouts ?? 0) >= 2);
}
/** No model is changed until confirm resolves true. Partial output defaults to preservation. */
export async function offerBackup(options: {
  failure: Failure; current: ModelChoice; backup: ModelChoice | null; enabled: boolean;
  confirm: (title: string, body: string) => Promise<boolean>;
  switchAndRetry: (target: ModelRef) => Promise<void>;
}): Promise<'unavailable' | 'cancelled' | 'partial-preserved' | 'switched'> {
  const { failure, current, backup } = options;
  if (!options.enabled || !backup || !backup.enabled || !shouldOfferBackup(failure)
    || (current.profileId === backup.profileId && current.modelId === backup.modelId)) return 'unavailable';
  const reason = [failure.code ? `HTTP ${failure.code}` : '', failure.detail].filter(Boolean).join('：');
  const body = `当前模型 ${current.label} 遇到问题（${reason}）。切换到 ${backup.label} 并重试本轮？本轮会重新生成，等待时间和费用可能不同。备用模型首字可能较慢，正文可能超过 70 秒。`;
  if (failure.hasPartialText) {
    const retry = await options.confirm('保留已生成的正文？', `${body} 已有部分正文；取消会保留正文，确认才重发本轮。`);
    if (!retry) return 'partial-preserved';
  } else if (!await options.confirm('切换备用模型？', body)) return 'cancelled';
  await options.switchAndRetry({ profileId: backup.profileId, modelId: backup.modelId });
  return 'switched';
}

/** The mounted settings component supplies the application dialog; absent host means cancel. */
let dialogHost: ((title: string, body: string) => Promise<boolean>) | null = null;
export function registerBackupDialog(host: (title: string, body: string) => Promise<boolean>): () => void {
  dialogHost = host;
  return () => { if (dialogHost === host) dialogHost = null; };
}
export function confirmBackup(title: string, body: string): Promise<boolean> {
  return dialogHost ? dialogHost(title, body) : Promise.resolve(false);
}
