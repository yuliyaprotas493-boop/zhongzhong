import { readNarrativeBlocks } from '../protocol/parser';
import { DIRECTOR_AUDIT_MODE_KEY, DIRECTOR_LOG_KEY } from '../text/storageKeys';
import type { GameBlock } from '../types';
import { checkDirectorCompliance, completeDirectorChecks, directorHardCheckIds, type DirectorComplianceInput } from './directorCompliance';
import { cappedExcerpt, omittedNote, windowExcerpt } from './mind/omittedNote';
import { trimEntriesToByteCap } from './storageResilience';
import type { TurnAuditContext } from './engine';

type DirectorLogEntry = {
  time: string;
  turnId: string;
  promptHash?: string;
  contractVersion?: string;
  model?: string;
  temperature?: number | null;
  /** 批 C（v1.3.59）：本轮发给模型的工具集快照；按轮次重建模型、温度、工具清单用。 */
  tools?: readonly string[];
  excerpts: string[];
  /** REPORT-259：本条写入前已被保留帽裁掉的旧条目累计数；无裁剪不带字段。 */
  trimmedBefore?: number;
  checks: ReturnType<typeof checkDirectorCompliance>;
  wouldBlock: boolean;
  usage?: TurnAuditContext['usage'];
  toolDenials?: TurnAuditContext['toolDenials'];
};

type DirectorAuditInput = {
  turnId: string;
  raw: string;
  blocks: readonly GameBlock[] | null;
  audit?: TurnAuditContext;
  properNames?: () => readonly string[];
  previousChoices?: readonly string[];
  characterCores?: () => DirectorComplianceInput['characterCores'];
  /** v1.3.104：轮次种类，透传给 checkDirectorCompliance（见 DirectorComplianceInput.roundKind）。 */
  roundKind?: DirectorComplianceInput['roundKind'];
  creationCoverage?: { complete: boolean; missing: readonly string[]; errors: readonly string[] };
};

const logLimit = 50;
/** 导演日志总字节帽：条数帽之外再加字节帽，单条再大也不挤配额。 */
export const DIRECTOR_LOG_BYTE_CAP = 256 * 1024;
type LogStorage = Pick<Storage, 'getItem'>;
type LogCheck = DirectorLogEntry['checks'][number];
type StoredLogEntry = Pick<DirectorLogEntry, 'time' | 'turnId' | 'checks' | 'contractVersion' | 'model' | 'temperature' | 'tools' | 'trimmedBefore'> & { wouldBlock?: boolean };

// REPORT-259：保留帽裁掉的旧条目累计数挂最新条目 trimmedBefore 落档，
// 总览明说；恰帽无新字段、旧档缺省不猜数，坏计数按 0。
function trimmedBeforeOf(value: unknown): number {
  const n = (value as Partial<DirectorLogEntry> | null)?.trimmedBefore;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : 0;
}

function readDirectorLog(storage: LogStorage): { entries: unknown[]; trimmed: number } {
  const saved = storage.getItem(DIRECTOR_LOG_KEY);
  let previous: unknown;
  try { previous = saved === null ? [] : JSON.parse(saved); } catch { return { entries: [], trimmed: 0 }; }
  if (!Array.isArray(previous)) return { entries: [], trimmed: 0 };
  const recorded = previous.reduce((max, item) => Math.max(max, trimmedBeforeOf(item)), 0);
  return { entries: previous, trimmed: Math.max(recorded, previous.length - logLimit, 0) };
}

function isLogCheck(value: unknown): value is LogCheck {
  const check = value as Partial<LogCheck> | null;
  return !!check && typeof check.id === 'string' && typeof check.name === 'string'
    && typeof check.reason === 'string' && (check.status === 'passed' || check.status === 'failed' || check.status === 'incomplete');
}

function isStoredLogEntry(value: unknown): value is StoredLogEntry {
  const entry = value as Partial<StoredLogEntry> | null;
  return !!entry && typeof entry.time === 'string' && typeof entry.turnId === 'string'
    && Array.isArray(entry.checks) && entry.checks.every(isLogCheck);
}

function wouldBlockFor(checks: readonly LogCheck[]): boolean {
  return checks.some(check => (directorHardCheckIds.includes(check.id) || check.id === 'creation-interaction') && check.status !== 'passed');
}

export function readDirectorAuditOverview(storage?: LogStorage) {
  let recent: StoredLogEntry[] = [];
  let trimmed = 0;
  try {
    const log = readDirectorLog(storage ?? localStorage);
    trimmed = log.trimmed;
    recent = log.entries.slice(-logLimit).filter(isStoredLogEntry);
  } catch {}
  let passed = 0;
  let wouldBlockCount = 0;
  const issues = [];
  const entries = [];
  for (const entry of recent.reverse()) {
    const wouldBlock = typeof entry.wouldBlock === 'boolean' ? entry.wouldBlock : wouldBlockFor(entry.checks);
    if (wouldBlock) wouldBlockCount++;
    const checks = entry.checks.map(check => check.id === 'character-consistency' && check.status === 'failed'
      ? { id: check.id, name: check.name, status: check.status, reason: '已记录人物一致性疑点' } : check);
    const outstanding = checks.filter(check => check.status !== 'passed');
    const isPassed = !wouldBlock && !outstanding.length
      && directorHardCheckIds.every(id => id === 'option-repeat' || entry.checks.some(check => check.id === id));
    const status = isPassed ? '通过'
      : outstanding.some(check => (directorHardCheckIds.includes(check.id) || check.id === 'creation-interaction') && check.status === 'failed') ? '违规' : '待处理';
    if (isPassed) passed++;
    else issues.push({ time: entry.time, turnId: entry.turnId, wouldBlock, status, checks: outstanding });
    entries.push({ time: entry.time, turnId: entry.turnId, wouldBlock, status,
      contractVersion: entry.contractVersion, model: entry.model, temperature: entry.temperature,
      tools: entry.tools ? [...entry.tools] : undefined,
      checks });
  }
  return { total: recent.length, passed, wouldBlockCount, issues, entries,
    ...(trimmed > 0 ? { trimmed } : {}) };
}

