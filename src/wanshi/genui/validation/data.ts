import { nodes, record, verdict, type Dict, type Verdict } from './common';
function names(value: unknown): string[] {
 if (!Array.isArray(value)) return [];
 return value.flatMap(item => typeof item === 'string' ? [item] : typeof record(item)?.name === 'string' ? [record(item)!.name as string] : []);
}
export function isAuthorizedImage(src: unknown, assets: unknown): src is string {
 return typeof src === 'string' && src === src.trim() && !src.includes('\\') && names(assets).includes(src) && !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src);
}
/** Context is trusted and corresponds to the message's saved snapshot. */
export function validateData(spec: unknown, context: unknown): Verdict {
 const ctx = record(context);
 let known: Set<string> | undefined;
 function knows(name: string) {
  if (!known) {
   const world = record(ctx?.world) ?? record(ctx?.state) ?? ctx;
   const dash = record(world?.dash); const registry = record(world?.tujian);
   known = new Set([...names(world?.people), ...names(world?.items), ...names(dash?.people), ...names(dash?.items), ...names(Object.values(record(registry?.entries) ?? {})), ...Object.keys(record(world?.resources) ?? {})]);
  }
  return known.has(name);
 }

 const errors: string[] = [];
 nodes(spec, n => {
  if (n.type === 'card' && typeof n.name === 'string' && !knows(n.name)) errors.push(`图鉴引用不存在：${n.name}`);
  const p = record(n.props) ?? {};
  if (n.type === 'Image' && !isAuthorizedImage(p.src, ctx?.assets)) errors.push('图片资源未授权');
  // 展示事实核验只在宿主为该节点 id+字段注册了可信快照时执行，注册值不符必拒。
  // 绑定/派生展示由 state/表达式求值决定、静态展示是模型呈现内容（与正文数字同通道），
  // 宿主未注册即无可核验的权威值——自动注册放行，不再因 facts 通道缺失整树拒绝
  // （无 id 的多个 Value 曾数学上不可能同时通过）。世界事实变更仍由意图/账目门控，不靠此层。
  if (['Value', 'Progress', 'Chart', 'Table', 'Metric', 'FChart', 'Gauge', 'DataGrid'].includes(String(n.type))) {
   const fact = typeof n.id === 'string' ? record(record(ctx?.facts)?.[n.id]) : undefined;
   const fields: Record<string, string[]> = { Value: ['value', 'delta'], Progress: ['value', 'max'], Chart: ['data', 'labels', 'max'], Table: ['columns', 'rows'], Metric: ['value', 'delta'], FChart: ['data', 'labels', 'start'], Gauge: ['value', 'max'], DataGrid: ['columns', 'rows'] };
   for (const key of fields[String(n.type)]) if (Object.hasOwn(p, key) && fact && Object.hasOwn(fact, key) && !equal(p[key], fact[key])) errors.push(`事实未核验：${String(n.id ?? n.type)}.${key}`);
  }
 });
 return verdict(errors);
}
function equal(a: unknown, b: unknown): boolean {
 if (a === b) return true;
 if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x,i) => equal(x,b[i]));
 const x = record(a), y = record(b); if (!x || !y) return false;
 const keys = Object.keys(x); return keys.length === Object.keys(y).length && keys.every(k => Object.hasOwn(y,k) && equal(x[k],y[k]));
}
export { equal };
