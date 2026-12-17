export const SITUATION_LIMIT = 1200;
export interface AtomicItem { id: string; line: string; priority: 'core' | 'fact' | 'inference' | 'hypothesis' | 'background'; }
export interface BudgetedSituation { lines: string[]; included: AtomicItem[]; omitted: string[]; complete: boolean; text: string; }
/** Lines must already contain their label and source; never cut one apart. */
export function budgetSituation(items: readonly AtomicItem[], limit = SITUATION_LIMIT): BudgetedSituation {
  const rank = { core: 0, fact: 1, inference: 2, hypothesis: 3, background: 4 };
  const sorted = items.map((item, index) => ({ item, index })).sort((a, b) => rank[a.item.priority] - rank[b.item.priority] || a.index - b.index);
  const included: AtomicItem[] = []; const omitted: string[] = [];
  // Reserve a marker when omissions occur by recalculating until it fits.
  for (const { item } of sorted) {
    const candidate = [...included.map(x => x.line), item.line].join('\n');
    if (candidate.length <= Math.min(SITUATION_LIMIT, Math.max(0, limit))) included.push({ ...item }); else omitted.push(item.id);
  }
  // REPORT-221：裁剪标记报真数（shown+未送达=全量），位数增长随弹出重算。
  const markerOf = () => omitted.length ? `【另有${omitted.length}条未送达】` : '';
  let marker = markerOf();
  // 明说不挤掉 core：只弹非 core 条目给标记让位。
  while (marker && [...included.map(x => x.line), marker].join('\n').length > Math.min(SITUATION_LIMIT, Math.max(0, limit))) {
    let idx = -1;
    for (let i = included.length - 1; i >= 0; i--) if (included[i]!.priority !== 'core') { idx = i; break; }
    if (idx < 0) break;
    omitted.push(included.splice(idx, 1)[0]!.id); marker = markerOf();
  }
  if (marker.length > Math.min(SITUATION_LIMIT, Math.max(0, limit))) marker = '';
  const lines = [...included.map(x => x.line), ...(marker ? [marker] : [])];
  return { lines, included, omitted, complete: !items.some(x => x.priority === 'core' && omitted.includes(x.id)), text: lines.join('\n') };
}
/** Match complete atomic lines against budgetRequest's final section results. */
export function reconcileDelivery(items: readonly AtomicItem[], result: { injected: Record<string, string>; rejected: Record<string, string[]> }, section = 'situation') {
  const lines = new Set((result.injected[section] ?? '').split('\n'));
  const rejected = new Set(result.rejected[section] ?? []);
  return items.map(item => ({ id: item.id, delivery: lines.has(item.line) && !rejected.has(item.line) ? 'injected' as const : 'missing' as const }));
}
