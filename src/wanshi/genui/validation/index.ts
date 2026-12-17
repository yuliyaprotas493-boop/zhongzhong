import { renderComposition, type RendererRuntime } from '../renderer';
import { readPresentationBinding } from '../binding';
import { isRoomLocalState, type LocalState } from '../state';
import { validateData, isAuthorizedImage, equal } from './data';
import { isSpiritRootOption } from '../host/categories';
import { pruneCompositionSpec, prunedOf, type PrunedNode } from '../pruneComposition';
import { COMPOSITION_LIMITS } from '../schema/composition';
import { isOpenOutput, sanitizeVisibleOutputText } from '../../core/openOutputConfig';
import { isPlainRecord as record } from '../objects';
import { validateSemantic } from './semantic';
import { validateInteraction } from './interaction';
export { validateData } from './data';
export { validateSemantic } from './semantic';
export { validateInteraction } from './interaction';
export type CheckResult = { ok: true; pruned?: PrunedNode[] } | { ok: false; stage: 'structure' | 'data' | 'semantic' | 'interaction'; errors: string[]; pruned?: PrunedNode[] };
export interface CheckCompositionOptions { submission?: boolean }
/**
 * S4 · 提交口径：显式 options.submission 优先；未指定时，submit.ts 的既有调用形状
 * （有 runtime 但无 scope）视为提交复检；渲染门（messageKernel 带 scope、fallback
 * 无 runtime）走渲染口径，不判重名。显式 submission:false 可强制按渲染口径走。
 */
function isSubmissionCall(runtime: RendererRuntime | undefined, options?: CheckCompositionOptions): boolean {
 if (options?.submission !== undefined) return options.submission;
 return runtime !== undefined && runtime.scope === undefined;
}
/**
 * S4 · 扁平提交检查：房状态按 snapshotFlat() 的重名报告判定，同名键在多个房间出现
 * 时直接失败，不猜、不合并；扁平状态只有一个房间，无重名可能，直接通过。
 */
export function checkFlatSubmission(state: LocalState): { ok: true } | { ok: false; duplicates: { key: string; rooms: string[] }[] } {
 if (!isRoomLocalState(state)) return { ok: true };
 const duplicates = state.snapshotFlat().duplicates;
 return duplicates.length === 0 ? { ok: true } : { ok: false, duplicates };
}
/**
 * S4 · 写过判定：只认 origins() 里真正落过本地写的房（origin 为 'local'）。
 * 脏标记（dirtyAddrs）只表示“有写被拒过”——根门面够不着子房私有键时也会把根标脏，
 * 根被标脏不等于根被写过。扁平状态没有 origin 记录，无法证明写过，返回 []。
 */
export function writtenRoomAddrs(state: LocalState): string[] {
 if (!isRoomLocalState(state)) return [];
 return Object.entries(state.origins())
  .filter(([, keys]) => Object.values(keys).some(origin => origin === 'local'))
  .map(([addr]) => addr);
}
/**
 * 收集式处置（P0）：语义/数据/交互校验不再一票否决。逐节点判定，坏节点按档
 * 处置并原地改 spec（后续渲染看到的就是处置后的树）：未授权分类过滤选项、
 * 未授权范围改宿主范围或禁用、事实冲突降级为只读原文占位、未授权图片换 alt
 * 文本、未授权意图按钮禁用。整封拒绝只留提交重名（答案归属歧义，权威层）。
 * 处置记 pruned 诊断。返回本轮处置数。
 */
