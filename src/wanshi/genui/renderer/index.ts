import { guideReadout } from './readoutGuide';
import { synthesizeNaturePreview } from '../../core/natureProfile';
import { guideGridFilter } from './gridPending';
import { authoredArtifactMark,localDraftArtifactMark } from '../artifactSource';
import { branchView } from './branchView';
import { compileSignals, type FrameReader, type FrameScope } from './sceneSignals';
import { rootOverflowFields } from '../normalizeComposition';
import { computeStep } from '../actions/step';
import { canUndoLocalDraft, draftEditValues } from './localUndo';
// S3 · renderer 传 index：renderComposition 先 indexComposition 再建房状态，
// 每个节点经自己的门面读写；无 runtime 的旧渲染保持扁平兼容，不建索引。
import { provideChartScope } from '../primitives/sceneView';
import { compositionProfiles, gridChildBasis, type LayoutNode, type LayoutProfile } from '../art-policy/compositionLayout';
import { h, createCommentVNode, defineComponent, onUnmounted, onBeforeUnmount, shallowRef, watch, type Component, type VNode } from 'vue';
import { createLocalState, isRoomLocalState, type LocalState, type Scope } from '../state';
import { indexComposition, type CompositionIndex } from '../state/scope';
import { readBinding, readPresentationBinding, type ExpressionResult } from '../binding';
import { dispatchAction } from '../actions';
import { currentControl, writeInput, type PendingEdits } from './localEdits';
import { noteSubmit } from './submission';
import { popupDismissKey, type InteractionStorage } from '../interactionStore';
import type { PrimitiveEvent } from '../primitives/shared';
import type { MediaHost } from '../primitives/media';
import type { StateValue } from '../schema';
import { SCENE_INPUTS } from '../schema/scene';
import * as components from '../primitives';
import { ISOLATED_LEGACY_TYPES, type ComponentType } from '../schema';
import { coercePropValue, sanitizeControlProps } from '../fieldValidation';
import { definitions } from '../fieldPolicy';
import { IdentityRegistry } from '../k3Kernel';
import { isPlainRecord as record } from '../objects';
import '../theme';
import { createLeafFrame, stableLeafDocument } from '../presentation/leafFrame';
import { createPresentationDrain } from '../presentation/frameDrain';
import { validateCompositionFrame as validate, prepareLeafValidation, viewForNode, evalWhen, whenState, type Node } from './validation';
import { pruneCompositionSpec, prunedOf, type PrunedNode } from '../pruneComposition';
import { isArchiveCurrentFact } from '../hostData';
import { skeletonPresentationFor, slotKeysByRenderPath, streamComponent, type StreamFrameReport } from '../streamRegistry';
// U05-FAST kernel · K3 桥接：会话（Canonical 校验+授权门）与题材投影都在 inpage/，
import { InpageSession } from '../../inpage/session';
import { type NodeProjection, type ProjectionNode } from '../../inpage/projection';

type Dict = Record<string, unknown>;

export interface RendererRuntime {
 /** Host-supplied, never inferred from model fields or a writable-looking tree. */
 sceneExploration?:boolean;
 /** Settled life turn only, never a streamed, replay or creation grant. */
 liveDraftRows?:boolean;
 /** Host-owned one-step undo on a sealed reversible document only. */
 undoDraft?:boolean;
 /** Camera only, granted after a host verifies a read-only archive. */
 replayLens?:boolean;
 /** Local copying is offered only by the settled original message host. */
 artifactCopy?: boolean;
 /** Sealed original local draft, never a historic or not-yet-published frame. */
 draftArtifactCopy?:boolean;
 originalPanel?:()=>boolean;
 /** App-only. Editing a complete fence before settlement and accepting its edits are disjoint modes. */
 pendingEdits?: PendingEdits;
 acceptEdits?: PendingEdits;
 /** RS11 opt-in candidate; stable validated tree only. Never model-controlled. */ incrementalPresentation?: boolean; /** 流式落定 morph：预览槽位键表（renderPath->slotId）。落定节点 key 与预览同公式，Vue 原位 patch 不整树重挂；授权仍由落定 runtime 全新裁决，预览状态不提升。 */ morphKeys?: ReadonlyMap<string,string>; restoreReceipt?: { state?: Record<string, Record<string, StateValue>>; stateHash?: string }; scope?: Scope; storage?: InteractionStorage; dismissStorage?: InteractionStorage; mode: 'live' | 'replay'; assets?: readonly (string | { name: string })[]; /** H 媒体宿主：凭 asset id 授权解析临时地址；不给则 Media 只有声明与文字记录。 */ mediaHost?: MediaHost; allowedIntents?: readonly string[]; isVisible?: (id: string | undefined) => boolean; onIntent?: (intent: string, scope?: Scope) => void; /** 题材/场景投影钩子（组合/投影层），通用渲染器不认题材。 */ decorate?: NodeProjection; /** @deprecated 旧题材标志：等价于 decorate=spiritStoneProjection()，宿主迁移后删除。 */ spiritStone?: boolean }
