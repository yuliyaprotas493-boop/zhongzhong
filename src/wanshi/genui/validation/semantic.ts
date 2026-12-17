import { nodes, record, verdict, type Verdict } from './common';
import { equal } from './data';
import { isSpiritRootOption } from '../host/categories';
/** Host supplies authoritative categories, ranges and any deterministic claims by node id. */
export function validateSemantic(spec: unknown, context: unknown): Verdict {
 const ctx = record(context); const categories = record(ctx?.categories); const ranges = record(ctx?.ranges); const claims = record(ctx?.claims); const errors: string[] = [];
 nodes(spec, n => {
  const p = record(n.props) ?? {};
  if (['Radio','Checkbox','Select','Segmented'].includes(String(n.type))) {
   const allowed = typeof p.name === 'string' ? categories?.[p.name] : undefined;
   if (!Array.isArray(p.options)) errors.push(`分类未授权：${String(p.name)}`);
   else if (Array.isArray(allowed)) {
    const ok = p.options.every(o => {
     const v = record(o)?.value;
     if (p.name === '灵根') return isSpiritRootOption(v);
     return allowed.includes(v);
    });
    if (!ok) errors.push(`分类未授权：${String(p.name)}`);
   }
   // 宿主没有该字段的分类表 = 宿主对此字段无约束，模型现编选项直接通过；有表才按表校验。
  }
  if (n.type === 'Slider') {
   const range = typeof p.name === 'string' ? record(ranges?.[p.name]) : undefined;
   if (range ? !['min','max','step'].every(k => p[k] === range[k]) : ctx?.allowUnlistedRanges !== true) errors.push(`范围未授权：${String(p.name)}`);
  }
  if (typeof n.id === 'string' && claims && Object.hasOwn(claims,n.id)) {
   const expected = record(claims[n.id]);
   if (!expected || !Object.keys(expected).every(k => Object.hasOwn(p,k) && equal(p[k],expected[k]))) errors.push(`确定性事实冲突：${n.id}`);
  }
 });
 return verdict(errors);
}