function hashPrompt(prompt: string): string {
  let hash = 5381;
  for (let index = 0; index < prompt.length; index++) hash = Math.imul(hash, 33) ^ prompt.charCodeAt(index);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function auditDirectorTurn(
  { turnId, raw, blocks, audit, properNames, previousChoices, characterCores, roundKind, creationCoverage }: DirectorAuditInput,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
): void {
  let target: Pick<Storage, 'getItem' | 'setItem'>;
  try {
    target = storage ?? localStorage;
    if (target.getItem(DIRECTOR_AUDIT_MODE_KEY) === 'off') return;
  } catch { return; }
  const entry: DirectorLogEntry = { time: new Date().toISOString(), turnId, excerpts: [], checks: [], wouldBlock: false };
  try {
    if (audit) {
      entry.promptHash = hashPrompt(audit.systemPrompt);
      entry.contractVersion = audit.contractVersion;
      entry.model = audit.model;
      entry.temperature = audit.temperature;
      if (audit.tools) entry.tools = [...audit.tools];
      if (audit.usage) entry.usage = audit.usage;
      if (audit.toolDenials?.length) entry.toolDenials = audit.toolDenials;
    }
    const narrative = blocks ? readNarrativeBlocks(raw) : null;
    const names = properNames?.() ?? [];
    entry.checks = checkDirectorCompliance({ raw, narrative, blocks: blocks ?? [], properNames: names, previousChoices,
      characterCores: characterCores?.(), roundKind });
    if (roundKind === 'creation') {
      entry.checks.push({ id: 'creation-interaction', name: '模型创角交互覆盖', status: creationCoverage?.complete ? 'passed' : 'failed', reason: creationCoverage?.complete ? '已校验的单树覆盖本局字段与提交' : [...(creationCoverage?.errors ?? ['无创角覆盖证据']), ...(creationCoverage?.missing ?? []).map(field => `缺少${field}`)].join('；') });
      entry.checks.push({ id: 'creation-recovery', name: '宿主恢复状态', status: creationCoverage?.complete ? 'passed' : 'incomplete', reason: creationCoverage?.complete ? '无需恢复（并非提交成功证明）' : '需要宿主恢复表单；实际可用性须通过浏览器填写与提交验证' });
    }

    // REPORT-258：摘录窗外字数与超帽摘录条数都明说，不静默截断。
    const excerpts: string[] = [];
    let excerptsOmitted = 0;
    const pushExcerpt = (excerpt: string) => {
      if (excerpts.length < 3) excerpts.push(excerpt);
      else excerptsOmitted++;
    };
    if (entry.checks.some(check => check.id === 'prose-forbidden' && check.status === 'failed')) {
      const exemptNames = names.filter(name => name !== '主角' && name.includes('主角'))
        .sort((left, right) => right.length - left.length);
      for (const block of narrative ?? []) {
        if (block.kind !== 'prose') continue;
        for (const line of block.text.split('\n')) {
          const visible = line.replace(/\{([^{}|]+)\|[^{}]+\}/gu, '$1');
          const prose = exemptNames.reduce((text, name) => text.split(name).join('…'), visible);
          const index = prose.indexOf('主角');
          if (index !== -1) pushExcerpt(windowExcerpt(prose, index - 40, index + 42));
        }
      }
    } else if (entry.checks.some(check => check.id === 'parse' && check.status === 'incomplete')) {
      for (const block of blocks ?? []) {
        if (block.type === 'error') pushExcerpt(cappedExcerpt(`[错误] ${block.text}`, 80));
      }
    }
    if (excerptsOmitted > 0) excerpts.push(omittedNote(excerptsOmitted));
    entry.excerpts = excerpts.filter(excerpt => !excerpt.includes(raw.trim()));
  } catch {
    entry.checks = [...completeDirectorChecks(entry.checks), { id: 'audit', name: '导演审计', status: 'failed', reason: '审计执行失败' }];
  }
  entry.wouldBlock = wouldBlockFor(entry.checks);
  try {
    const log = readDirectorLog(target);
    const kept = [...log.entries, entry];
    const dropped = Math.max(0, kept.length - logLimit);
    const byteTrim = trimEntriesToByteCap(kept.slice(dropped), DIRECTOR_LOG_BYTE_CAP);
    const trimmed = log.trimmed + Math.max(0, dropped - Math.max(0, log.entries.length - logLimit)) + byteTrim.dropped;
    if (trimmed > 0) entry.trimmedBefore = trimmed;
    target.setItem(DIRECTOR_LOG_KEY, JSON.stringify(byteTrim.kept));
  } catch {}
}