export type RenderResult = { ok: true; vnode: VNode; state?: LocalState; session?: InpageSession; pruned?: PrunedNode[] } | { ok: false; text: string; errors: string[]; pruned?: PrunedNode[] };

// Read-only preview of a single open fence. No draft storage, host, projection
// or intent grant. Reuse only the view; all snapshots get a fresh checked session.
const PREVIEW: RendererRuntime = { mode: 'live', isVisible: () => true, allowedIntents: [] };
// 预览与落定共用同一表面组件类型：落定时 Vue patch props（session/draw）
// 而不是换组件类型整树重挂。session 换代即销毁旧会话（预览授权不残留），
// draw 闭包携带各自 state/runtime，落定授权门全新裁决。
// The published VNode may be mounted again (virtualization/error recovery).
// Each actual mount owns its own session. Switching a morph frame retires the
// previous lease before drawing the next; old event closures stay revoked.
type SurfaceMount = { session: InpageSession; draw: () => VNode | string; dispose: () => void };
const CompositionSurface = defineComponent({ name:'GenuiCompositionSurface', props:['mount'], setup(p) {
 provideChartScope();
 let factory = p.mount as () => SurfaceMount;
 let current = factory();
 onUnmounted(() => current.dispose());
 return () => {
  if (factory !== p.mount) { current.dispose(); factory = p.mount as () => SurfaceMount; current = factory(); }
  return current.draw();
 };
} });
function previewWrapper() { return CompositionSurface; }
export function previewSurface() {
 return (value: unknown, stream?: StreamFrameReport) => renderComposition(value, '', PREVIEW, CompositionSurface, stream);
}
function rootStateForEvent(index?:CompositionIndex):Record<string,StateValue>{return Object.fromEntries(index?.rooms[0]?.keys??[]);}
// The frame is consumed only by display leaves, never by the containing
// composition. Ticking the clock cannot revalidate controls or store a draft.
const SceneLeaf=({draw}:{draw:()=>VNode})=>draw();
function renderNode(n: Node, runtime?: RendererRuntime, scoped?: LocalState, index?: CompositionIndex, root?: Node, session?: InpageSession, projection?: NodeProjection, identities?: IdentityRegistry, path = 'root', profiles?: WeakMap<LayoutNode, LayoutProfile>, childBasis?:string, leafRoute?: (node:Node,path:string,basis?:string)=>VNode|undefined, published?:Readonly<Dict>, active?:()=>boolean, previewKeys?: ReadonlyMap<string, string>, previewStream?: StreamFrameReport, frames?:FrameScope, lens?:FrameReader): VNode {
 const routed=leafRoute?.(n,path,childBasis); if(routed)return routed;
 if(frames&&!lens){
  const reader=frames.readers.get(n);
  if(reader)return h(SceneLeaf,{key:n.id??path,draw:()=>renderNode(n,runtime,scoped,index,root,session,projection,identities,path,profiles,childBasis,undefined,published,active,previewKeys,previewStream,frames,reader)});
 }
 // when 假不挂载：返回注释节点占位，子树不渲染、无 handler。
 // validate 已在入口把关（非法 when 整树拒绝）；此处求值异常只作渲染期兜底，隐藏闭合不崩挂载。
 try {
  const dynamic=lens&&n.type==='Text';
  if ((dynamic&&!lens.ready())||!evalWhen(n, dynamic?lens.view(whenState(scoped,n,index)):scoped, index)) return createCommentVNode('when');
 } catch { return createCommentVNode('when'); }
 // S3 · 每个节点只经自己的门面读写：同名键在不同房里各归各。
 // Only bindings and Button actions consume a node view. Preserve unbound
 // controls' local handlers; their events never get a writable state facade.
 const cells = index?.cells?.get(n);
 const local = scoped && (n.bind || cells || n.type === 'Button') ? viewForNode(scoped, n) : undefined;
 const component = components[n.type];
 const props: Dict = { ...n.props };
 if(n.type==='Column') delete props.draftRowFields;
 if(n.type==='Scene'){
  delete props.signals; delete props.sceneSink; delete props.meshLinkedAmount;
  const sink=frames?.sinks.get(n);
  if(sink)props.sceneSink=sink;
 }
 if(lens&&n.type!=='Text')props.frameReadout=lens.cells??true;
 if (n.type === 'Image') props.trustedAssets = runtime?.assets;
 if (n.type === 'Media') props.mediaHost = runtime?.mediaHost;
 if (local && n.bind) for (const [name, binding] of Object.entries(n.bind)) props[name] = published && Object.hasOwn(published,name) ? published[name] : readPresentationBinding(n.type,name,binding, lens&&n.type==='Metric'&&name==='value'?lens.view(local):local);
 // Link 3D to the existing scoped presentation reader, not another writer.
 // Capture its actual number before the generic coercion turns strings/booleans into numbers.
 if(n.type==='Scene'&&local&&n.bind){
  const mesh=n.props?.mesh3d, deform=record(mesh)?mesh.deform:undefined;
  const requested=record(deform)?deform.input:undefined;
  const field=SCENE_INPUTS.find(k=>k===requested);
  if(field&&Object.hasOwn(n.bind,field)){
   const value=props[field];
   if(typeof value==='number'&&Number.isFinite(value))props.meshLinkedAmount=value;
  }
 }
 // Scene uses an unanswered linked field as an unknown observation, not a
 // numeric zero. A declared link owns its input slot even while unanswered.
 if(n.type==='Scene'&&n.bind){
  const linkedInputs=SCENE_INPUTS.filter(name=>Object.hasOwn(n.bind!,name));
  const awaiting=linkedInputs.some(name=>props[name]===null || props[name]==='');
  for(const name of linkedInputs)if(props[name]===null || props[name]==='')delete props[name];
  // Internal display flag; never a model-supplied prop, saved state or action.
  if(awaiting) props.awaitingLinkedChoice=true;
  if(linkedInputs.length&&Array.isArray(props.params)){
   const conflicting=(param:unknown)=>typeof param==='string'&&linkedInputs.some(name=>param.trimStart().startsWith(name+'='));
   if(props.params.some(conflicting))props.params=props.params.filter(param=>!conflicting(param));
  }
 }
 { const defs = definitions(n.type); if (defs) for (const k of Object.keys(props)) if (Object.hasOwn(defs, k)) props[k] = coercePropValue(defs[k], props[k]); sanitizeControlProps(n.type, props); }
 if ((n.type==='Radio'||n.type==='Select'||n.type==='Segmented') && props.disabled===true &&
     Array.isArray(props.options) && props.options.every(o=>record(o) && o.disabled===true))
  return h(components.Caption,{key:path,text:(typeof props.label==='string' ? props.label : '选项')+'（暂不可用）'});
 if(n.type==='Scene' && (runtime?.mode!=='live'||runtime===PREVIEW||runtime.isVisible?.(n.id)===false||n.props?.ink!==true))delete props.ink;
 if (n.type === 'Scene') {
   const inspect = runtime?.mode === 'live' && runtime !== PREVIEW && runtime.sceneExploration === true && runtime.isVisible?.(n.id) !== false;
   // A mesh camera may inspect only the accepted original live presentation. No authority travels on the wire.
   delete props.meshOrbitLive;
   if (inspect && runtime.originalPanel?.() === true && n.props?.mesh3d && !n.bind?.mesh3d) props.meshOrbitLive = true;
   // The declaration also determines the static crop; authority never travels on the wire.
   delete props.brushLive;
   if (n.bind?.brush || typeof n.props?.brush !== 'string') delete props.brush;
   else if (inspect && runtime.originalPanel?.() === true) props.brushLive = true;
   delete props.wipeLive;
   if (n.bind?.wipe || typeof n.props?.wipe !== 'string') delete props.wipe;
   else if (inspect && runtime.originalPanel?.() === true) props.wipeLive = true;
   if (n.bind?.lens || n.props?.lens !== true || (!inspect && !(runtime?.mode === 'replay' &&
       runtime.replayLens === true && runtime.originalPanel?.() === true &&
       Object.keys(n.props).every(k => ['label','objects','framing','presentation','palette','annotation','legend','lens'].includes(k))))) delete props.lens;
   if (!inspect || n.bind?.spots || !Array.isArray(n.props?.spots)) delete props.spots;
 }
 if (n.type === 'Button' && record(props.action) && props.action.type === 'updateLocalState' && Object.hasOwn(props.action,'set')) {
  if (runtime?.mode !== 'live' || !local || !computeStep(props.action,local)) props.disabled = true;
 }
 if (cells && local) {
  const values = cells.read(lens?lens.view(local):local);
  if (!values) return h('figure',{class:'g g-fchart',role:'status'},[
    typeof props.label === 'string' ? h('figcaption',{class:'g-fchart-caption'},props.label) : null,
    h('span',{class:'g-fchart-empty'},'当前输入下暂无可计算的图形')
  ]);
  props[cells.field]=values;
 }
 if (n.type === 'FChart' && n.bind?.value && Object.hasOwn(n.bind.value,'state')) {
  props.chartInput = index?.chartPickers?.has(n) && runtime !== PREVIEW && runtime?.mode === 'live' && runtime.isVisible?.(n.id) === true ? 'local' : 'read-only';
 }
 // Replay is a snapshot, not an editable copy (also when mounted outside the inert feed).
 if (runtime?.mode === 'replay' && (n.type === 'Radio' || n.type === 'Checkbox' || n.type === 'Segmented')) props.disabled = true;
 // 本地初值型状态：组件 setup 只读一次初值（index/open），未绑 bind 时
 // 模型改初值必须换 key 重挂；绑了 bind 走 state patch，不算本地初值。
 const localProp = n.type === 'Carousel' || n.type === 'Switcher' || n.type === 'Levels' ? 'index' : n.type === 'Popup' || n.type === 'Overlay' || n.type === 'Collapse' || n.type === 'Disclosure' ? 'open' : undefined;
 delete props.branchView;
 if (runtime && scoped && runtime.mode === 'live') {
  if (index && localProp && runtime !== PREVIEW) props.branchView = branchView(index, n);
  const pending = runtime.pendingEdits;
  const undo = !pending && isRoomLocalState(scoped) ? scoped.localUndo : undefined;
  if (undo && n.bind?.value && draftEditValues.has(n.type)) props.groupUndoEdit = true;
  const rowWrite = index?.draftRows?.toggles.has(n) === true;
  if (rowWrite && (!runtime.liveDraftRows || pending)) props.disabled=true;
  const lease = isRoomLocalState(scoped) ? scoped.liveDraftLease?.(n) : undefined;
  if (n.type === 'Button') {
   delete props.awaitingTurn;
   if (pending && (!record(props.action) || props.action.type !== 'updateLocalState')) {
    // Report the host's wait only when the author's own gate presently
    // allows confirmation. Never hide an authored validation condition.
    if (pending.active() && record(props.action) && props.action.type === 'submitIntent' &&
        props.disabled !== true && (!Object.hasOwn(n.bind ?? {},'disabled') || props.disabled === false))
     props.awaitingTurn = true;
    props.disabled = true;
   }
  }
  const handle = (event: PrimitiveEvent) => {
   try {
    if ((active && !active()) || (lease && !lease()) || (rowWrite && (!runtime.liveDraftRows || pending))) return;
    if (!event || event.component !== n.type || event.userInitiated !== true || runtime.mode !== 'live') return;
    if (!local || !session?.isLive) return;
    if (pending && !pending.active()) return;
    const control = currentControl(root ?? n, path, scoped, index, runtime.isVisible, true);
    if (control?.node !== n) return;
    const {now} = control;
    const context = {...control.context, allowedIntents: runtime.allowedIntents};
    if (n.type === 'Button' && event.prop === 'action') {
     if (pending && (!record(now.action) || now.action.type !== 'updateLocalState')) return;
     // Commit actions must not escape a frame which has become invalid.
     validate({schema:'wanshi-composition',version:1,state:rootStateForEvent(index),root:root??n},runtime,scoped,index);
     const written = undo && record(now.action) && now.action.type==='updateLocalState' && Array.isArray(now.action.set)
       ? computeStep(now.action,local) : undefined;
     const finishUndo = written && undo?.capture(n,[...written.keys()]);
     const result = dispatchAction(now.action, local, context);
     if (result.ok && !result.intent) finishUndo?.();
     if (pending && result.ok && !result.intent) pending.remember(path,event,result.writes);
     // 意图必经 K3 会话授权门：历史/未授权/已卸载一律不触达宿主。
     if (result.ok && result.intent) {
      if (index && root && runtime.isVisible && session.canIntent(result.intent)) noteSubmit(scoped, index, root, n, () => session.isLive && (!active || active()), runtime.isVisible);
      session?.dispatchIntent(result.intent);
     }
    } else {
     const b=undo && event.prop==='value'&&draftEditValues.has(n.type)?n.bind?.value:undefined;
     const finishUndo = record(b)&&typeof b.state==='string'?undo?.capture(n,[b.state],event.editGroup):undefined;
     if (writeInput(control,event)) { finishUndo?.();pending?.remember(path,event); }
    }
   } catch { /* malformed events and host callbacks fail closed */ }
  };
  if (localProp && !Object.hasOwn(n.bind ?? {}, localProp)) props.localInteractive = runtime.isVisible?.(n.id) === true;
  else props.onAction = handle;
  // 无绑定的滑块没有可写字段，仅在可见的实时视图里预览，不写入提交数据。
  if (n.type === 'Slider' && !n.bind?.value) props.previewOnly = runtime.isVisible?.(n.id) === true;
  props.onInput = handle;
 }
 // 未绑定 state 的 Popup/Overlay：关闭状态按存档+消息+组件持久化，live/replay 都传键，
 // 关掉后刷新/回放不复活。绑定 open 的走 state 草稿/回执，不走这条。
 if ((n.type === 'Popup' || n.type === 'Overlay') && runtime?.scope && !Object.hasOwn(n.bind ?? {}, 'open')) {
  props.dismissKey = popupDismissKey(runtime.scope.saveId, runtime.scope.messageId, runtime.scope.fenceIndex, n.id ?? index?.addrOf.get(n) ?? 'popup');
  props.dismissStorage = runtime.dismissStorage ?? runtime.storage;
 }
 // K3 整换：节点身份由渲染器自发（slot=树路径，declaredId 只标记不信任），
 // 同一渲染实例重渲染恒得同一 key，Vue 不重挂载；身份不再只靠 messageKernel 旁路。
 if (identities) props.key = identities.issue(path, n.id);
 if (runtime === PREVIEW || runtime?.morphKeys || (runtime?.scope && runtime.mode==='live' && root?.id && !runtime.incrementalPresentation)) {
  // 流式预览/落定 morph：key 用流式注册表槽位身份，同一槽位跨帧、跨落定
  // 保 DOM 与组件实例（Scene 相机/时钟、图表、控件、bind 节点不重挂闪烁），
  // props/bind/when 变化走正常 patch（when 转假本就换注释节点）。
  // 只有本地初值型状态把初值编进 key：模型改初值才重挂。未知类型永不
  // 继承本地状态，Symbol 兜底。修剪改树形导致槽位查不到时退回路径键，
  // key 带类型，不会串槽到错误类型。
  if (!streamComponent(n.type)) props.key = Symbol();
  else {
   const initial = localProp && !Object.hasOwn(n.bind ?? {}, localProp)
    ? `:${localProp}=${JSON.stringify(props[localProp] ?? null)}`
    : n.type === 'Slider' && !n.bind?.value ? `:value=${JSON.stringify(props.value ?? null)}` : '';
   const stable = n.id ? 'id:' + n.id : (previewKeys?.get(path) ?? runtime?.morphKeys?.get(path) ?? path);
   props.key = `${stable}:${n.type}${initial}`;
  }
 }
 const profile=profiles?.get(n);
 if (profile) props.layoutProfile = profile;
 if(childBasis)props.layoutChildBasis=childBasis;
 const basis=profile?gridChildBasis(n,profile):undefined;
 // 骨架原位注入：骨架是父节点的下一个子节点，继承 Column/Row/Grid 的
 // gap、padding、单元格与对齐；真节点闭合后在同一父位置替换（key 槽位
 // 同源、类型不同故只换这一节点，兄弟不动）。语义子节点容器（Switcher/
 // Levels/Carousel/Disclosure/Collapse/Popup/Overlay）不注入，宿主尾巴兜底。
 const skeletonChild = (): VNode | undefined => {
  if (runtime !== PREVIEW || !previewStream?.skeletons.length) return undefined;
  if (!streamComponent(n.type)?.children) return undefined;
  if (['Switcher','Levels','Carousel','Disclosure','Collapse','Popup','Overlay'].includes(n.type)) return undefined;
  const sk = previewStream.skeletons.find(item => {
   const m = /^root((?:\.children\[\d+\])*)\.children\[(\d+)\]$/.exec(item.path);
   if (!m) return false;
   const parent = 'root' + m[1].replace(/\.children\[(\d+)\]/g, '/$1');
   return parent === path && Number(m[2]) === (n.children?.length ?? 0);
  });
  if (!sk) return undefined;
  const shape = skeletonPresentationFor(sk.nodeType);
  const slotId = previewKeys?.get(`${path}/${n.children?.length ?? 0}`) ?? sk.path;
  return h('div', { key: slotId, class: `stream-skeleton ${shape.cls}`, 'aria-hidden': 'true', style: { minHeight: `${shape.minHeight}px` } },
   Array.from({ length: shape.rows }, (_, r) => h('span', { key: r, style: { animationDelay: `${300 + r * 90}ms` } })));
 };
 const skChild = skeletonChild();
 // Resolve bound children in this validated frame, not in a later slot render.
 // A retained last-good VNode must not read newer, rejected state. Incremental
 // leaves keep their own validated signal and are not evaluated by this walk.
 const children = (n.children || skChild) ? [...(n.children ?? []).map((child, i) => renderNode(child, runtime, scoped, index, root, session, projection, identities, `${path}/${i}`, profiles, basis, leafRoute, undefined, active, previewKeys, previewStream, frames)), ...(skChild ? [skChild] : [])] : undefined;
 delete props.gridInputPending;
 delete props.artifactMark;
 delete props.artifactDraftGrant;
 const mark=localDraftArtifactMark(n);
 if(mark&&runtime?.draftArtifactCopy&&runtime.mode==='live'&&runtime.scope&&!lens&&!cells) {
  props.artifactMark=mark;
  if(mark==='draft-document')props.artifactDraftGrant=()=>session?.isLive===true&&
   (!active||active())&&runtime.isVisible?.(root?.id)===true;
 }
 // A retired local draft must not reappear with a static "published work"
 // header that copies only author literals. Neighbouring works still can.
 if (!mark && runtime?.artifactCopy && !n.bind && !n.when && !lens && !cells) {
  const mark = authoredArtifactMark(n);
  if (mark) props.artifactMark = mark;
 }
 const replayCurrent = runtime?.mode === 'replay' && isArchiveCurrentFact(n);
 const originalLabel = replayCurrent && n.type === 'Metric' && typeof props.label === 'string' ? props.label : undefined;
 if (originalLabel !== undefined) props.label = '当前值';
 const inner = h(component, props, children ? { default: () => children } : undefined);
 const vnode = replayCurrent ? h('div',{key:inner.key??undefined,class:'g-current-archive-fact'},[
  h('div',{class:'g g-caption'},[originalLabel || null, originalLabel ? '：' : null,'按当前存档显示，非原稿快照']),
  inner,
 ]) : inner;
 if (children && index && runtime?.mode==='live' && runtime!==PREVIEW && runtime.isVisible && !leafRoute)
  guideGridFilter(n,children,index,runtime.isVisible);
 if (children && index?.choices && scoped && runtime?.mode === 'live' && runtime !== PREVIEW && !runtime.pendingEdits && !leafRoute)
  guideReadout(n,vnode,children,scoped,index,runtime.isVisible);
 if (!projection || !runtime) return vnode;
 const readBoundValue = (target: ProjectionNode): unknown => {
  const binding = (target as Node).bind?.value;
  const view = scoped ? viewForNode(scoped, target as Node) : undefined;
  return view && binding ? readBinding(binding, view) : target.props?.value;
 };
 return projection({ node: n, root: root ?? n, props, vnode, mode: runtime.mode, readBoundValue }) ?? vnode;
}
/** 树内隔离旧件类型清单（去重保序）：replay/无 runtime 回读时标记待整改区。 */
function legacyTypesIn(value: unknown): string[] {
 const found: string[] = [];
 const walk = (n: unknown): void => {
  if (!record(n)) return;
  if (typeof n.type === 'string' && ISOLATED_LEGACY_TYPES[n.type as ComponentType] && !found.includes(n.type)) found.push(n.type);
  if (Array.isArray(n.children)) n.children.forEach(walk);
 };
 if (record(value)) walk(value.root);
 return found;
}
/** Validate the entire composition before producing any Vue nodes. rawText is returned untouched on failure. */
export function renderComposition(value: unknown, rawText: string, runtime?: RendererRuntime, surface?: ReturnType<typeof previewWrapper>, previewStream?: StreamFrameReport): RenderResult {
 let allocatedSession:InpageSession|undefined;
 try {
  // 节点级修剪（index/校验之前，live 才剪；replay 历史形状不动）：
  // 直调渲染的坏树也在此按节点处置，不整树退原文。诊断随结果返回供反馈。
  // The host's incremental path hands us a frozen, pre-pruned snapshot.
  // Never mutate it. It still goes through the same K3, room and full render
  // validators; failed admission is not evidence of valid authority.
  const pruned = runtime?.mode === 'live' && record(value) && !Object.isFrozen(value) ? pruneCompositionSpec(value).pruned : prunedOf(value);
  let local: LocalState | undefined;
  let index: CompositionIndex | undefined;
  // K3 会话先行：Canonical 投影+校验不过直接 fail-closed 退原文；
  // replay/无 runtime 一律零授权会话，历史意图永不复活。
  const createSession = () => new InpageSession(value, runtime
   ? { mode: runtime.mode, allowedIntents: runtime.allowedIntents, onIntent: intent => runtime.onIntent?.(intent) }
   : { mode: 'replay' });
  const initialSession = allocatedSession = createSession();
  const projection = runtime?.decorate;
  if (runtime) {
   if (!record(value) || (value.state !== undefined && !record(value.state))) throw Error('invalid state');
   // S3 · 先索引再建状态：renderer 是生产唯一建状态方，切过去后读写只走节点房。
   // 无 runtime 的旧渲染不建索引（复用同一节点对象的旧树也不走索引，行为不变）。
   index = indexComposition(value);
   // A validated history receipt is an initial read-only snapshot for
   // lifecycle rows. It is not an authorization to re-run their actions.
   const initialReceipt = (runtime.mode === 'live' || index.draftRows ? runtime.restoreReceipt : undefined)
      ?? (runtime.mode==='live' && !runtime.scope && index.draftRows ? runtime.pendingEdits?.previewRowSeed() : undefined);
   local = createLocalState((value.state ?? {}) as Record<string, StateValue>, runtime.scope, runtime.storage, { index, localUndo: runtime.undoDraft === true && !!runtime.scope && runtime.mode==='live' && !runtime.pendingEdits && canUndoLocalDraft(value.root as Node), restore: initialReceipt?.state, restoreHash: initialReceipt?.stateHash, preferDraft: runtime.mode === 'live', liveDraftRows: runtime.mode === 'live' && !!runtime.scope && runtime.liveDraftRows === true && !runtime.pendingEdits });
  }
  const frameFactory=index&&record(value)?compileSignals(value.root as Node,index,rootOverflowFields(value)):undefined;
  let root: Node;
  try {
   root = validate(value, runtime, local, index);
  } catch (error) {
   // S3/D9 · 恢复值校验失败：回初值重试一次；仍失败才原文降级，草稿不能打烂整棵树。
   if (local && isRoomLocalState(local) && local.restoreReport.applied > 0 &&
       !(runtime?.mode === 'replay' && index?.draftRows && runtime.restoreReceipt?.state)) {
    local.resetToInitials();
    root = validate(value, runtime, local, index);
   } else throw error;
  }
  const identities = new IdentityRegistry();
  const profiles = compositionProfiles(root);
  const legacy = legacyTypesIn(value);
  const wrapperAttrs = legacy.length && runtime?.mode !== 'live' ? { class: 'g-composition', 'data-legacy-remediation': legacy.join(',') } : { class: 'g-composition' };
  if (!runtime || !local) return { ok: true, vnode: h('div', wrapperAttrs, [renderNode(root, undefined, undefined, undefined, undefined, undefined, undefined, identities, 'root', profiles)]), session: initialSession, pruned };
  const state = local;
  if (runtime.acceptEdits && runtime.mode === 'live' && runtime.scope && index) {
   runtime.acceptEdits.offer(value, root, state, index, runtime.isVisible);
   delete runtime.acceptEdits; // Never keep a prior parser alive through the settled view.
  }
  // 重渲染失败保留上一帧好树（freeze last-good）：玩家拖动让表达式除零、
  // when 转真后新分支非法时，界面不瞬间变原文；草稿与已填内容都在。
  const previewKeys = runtime === PREVIEW && previewStream ? slotKeysByRenderPath(previewStream) : undefined;
  // Preflight happened before mount; K3 may seed state in between. Retain the
  // fast path only for the first untouched mount. Later mounts must revalidate.
  let validationDirty = false, claimed = false;
  const unsubscribeValidation = state.onSnapshotChange?.(() => { validationDirty = true; });
  const mount = (): SurfaceMount => {
   const first = !claimed;
   claimed = true;
   const session = first ? initialSession : createSession();
   const frames=frameFactory?.();
   let lastGood: VNode | undefined, firstDraw = true;
   const draw = () => {
    try {
     if (first && firstDraw) unsubscribeValidation?.();
     if (!firstDraw || !first || validationDirty || !state.onSnapshotChange) validate(value, runtime, state, index);
     firstDraw = false;
     const undo=isRoomLocalState(state)?state.localUndo:undefined;
     const control=undo?.shown()&&session.isLive&&runtime.isVisible?.(root.id)===true
       ? h('div',{class:'g-local-draft-tools'},[h('button',{
         type:'button',class:'g-local-draft-undo',disabled:!undo.available(),
         onClick:(event:MouseEvent)=>{
          const source=event.currentTarget as HTMLElement|null;
          if(event.isTrusted&&source?.isConnected&&!source.closest('[inert]')&&session.isLive&&runtime.isVisible?.(root.id)===true)
            undo.apply(()=>!!validate(value,runtime,state,index));
         },
       },'撤回上一步')]) : null;
     const natureText = isRoomLocalState(state) && (state.has('内在性格') || state.has('外在性格'))
       ? synthesizeNaturePreview(state.get('内在性格'), state.get('外在性格'))
       : '';
     const naturePreview = natureText
       ? h('p', { class: 'g-nature-preview', role: 'status', 'aria-live': 'polite' }, natureText)
       : null;
     lastGood = h('div', wrapperAttrs, [renderNode(root, runtime, state, index, root, session, projection, identities, 'root', profiles, undefined, undefined, undefined, undefined, previewKeys, previewStream, frames), naturePreview, control]);
     return lastGood;
    } catch { return lastGood ?? rawText; }
   };
   return { session, draw, dispose: () => { if (first) unsubscribeValidation?.(); session.destroy(); } };
  };
  if (runtime === PREVIEW && surface) return { ok:true, vnode:h(surface, {mount}), state, session:initialSession };
  // The live morph keeps the Vue surface identity but owns a new authority lease.
  if (runtime.morphKeys || (runtime.scope && runtime.mode === 'live' && root.id && !runtime.incrementalPresentation)) return { ok: true, vnode: h(CompositionSurface, { mount }), state, session:initialSession, pruned };
  const wrapper = defineComponent({ name: 'GenuiBoundComposition', setup: () => {
   provideChartScope();
   const { session, draw, dispose } = mount();
   // 卸载即销毁会话：组件离场后授权清零，迟到事件不可达宿主。
   onUnmounted(dispose);
   // Explicit host-only experiment. Do not route when/projection/control bindings.
   // The old validator, state ownership and intent dispatch remain authoritative.
   if(!frameFactory && runtime.incrementalPresentation === true && runtime.mode === 'live' && !projection && !runtime.spiritStone && stableLeafDocument(value) && isRoomLocalState(state) && state.onSnapshotChange){
    const check=(resolve:(node:object,prop:string)=>ExpressionResult|undefined)=>{validate(value,runtime,state,index,resolve);};
    let frame=createLeafFrame(root,state,check,resolve=>prepareLeafValidation(value,runtime,state,index,resolve));
    if(frame){
     const status=shallowRef<'valid'|'invalid'|'legacy'>('valid');
     const revision=shallowRef(0);
     let disposed=false, generation=0;
     const active=(epoch:number)=>!disposed&&epoch===generation&&session.isLive&&drain.drain()&&epoch===generation&&status.value==='valid'&&session.isLive;
     const signals=new Map(frame.nodes.map(node=>[node,shallowRef(frame!.values(node)!)]));
     // A leaf wrapper has no DOM element of its own. Its component identity
     // stays stable while only its validated published props are replaced.
     const leafComponents=new Map<object,Component>();
     const route=(node:Node,path:string,basis?:string):VNode|undefined=>{
      const signal=signals.get(node);if(!signal)return undefined;
      let leaf=leafComponents.get(node);
      if(!leaf){const epoch=generation;leaf=defineComponent({name:'GenuiIncrementalLeaf',setup:()=>()=>renderNode(node,runtime,state,index,root,session,undefined,identities,path,profiles,basis,undefined,signal.value,()=>active(epoch))});leafComponents.set(node,leaf);}
      return h(leaf,{key:identities.issue(path,node.id)});
     };
     // Only schedule, never evaluate during a RoomState write/reset callback.
     const drain=createPresentationDrain(()=>{
      if(disposed||!frame)return;
      try{
       const next=frame.advance(check);
       if(!next.valid){if(status.value==='valid'){generation++;leafComponents.clear();}status.value='invalid';return;}
       for(const node of next.changed)signals.get(node)!.value=frame.values(node)!;
       status.value='valid';
      }catch{
       // Optimization failure is not validation success. Re-enter the original
       // renderer and validator; no candidate result can be published again.
       frame.dispose();frame=undefined;unsubscribe();drain.dispose();signals.clear();leafComponents.clear();status.value='legacy';
      }
     });
     const unsubscribe=state.onSnapshotChange(()=>{if(drain.mark())revision.value++;});
     const stop=watch(revision,()=>{drain.drain();},{flush:'pre'});
     onBeforeUnmount(()=>{disposed=true;stop();unsubscribe();drain.dispose();frame?.dispose();frame=undefined;signals.clear();leafComponents.clear();});
     let lastFrame: VNode | undefined;
     return ()=>{
      if(status.value==='invalid')return lastFrame ?? rawText;
      if(status.value==='legacy'){
       try{validate(value,runtime,state,index);lastFrame=h('div',wrapperAttrs,[renderNode(root,runtime,state,index,root,session,projection,identities,'root',profiles)]);return lastFrame;}catch{return lastFrame ?? rawText;}
      }
      const epoch=generation;
      lastFrame=h('div',wrapperAttrs,[renderNode(root,runtime,state,index,root,session,undefined,identities,'root',profiles,undefined,route,undefined,()=>active(epoch))]);
      return lastFrame;
     };
    }
   }
   return draw;
  } });
  return { ok: true, vnode: h(wrapper), state, session:initialSession, pruned };
 }
 catch (error) { allocatedSession?.destroy(); return { ok: false, text: rawText, errors: [error instanceof Error ? error.message : 'invalid composition'], pruned: prunedOf(value) }; }
}
