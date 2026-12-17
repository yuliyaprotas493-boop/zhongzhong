// 资产账与背包对账（REPORT-180）：[物] 资产账记归属
// （178/179），dash.items 是玩家背包权威展示，两账并存
// 对不上时此前无声——资产已转走背包还列着、资产在主角
// 名下背包没有、量对不上，模型下一轮按哪边写都错。
// 本层只读对账产差异清单供投影明说，绝不自动改背包
// 或资产账（权威归宿主/模型结算行，程序不替人抹账）。
// 背包日常物无资产登记不报（不强制入账）；遗产态资产
// 不算主角持有。坏形状 fail-closed 空清单不抛。
import { omittedNote } from './omittedNote';

export interface AssetReconcileIssue {
  kind: 'missing-in-backpack' | 'qty-mismatch' | 'owned-by-other'
    | 'grade-mismatch';
  name: string;
  detail: string;
}

export interface AssetReconcileResult {
  protagonist: string | null;
  issues: AssetReconcileIssue[];
  /** REPORT-225：差异全量与预截未列数，shown+未列=全量。 */
  totalIssues: number;
  omittedIssues: number;
}

const MAX_ISSUES = 16;

export function reconcileAssetsWithBackpack(
  state: unknown,
): AssetReconcileResult {
  const empty: AssetReconcileResult = {
    protagonist: null, issues: [], totalIssues: 0, omittedIssues: 0,
  };
  if (!state || typeof state !== 'object') return empty;
  const s = state as Record<string, any>;
  const name = s.character?.['姓名'];
  if (typeof name !== 'string' || !name.trim()) return empty;
  const protagonist = name.trim();
  const assets = Array.isArray(s.mind?.assets) ? s.mind.assets : [];
  const items = Array.isArray(s.dash?.items) ? s.dash.items : [];
  if (!assets.length) return {
    protagonist, issues: [], totalIssues: 0, omittedIssues: 0,
  };

  const bagQty = new Map<string, number>();
  for (const it of items) {
    if (!it || typeof it.name !== 'string') continue;
    const qty = Number.isFinite(it.qty) ? it.qty : 1;
    bagQty.set(it.name, (bagQty.get(it.name) ?? 0) + qty);
  }
  const heldQty = new Map<string, number>();
  const otherOwners = new Map<string, string[]>();
  for (const a of assets) {
    if (!a || typeof a.text !== 'string' || typeof a.owner !== 'string') continue;
    const qty = Number.isFinite(a.quantity) ? a.quantity : 1;
    if (a.owner === protagonist && a.status !== 'estate') {
      heldQty.set(a.text, (heldQty.get(a.text) ?? 0) + qty);
    } else if (a.status !== 'estate') {
      const list = otherOwners.get(a.text) ?? [];
      if (!list.includes(a.owner)) list.push(a.owner);
      otherOwners.set(a.text, list);
    }
  }

  const issues: AssetReconcileIssue[] = [];
  for (const [itemName, qty] of heldQty) {
    const bag = bagQty.get(itemName);
    if (bag === undefined) {
      issues.push({
        kind: 'missing-in-backpack', name: itemName,
        detail: `资产账记${protagonist}持有${itemName}×${qty}，背包未列`,
      });
    } else if (bag !== qty) {
      issues.push({
        kind: 'qty-mismatch', name: itemName,
        detail: `${itemName}资产账×${qty}与背包×${bag}量不符`,
      });
    }
  }
  // REPORT-181 三方品级对账：主角持有且记了品级的资产，
  // 与背包 grade、图鉴条目 grade 任一不一致即明说三处
  // 各记什么；无品/他源无品不报（不强制入账），只读。
  const bagGrade = new Map<string, string>();
  for (const it of items) {
    if (it && typeof it.name === 'string'
      && typeof it.grade === 'string' && it.grade.trim()
      && !bagGrade.has(it.name)) bagGrade.set(it.name, it.grade.trim());
  }
  const tujianGrade = new Map<string, string>();
  const entries = s.tujian?.entries;
  if (entries && typeof entries === 'object') {
    for (const e of Object.values(entries) as any[]) {
      if (!e || typeof e.name !== 'string'
        || typeof e.grade !== 'string' || !e.grade.trim()) continue;
      if (!tujianGrade.has(e.name)) tujianGrade.set(e.name, e.grade.trim());
      for (const al of Array.isArray(e.aliases) ? e.aliases : []) {
        if (typeof al === 'string' && !tujianGrade.has(al))
          tujianGrade.set(al, e.grade.trim());
      }
    }
  }
  const reportedGrade = new Set<string>();
  for (const a of assets) {
    if (!a || a.owner !== protagonist || a.status === 'estate'
      || typeof a.text !== 'string' || typeof a.grade !== 'string'
      || !a.grade.trim() || reportedGrade.has(a.text)) continue;
    const mine = a.grade.trim();
    const bag = bagGrade.get(a.text);
    const tj = tujianGrade.get(a.text);
    if ((bag && bag !== mine) || (tj && tj !== mine)) {
      reportedGrade.add(a.text);
      const parts = [`资产账记${mine}`];
      if (bag) parts.push(`背包记${bag}`);
      if (tj) parts.push(`图鉴记${tj}`);
      issues.push({
        kind: 'grade-mismatch', name: a.text,
        detail: `${a.text}品级不符：${parts.join('，')}`,
      });
    }
  }
  for (const itemName of bagQty.keys()) {
    if (heldQty.has(itemName)) continue;
    const owners = otherOwners.get(itemName);
    if (owners?.length) {
      issues.push({
        kind: 'owned-by-other', name: itemName,
        detail: `背包列${itemName}，资产账记归${owners.join('、')}`,
      });
    }
  }
  const shown = issues.slice(0, MAX_ISSUES);
  return {
    protagonist, issues: shown,
    totalIssues: issues.length,
    omittedIssues: issues.length - shown.length,
  };
}

export function assetReconcileLines(state: unknown): string[] {
  const rec = reconcileAssetsWithBackpack(state);
  const lines = rec.issues.map((i) => `对账：${i.detail}`);
  // REPORT-225：预截差异尾行明说，不把 16 条当全量。
  if (rec.omittedIssues > 0) lines.push(omittedNote(rec.omittedIssues));
  return lines;
}
