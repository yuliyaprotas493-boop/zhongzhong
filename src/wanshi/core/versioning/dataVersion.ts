// C16 独立数据版本：数据 schema 版本与应用版本彻底分开。
// 本文件不读取 APP_VERSION（text/versionNotes.ts），也不把应用版本当数据版本。
// 缺版本号按“未标注版本”处理，绝不默认当成最新；全部是纯函数，不写存储、不改输入。

export interface DataVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

export type VersionParse =
  | { readonly status: 'ok'; readonly version: DataVersion; readonly raw: string }
  | { readonly status: 'unversioned'; readonly reason: string }
  | { readonly status: 'invalid'; readonly reason: string; readonly raw: unknown };

export const DATA_VERSION_FIELD = 'dataVersion';

const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function isDataVersion(value: unknown): value is DataVersion {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (['major', 'minor', 'patch'] as const).every(
    key => typeof candidate[key] === 'number' && Number.isSafeInteger(candidate[key]) && (candidate[key] as number) >= 0,
  );
}

export function formatDataVersion(version: DataVersion): string {
  if (!isDataVersion(version)) throw new Error('Invalid data version');
  return `${version.major}.${version.minor}.${version.patch}`;
}

/**
 * 解析数据版本。缺省/空白是明确的“未标注”，与合法版本、非法版本三态分开：
 * 未标注不是 0.0.0，也不是最新版。
 */
export function parseDataVersion(input: unknown): VersionParse {
  if (input === undefined || input === null) {
    return { status: 'unversioned', reason: 'dataVersion is missing; unversioned is not the latest version' };
  }
  if (isDataVersion(input)) {
    return { status: 'ok', version: { ...input }, raw: formatDataVersion(input) };
  }
  if (typeof input !== 'string') {
    return { status: 'invalid', reason: 'dataVersion must be a "major.minor.patch" string or object', raw: input };
  }
  const raw = input.trim();
  if (!raw) return { status: 'unversioned', reason: 'dataVersion is blank; unversioned is not the latest version' };
  const match = VERSION_PATTERN.exec(raw);
  if (!match) return { status: 'invalid', reason: `"${raw}" is not a canonical major.minor.patch version`, raw: input };
  const parts = [Number(match[1]), Number(match[2]), Number(match[3])] as const;
  if (!parts.every(part => Number.isSafeInteger(part))) {
    return { status: 'invalid', reason: 'version component exceeds the exact integer range', raw: input };
  }
  return { status: 'ok', version: { major: parts[0], minor: parts[1], patch: parts[2] }, raw };
}

/** 只比较已解析版本；返回 -1 / 0 / 1。 */
export function compareDataVersions(a: DataVersion, b: DataVersion): -1 | 0 | 1 {
  if (!isDataVersion(a) || !isDataVersion(b)) throw new Error('Invalid data version');
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (a[key] < b[key]) return -1;
    if (a[key] > b[key]) return 1;
  }
  return 0;
}

/** 一条升级边：从 from 版本到 to 版本，apply 必须是纯函数。 */
export interface MigrationStep {
  readonly from: string;
  readonly to: string;
  readonly apply: (value: unknown) => unknown;
  readonly note?: string;
}

export type UpgradePlan =
  | { readonly ok: true; readonly from: DataVersion; readonly to: DataVersion; readonly steps: readonly MigrationStep[] }
  | { readonly ok: false; readonly reason: 'unversioned' | 'invalid' | 'newer' | 'no-path'; readonly detail: string };

/**
 * 规划升级路径：只走向前的版本边，按目标版本升序确定性地找第一条路径。
 * 缺版本、非法版本、目标更旧、表里没路都明确失败；有环也因已访问集合而终止。
 */