function applyDispositions(spec: unknown, checkedSpec: unknown, context: unknown, pruned: PrunedNode[]): number {
 const ctx = record(context) ? context : {};
 const categories = record(ctx.categories) ? ctx.categories : undefined;
 const ranges = record(ctx.ranges) ? ctx.ranges : undefined;
 const claims = record(ctx.claims) ? ctx.claims : undefined;
 const facts = record(ctx.facts) ? ctx.facts : undefined;
 const allowedIntents = Array.isArray(ctx.allowedIntents) ? ctx.allowedIntents : undefined;
 let changed = 0;
 const placeholder = (label: string, note: string) => ({ type: 'Caption', props: { text: sanitizeVisibleOutputText(label ? `${label}（${note}）` : note, COMPOSITION_LIMITS.maxString) } });
 const labelOf = (n: Record<string, unknown>) => {
  const p = record(n.props) ? n.props : {};
  for (const k of ['label', 'title', 'text', 'name', 'alt']) if (typeof p[k] === 'string' && (p[k] as string).trim()) return (p[k] as string).slice(0, 80);
  return String(n.type ?? '');
 };
 // 返回替代节点（null=原样保留）；children 由调用方并行处理。
 const disposeNode = (orig: Record<string, unknown>, resolved: Record<string, unknown>, path: string): Record<string, unknown> | null => {
  const type = String(resolved.type);
  const p = record(resolved.props) ? resolved.props : {};
  const op = record(orig.props) ? orig.props : (orig.props = {});
  const hit = (reason: string, action: PrunedNode['action'], replacement: Record<string, unknown>) => {
   pruned.push({ path, type, reason, action }); changed++; return replacement;
  };
  if (['Radio', 'Checkbox', 'Select', 'Segmented'].includes(type)) {
   const allowed = typeof p.name === 'string' ? categories?.[p.name] : undefined;
   if (!Array.isArray(p.options)) return hit(`分类未授权：${String(p.name)}`, 'disabled', placeholder(labelOf(resolved), '暂不可用'));
   if (Array.isArray(allowed)) {
    const okOpt = (o: unknown) => { const v = record(o) ? o.value : undefined; return p.name === '灵根' ? isSpiritRootOption(v) : allowed.includes(v); };
    if (!p.options.every(okOpt)) {
     const kept = (p.options as unknown[]).filter(okOpt);
     if (!kept.length) return hit(`分类未授权：${String(p.name)}`, 'disabled', placeholder(labelOf(resolved), '暂不可用'));
     op.options = kept; if (record(orig.bind)) delete orig.bind.options;
     pruned.push({ path, type, reason: `分类未授权选项已过滤：${String(p.name)}`, action: 'pruned' }); changed++;
     return null;
    }
   }
  }
  if (type === 'Slider') {
   const range = typeof p.name === 'string' && ranges && record(ranges[p.name]) ? ranges[p.name] as Record<string, unknown> : undefined;
   if (range) {
    if (!['min', 'max', 'step'].every(k => p[k] === range[k])) {
     for (const k of ['min', 'max', 'step']) { op[k] = range[k]; if (record(orig.bind)) delete orig.bind[k]; }
     pruned.push({ path, type, reason: `范围改宿主授权值：${String(p.name)}`, action: 'degraded' }); changed++;
    }
   } else if (ctx.allowUnlistedRanges !== true) {
    return hit(`范围未授权：${String(p.name)}`, 'disabled', placeholder(labelOf(resolved), '暂不可用'));
   }
  }
  if (typeof resolved.id === 'string' && claims && Object.hasOwn(claims, resolved.id)) {
   const expected = record(claims[resolved.id]) ? claims[resolved.id] as Record<string, unknown> : undefined;
   if (!expected || !Object.keys(expected).every(k => Object.hasOwn(p, k) && equal(p[k], expected[k]))) {
    return hit(`确定性事实冲突：${resolved.id}`, 'degraded', placeholder(labelOf(resolved), '数据暂不可用'));
   }
  }
  if (type === 'Image' && !isAuthorizedImage(p.src, ctx.assets)) {
   return hit('图片资源未授权', 'degraded', placeholder(typeof p.alt === 'string' ? p.alt : '', '图片暂不可用'));
  }
  const factFields: Record<string, string[]> = { Value: ['value', 'delta'], Progress: ['value', 'max'], Chart: ['data', 'labels', 'max'], Table: ['columns', 'rows'], Metric: ['value', 'delta'], FChart: ['data', 'labels', 'start'], Gauge: ['value', 'max'], DataGrid: ['columns', 'rows'] };
  if (factFields[type] && typeof resolved.id === 'string') {
   const fact = facts && record(facts[resolved.id]) ? facts[resolved.id] as Record<string, unknown> : undefined;
   if (fact && factFields[type].some(k => Object.hasOwn(p, k) && Object.hasOwn(fact, k) && !equal(p[k], fact[k]))) {
    const raw = p.value !== undefined ? String(p.value).slice(0, 60) : '';
    return hit(`事实未核验：${resolved.id}`, 'degraded', placeholder(raw ? `${labelOf(resolved)}：${raw}` : labelOf(resolved), '数据暂不可用'));
   }
  }
  if (p.action !== undefined || resolved.action !== undefined) {
   const actionRaw = p.action ?? resolved.action; const action = record(actionRaw) ? actionRaw as Record<string, unknown> : undefined;
   if (type !== 'Button' || !action) {
    delete op.action; delete orig.action;
    pruned.push({ path, type, reason: '非法动作位置已移除', action: 'disabled' }); changed++;
   } else if (action.type === 'submitIntent') {
    if (typeof action.value !== 'string' || !action.value.trim() || !allowedIntents || !allowedIntents.includes(action.value)) {
     return hit('提交意图未获宿主授权', 'disabled', placeholder(labelOf(resolved), '暂不可用'));
    }
   } else if (action.type !== 'updateLocalState') {
    return hit('动作不在白名单', 'disabled', placeholder(labelOf(resolved), '暂不可用'));
   }
  }
  if (['Input', 'Textarea'].includes(type) && p.maxLength !== undefined
   && (typeof p.maxLength !== 'number' || !Number.isInteger(p.maxLength) || p.maxLength < 1 || p.maxLength > COMPOSITION_LIMITS.maxString || (typeof p.value === 'string' && p.value.length > p.maxLength))) {
   delete op.maxLength;
   pruned.push({ path, type, reason: '输入长度越界已移除上限', action: 'truncated' }); changed++;
  }
  return null;
 };
 const walk = (orig: unknown, resolved: unknown, path: string): unknown => {
  if (!record(orig) || !record(resolved)) return orig;
  const replacement = disposeNode(orig, resolved, path);
  if (replacement) {
   // Rejected authority/claim must not disclose its subtree or conditional label.
   return orig.when !== undefined || orig.repeat !== undefined
     ? {type:'Caption',props:{text:'部分界面暂不可用'}} : replacement;
  }
  if (Array.isArray(orig.children) && Array.isArray(resolved.children)) {
   orig.children = orig.children.flatMap((c, i) => {
    const out = walk(c, (resolved.children as unknown[])[i], `${path}.children[${i}]`);
    return Array.isArray(out) ? out : [out];
   });
  }
  return orig;
 };
 if (record(spec) && record(checkedSpec)) {
  const out = walk(spec.root, checkedSpec.root, 'root');
  spec.root = Array.isArray(out) ? { type: 'Column', props: { gap: 2 }, children: out } : out;
 }
 return changed;
}

