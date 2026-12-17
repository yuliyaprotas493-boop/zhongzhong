// 存量命中登记守卫（纯机制）：扫描器（实验室 grepGuard，lint 级）产出
// file+word 命中，本函数按登记清单判定——登记内放行，新增命中即 fail。
// 清单数据在 ../mind-stock-registry.json（数据文件，不进本目录，理由见
// STOCK-REGISTRY.md）；本目录零豁免，任何命中都不查清单、直接 fail。

export interface StockHit {
  file: string;
  word: string;
}

export interface StockRegistry {
  version: number;
  /** 零豁免目录（相对 src/wanshi）：命中不查登记，一律 fail。 */
  zeroExemptDirs: string[];
  /** 引擎层存量登记：逐文件列词+理由，新增词/新文件即未登记。 */
  stockEngine: { file: string; words: string[]; reason: string }[];
  /** 数据层豁免：逐文件列名，禁目录通配。 */
  exemptData: { file: string; reason: string }[];
  /** 表现层豁免：逐文件列名，禁目录通配。 */
  exemptPresentation: { file: string; reason: string }[];
}

export interface StockCheckResult {
  pass: boolean;
  /** 未登记的新增命中（引擎层新词/新文件，或豁免清单外文件）。 */
  unregistered: StockHit[];
  /** 零豁免目录内命中（不查登记）。 */
  zeroExemptHits: StockHit[];
  /** 登记了但本次扫描未再命中的条目（存量已清，提示删登记，不 fail）。 */
  staleRegistrations: string[];
}

export function checkStockHits(
  hits: StockHit[],
  registry: StockRegistry,
): StockCheckResult {
  // REPORT-103：坏入参 fail-closed（pass=false），不抛错、不误过。
  if (!Array.isArray(hits) || !registry || typeof registry !== 'object'
    || !Array.isArray(registry.zeroExemptDirs) || !Array.isArray(registry.stockEngine)
    || !Array.isArray(registry.exemptData) || !Array.isArray(registry.exemptPresentation)
    || hits.some((h) => !h || typeof h.file !== 'string' || typeof h.word !== 'string'))
    return { pass: false, unregistered: [], zeroExemptHits: [], staleRegistrations: [] };
  const stock = new Map(registry.stockEngine.map((e) => [e.file, new Set(e.words)]));
  const exempt = new Set([
    ...registry.exemptData.map((e) => e.file),
    ...registry.exemptPresentation.map((e) => e.file),
  ]);
  const unregistered: StockHit[] = [];
  const zeroExemptHits: StockHit[] = [];
  const hitFiles = new Set<string>();
  for (const h of hits) {
    hitFiles.add(h.file);
    if (registry.zeroExemptDirs.some(
      (d) => h.file === d || h.file.startsWith(d + '/'))) {
      zeroExemptHits.push(h);
      continue;
    }
    if (exempt.has(h.file)) continue;
    if (stock.get(h.file)?.has(h.word)) continue;
    unregistered.push(h);
  }
  const staleRegistrations = registry.stockEngine
    .map((e) => e.file)
    .filter((f) => !hitFiles.has(f));
  return {
    pass: unregistered.length === 0 && zeroExemptHits.length === 0,
    unregistered,
    zeroExemptHits,
    staleRegistrations,
  };
}