export function planUpgrade(fromRaw: unknown, toRaw: unknown, steps: readonly MigrationStep[] = []): UpgradePlan {
  const target = parseDataVersion(toRaw);
  if (target.status !== 'ok') {
    return { ok: false, reason: target.status === 'unversioned' ? 'unversioned' : 'invalid', detail: 'target version: ' + target.reason };
  }
  const source = parseDataVersion(fromRaw);
  if (source.status !== 'ok') {
    return { ok: false, reason: source.status === 'unversioned' ? 'unversioned' : 'invalid', detail: 'source version: ' + source.reason };
  }
  const order = compareDataVersions(source.version, target.version);
  if (order === 0) return { ok: true, from: source.version, to: target.version, steps: [] };
  if (order > 0) {
    return { ok: false, reason: 'newer', detail: `source ${source.raw} is newer than target ${target.raw}; downgrade is not a migration` };
  }

  const edges = new Map<string, MigrationStep[]>();
  for (const step of steps) {
    const from = parseDataVersion(step.from);
    const to = parseDataVersion(step.to);
    if (from.status !== 'ok' || to.status !== 'ok') continue;
    if (compareDataVersions(from.version, to.version) >= 0) continue;
    const list = edges.get(from.raw) ?? [];
    list.push(step);
    edges.set(from.raw, list);
  }

  const visited = new Set<string>([source.raw]);
  const queue: { at: string; path: MigrationStep[] }[] = [{ at: source.raw, path: [] }];
  while (queue.length) {
    const current = queue.shift()!;
    const next = [...(edges.get(current.at) ?? [])].sort((a, b) => {
      const av = parseDataVersion(a.to);
      const bv = parseDataVersion(b.to);
      return av.status === 'ok' && bv.status === 'ok' ? compareDataVersions(av.version, bv.version) : 0;
    });
    for (const step of next) {
      const to = parseDataVersion(step.to);
      if (to.status !== 'ok' || visited.has(to.raw)) continue;
      const path = [...current.path, step];
      if (to.raw === target.raw) return { ok: true, from: source.version, to: target.version, steps: path };
      visited.add(to.raw);
      queue.push({ at: to.raw, path });
    }
  }
  return { ok: false, reason: 'no-path', detail: `no forward migration path from ${source.raw} to ${target.raw}` };
}

export type UpgradeRun =
  | { readonly ok: true; readonly value: unknown; readonly applied: readonly string[] }
  | { readonly ok: false; readonly reason: string; readonly failedStep: string | null; readonly value: unknown };

/** 顺序执行升级；任一步失败就返回原始值，绝不返回半迁移结果。 */
export function applyUpgrade(value: unknown, plan: UpgradePlan): UpgradeRun {
  if (!plan.ok) return { ok: false, reason: `${plan.reason}: ${plan.detail}`, failedStep: null, value };
  let current = value;
  const applied: string[] = [];
  for (const step of plan.steps) {
    try {
      current = step.apply(current);
      applied.push(`${step.from}->${step.to}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, reason: `migration step failed: ${message}`, failedStep: `${step.from}->${step.to}`, value };
    }
  }
  return { ok: true, value: current, applied };
}

export type Compatibility =
  | { readonly status: 'readable'; readonly version: DataVersion }
  | { readonly status: 'migratable'; readonly from: DataVersion; readonly to: DataVersion; readonly plan: Extract<UpgradePlan, { ok: true }> }
  | { readonly status: 'reject'; readonly reason: 'newer' | 'no-path' | 'invalid'; readonly detail: string }
  | { readonly status: 'unversioned'; readonly reason: string };

/**
 * 兼容判定：同版本可读；旧版本且有升级路径可迁移；更新版本、非法版本、旧版本无路径都拒绝。
 * 缺版本单独返回 unversioned，既不当作可读，也不当作最新。
 */
export function assessCompatibility(rawVersion: unknown, currentVersion: unknown, steps: readonly MigrationStep[] = []): Compatibility {
  const current = parseDataVersion(currentVersion);
  if (current.status !== 'ok') throw new Error('Current data version is not a valid version');
  const record = parseDataVersion(rawVersion);
  if (record.status === 'unversioned') return { status: 'unversioned', reason: record.reason };
  if (record.status === 'invalid') return { status: 'reject', reason: 'invalid', detail: record.reason };
  const order = compareDataVersions(record.version, current.version);
  if (order === 0) return { status: 'readable', version: record.version };
  if (order > 0) {
    return { status: 'reject', reason: 'newer', detail: `record ${record.raw} is newer than supported ${current.raw}` };
  }
  const plan = planUpgrade(record.raw, current.raw, steps);
  if (plan.ok) return { status: 'migratable', from: record.version, to: current.version, plan };
  return { status: 'reject', reason: 'no-path', detail: plan.detail };
}

/** 读一条记录自己的 dataVersion；记录不是对象或没写版本时明确返回未标注。 */
export function readRecordDataVersion(record: unknown): VersionParse {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { status: 'unversioned', reason: 'record is not an object; no independent dataVersion' };
  }
  return parseDataVersion((record as Record<string, unknown>)[DATA_VERSION_FIELD]);
}

/** 给记录打上独立数据版本（返回新对象，不改原记录）。 */
export function tagRecordDataVersion<T extends object>(record: T, version: DataVersion | string): T & { dataVersion: string } {
  const parsed = parseDataVersion(version);
  if (parsed.status !== 'ok') throw new Error('Cannot tag a record with an invalid data version');
  return { ...record, [DATA_VERSION_FIELD]: parsed.raw };
}