/** Run all checks before rendering or dispatch; runtime is supplied by the host. */
export function checkComposition(spec: unknown, context: unknown, runtime?: RendererRuntime, options?: CheckCompositionOptions): CheckResult {
 // 结构修剪先行（replay 历史形状不动）：坏节点按节点处置，诊断随结果返回。
 // prunedOf 给拷贝：处置 push 不写回 spec 元数据；重复检查合并去重不复活。
 const pruned: PrunedNode[] = prunedOf(spec);
 if (runtime?.mode !== 'replay' && record(spec)) {
  const creation = record(context) && Array.isArray(context.capabilities)
   && context.capabilities.some(grant => record(grant) && grant.scope === 'creation');
  pruneCompositionSpec(spec, { creation });
  pruned.length = 0;
  pruned.push(...prunedOf(spec));
 }
 const structure = renderComposition(spec, '', runtime);
 if (!structure.ok) return { ok: false, stage: 'structure', errors: structure.errors, pruned };
 try {
  if (structure.state && isSubmissionCall(runtime, options)) {
   const flat = checkFlatSubmission(structure.state);
   if (!flat.ok) {
    if (isOpenOutput('degradeBadNodes')) {
     for (const d of flat.duplicates) pruned.push({ path: 'root', type: 'state', reason: `跨房同名键已保留各房作用域：${d.key}`, action: 'degraded' });
    } else {
     return { ok: false, stage: 'interaction', errors: flat.duplicates.map(d => `提交重名：state 键“${d.key}”在多个房间出现（${d.rooms.join('、')}），无法合并提交`), pruned };
    }
   }
  }
  // 收集式：逐节点处置后复检，最多三轮；仍失败才整封拒（残余权威问题）。
  for (let round = 0; round < 3; round++) {
   const checkedSpec = structure.state ? resolveBindings(spec, structure.state) : spec;
   const data = validateData(checkedSpec, context);
   const semantic = validateSemantic(checkedSpec, context);
   const interaction = validateInteraction(checkedSpec, context, structure.state);
   if (data.ok && semantic.ok && interaction.ok) return { ok: true, pruned };
   const changed = applyDispositions(spec, checkedSpec, context, pruned);
   if (!changed) {
    const stage = !data.ok ? 'data' : !semantic.ok ? 'semantic' : 'interaction';
    const errors = !data.ok ? data.errors : !semantic.ok ? semantic.errors : interaction.errors;
    return { ok: false, stage, errors, pruned };
   }
   // 处置改了树：结构复检（占位/过滤后仍须结构合法），坏了整封拒并报诊断。
   const recheck = renderComposition(spec, '', runtime);
   if (recheck.ok) recheck.session?.destroy();
   if (!recheck.ok) return { ok: false, stage: 'structure', errors: recheck.errors, pruned };
  }
  return { ok: true, pruned };
 } finally {
  structure.session?.destroy();
 }
}
function resolveBindings(spec: unknown, state: LocalState): unknown {
 const envelope = spec as Record<string, unknown>;
 // S4 · 房状态下每个节点经自己的门面解析，不再走根门面猜节点私有键；
 // 扁平状态仍走自身（无 viewFor，行为一字不动）。
 const room = isRoomLocalState(state) ? state : undefined;
 function resolve(node: unknown): unknown {
  const n = node as Record<string, unknown>;
  const props = { ...(n.props as Record<string, unknown> | undefined) };
  if (n.bind) {
   const view = room ? room.viewFor(n) : state;
   for (const [key, binding] of Object.entries(n.bind as Record<string, unknown>)) props[key] = readPresentationBinding(String(n.type),key,binding,view);
  }
  return { ...n, props, ...(Array.isArray(n.children) ? { children: n.children.map(resolve) } : {}) };
 }
 return { ...envelope, root: resolve(envelope.root) };
}
