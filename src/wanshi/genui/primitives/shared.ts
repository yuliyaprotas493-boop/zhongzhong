import type { BranchView } from '../renderer/branchView';
import { frameText } from './frameText';
import { createGridView, tableCell } from './gridView';
import { createPanelSwipe } from './panelSwipe';
import { intentPress } from './intentPress';
import { rangeEvents } from './rangeGesture';
import NativeModal from './NativeModal';
import Carousel from './Carousel'
import { localRail } from './localRail';
import { seriesKind } from './measureFlow';
import { sourceText } from './sourceText';
import { inlineCopy } from './inlineCopy';
import { ArtifactCopyButton } from './artifactCopy';
import { layoutRootAttributes, layoutGap } from '../art-policy/compositionLayout';
import { defineComponent, getCurrentInstance, inject, h, cloneVNode, isVNode, withDirectives, onMounted, onUnmounted, ref, type PropType, type VNodeChild } from 'vue';
import { COMPONENT_REGISTRY, REQUIRED_PROPS, type ComponentType } from '../schema';
import './primitives.css';
import { isQuantity, measureCopy, tableMeasure } from '../art-policy/measure';
import { vSelectionGlide } from '../../ui/selectionGlide';
import { isAuthorizedImage } from '../validation/data';
import { clearBlockState, loadBlockState, saveBlockState, type InteractionStorage } from '../interactionStore';
import { normalizeChoiceLabel } from '../../protocol/labelNormalize';
import { renderSwatch, renderMaterial } from './materialView';
import { renderScene, renderFChart, renderMotif, useChartSelection } from './sceneView';
import { renderInspect, renderMedia } from './inspectMedia';
import { gaugePresentation, optionMeasure } from '../art-policy/presentation';

const spaces = ['0px', 'var(--space-1)', 'var(--space-2)', 'var(--space-3)', 'var(--space-4)', 'var(--space-6)', 'calc(var(--space-4) * 2)'];
const space = (n: unknown) => spaces[typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < spaces.length ? n : 0];
const arr = (v: unknown): any[] => Array.isArray(v) ? v : [];
const str = (v: unknown) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';
const obj = (v: unknown): Record<string, any> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, any> : {};
const number = (v: unknown, fallback = 0) => typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const iconPaths: Record<string, string> = { check: 'M4 12l5 5L20 6', close: 'M5 5l14 14M19 5L5 19', info: 'M12 11v6M12 7h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0', warning: 'M12 3L2 21h20L12 3zm0 6v5m0 3h.01', help: 'M9 9a3 3 0 1 1 5 2.2c-1.3 1-2 1.5-2 3M12 18h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14m5 12 4 4', 'chevron-left': 'M15 5l-7 7 7 7', 'chevron-right': 'M9 5l7 7-7 7', 'chevron-down': 'M5 9l7 7 7-7', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14' };
const glyphPaths: Record<string, string> = { currency: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v10M9 9.5c.8-.8 5.2-.8 6 0M9 14.5c.8.8 5.2.8 6 0', key: 'M14 10a4 4 0 1 0 3 3L21 9v3h-3v3h-3l-1.5-1.5', letter: 'M3 6h18v12H3zM3 7l9 6 9-6', book: 'M5 4h13a1 1 0 0 1 1 1v15H6a1 1 0 0 1-1-1zM5 18a1 1 0 0 1 1-1h13', person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21c1-4 4-6 8-6s7 2 8 6', house: 'M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6', moon: 'M20 14A8 8 0 1 1 10 4a6.5 6.5 0 0 0 10 10', sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10M12 2v3M12 19v3M2 12h3M19 12h3M4.5 4.5l2 2M17.5 17.5l2 2M19.5 4.5l-2 2M6.5 17.5l-2 2', rain: 'M7 15a5 5 0 1 1 1-9.9A6 6 0 0 1 19 8a4 4 0 0 1-1 7M8 18l-1 3M12 18l-1 3M16 18l-1 3', water: 'M12 3c3 4.5 6 8 6 11a6 6 0 1 1-12 0c0-3 3-6.5 6-11', leaf: 'M5 19C5 10 11 4 20 4c0 9-6 15-15 15M5 19c3-6 7-10 12-12', fire: 'M12 3c1 4-4 6-4 10a4.5 4.5 0 0 0 9 0c0-2-1-3.5-2-5-.3 1.5-1 2.5-2 3 .5-3 0-6-1-8', bag: 'M5 8h14l-1 13H6zM9 8V6a3 3 0 0 1 6 0v2', clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 7v5l3 2', compass: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M15 9l-2 6-4-1 2-6z', mountain: 'M3 20L9 8l4 6 3-4 5 10z', lock: 'M6 11h12v10H6zM9 11V8a3 3 0 0 1 6 0v3M12 15v2', document: 'M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5', fabric: 'M4 5c3-2 5 2 8 0s5 2 8 0v14c-3 2-5-2-8 0s-5-2-8 0zM4 12c3-2 5 2 8 0s5 2 8 0', stone: 'M6 19l-2-8 6-6h7l4 7-4 7zM4 11h17M10 5l2 7 3 7', tool: 'M14 7a4 4 0 0 1 5.6-3.6L16 7l1 3 3.6-3.6A4 4 0 0 1 17 12L8 21l-3-3z', sword: 'M5 19L17 7M14 4l6 6-3 1-4-4zM4 15l5 5M7 12l5 5', food: 'M7 3v7M4 3v4a3 3 0 0 0 6 0V3M7 10v11M17 3c-2 3-2 7 0 9v9M17 3v18', pin: 'M12 21s-6-5.5-6-10a6 6 0 1 1 12 0c0 4.5-6 10-6 10M12 13a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5' };
const icon = (name: unknown, label?: unknown, size?: unknown, tone?: unknown) => h('svg', { class: ['g-icon', `g-size-${str(size)}`, `g-tone-${str(tone)}`], viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'aria-hidden': label ? undefined : 'true', role: label ? 'img' : undefined, 'aria-label': label ? str(label) : undefined }, [h('path', { d: iconPaths[str(name)] || glyphPaths[str(name)] || '' })]);
const options = (p: Record<string, any>) => arr(p.options).map(obj);
// D2：选项 label 里的协议分隔符 :: 不露给玩家，换成间隔号。
const optText = (v: unknown) => str(v).replace(/\s*::\s*/g, ' · ');
const common = (p: Record<string, any>) => ({ name: str(p.name), disabled: p.disabled === true });
export type PrimitiveEvent = { component: ComponentType; name: string; prop: string; value: unknown; userInitiated: true; action?: unknown; direction?: 'previous' | 'next'; editGroup?:symbol };
export type PrimitiveHandlers = { groupUndoEdit?:boolean; onAction?: (event: PrimitiveEvent) => void; onInput?: (event: PrimitiveEvent) => void; assets?: unknown; mediaHost?: unknown; chartChoices?: Map<string,string>; chartInput?: 'local' | 'read-only'; awaitingTurn?:boolean; gridInputPending?:boolean; gridView?:ReturnType<typeof createGridView>; panelSwipe?:ReturnType<typeof createPanelSwipe> };
const editFocus=new WeakMap<EventTarget,symbol>();
const editEvents={
 onFocus:(e:FocusEvent)=>{if(e.currentTarget)editFocus.set(e.currentTarget,Symbol());},
 onBlur:(e:FocusEvent)=>{if(e.currentTarget)editFocus.delete(e.currentTarget);},
};
function editGroup(e:Event,h?:PrimitiveHandlers):Partial<PrimitiveEvent>{
 return h?.groupUndoEdit&&e.currentTarget?{editGroup:editFocus.get(e.currentTarget)}:{};
}
const report = (handlers: PrimitiveHandlers | undefined, channel: 'onAction' | 'onInput', component: ComponentType, p: Record<string, any>, prop: string, value: unknown, extra: Partial<PrimitiveEvent> = {}) => { if (p.disabled !== true) handlers?.[channel]?.({ component, name: str(p.name), prop, value, userInitiated: true, ...extra }); };
// interactfix-06：控件固定可见标签。优先 props.label（Slider 有此字段，其余 schema 暂无），
// 无则从 name 派生（snake/kebab/camel 拆词，中文原样），再无给类型兜底词；
// aria-label 与可见标签同文，不只靠 placeholder。Popup 不在此列（B 路）。
const FIELD_FALLBACK: Record<string, string> = { Input: '输入', Textarea: '输入', Select: '选择', Slider: '数值', Radio: '选择', Checkbox: '选择', Segmented: '选择' };
// beauty-01：界面永不露英文 key。name 只作内部绑定，不参与可见标签与 aria。
// 顺序：props.label（人话）→ 含中文的 placeholder → 含中文的 name（模型偶尔把中文当键）→ 类型兜底词。
// 纯英文/数字/下划线 name 一律不显示；宿主用相邻中文文本补标签（见 normalizeComposition.adoptSiblingLabels）。
const hasCJK = (v: string): boolean => /[\u3400-\u9fff\uf900-\ufaff]/.test(v);
const fieldLabel = (type: string, p: Record<string, any>): string => {
 const explicit = str(p.label).trim();
 if (explicit) return explicit;
 const placeholder = str(p.placeholder).trim();
 if (placeholder && hasCJK(placeholder) && placeholder.length <= 24) return placeholder;
 const name = str(p.name).trim();
 if (name && hasCJK(name) && name.length <= 24) return name;
 return FIELD_FALLBACK[type] ?? '输入';
};
const fieldWrap = (type: string, p: Record<string, any>, control: VNodeChild): VNodeChild => {
 const label = fieldLabel(type, p);
 const repeatHint = (type === 'Input' || type === 'Textarea') && label === str(p.placeholder).trim();
 // A locked native input cannot be scrolled. Show the same value as wrapping
 // text; an empty select is not its placeholder. Keep the original control.
 const archive = getCurrentInstance() && inject<(() => boolean) | null>('wanshi:archive', null)?.();
 let record: VNodeChild = null;
 if (archive) {
  const value = str(p.value);
  const text = type === 'Select' ? optText(options(p).find(o => !o.disabled && value && str(o.value) === value)?.label) : value;
  record = h('span', { class: 'g-review-value', dir: 'auto', 'data-copy': measureCopy(text) }, text.trim() ? text : '—');
 }
 return h('label', { class: ['g', 'g-field'], 'data-repeat-hint': repeatHint ? '' : undefined, 'data-field-kind': type.toLowerCase(), 'data-copy': measureCopy(label) }, [h('span', { class: 'g-field-label' }, label), control, record]);
};
// One native option path, including archived Segmented controls. DOM radio names
// belong to a component instance; the original protocol name is still sent by report().
const group = (p: Record<string, any>, type: 'Checkbox' | 'Radio' | 'Segmented', handlers?: PrimitiveHandlers) => {
 const rawLabel = fieldLabel(type, p);
 const multi = type === 'Checkbox';
 const segmented = type === 'Segmented';
 const isOuterNature = multi && str(p.name) === '外在性格';
 const maxPick = isOuterNature ? 2 : Infinity;
 const picked = multi ? arr(p.value) : [];
 const label = isOuterNature ? `${rawLabel}（已选 ${picked.length}/${maxPick}）` : rawLabel;
 const instance = getCurrentInstance();
 const name = !multi && instance ? `choice-${instance.uid}-${str(p.name)}` : str(p.name);
 const choices = options(p);
 const controls = choices.map(o => {
  const isChecked = multi ? picked.includes(o.value) : p.value === o.value;
  const overCap = multi && !isChecked && picked.length >= maxPick;
  const disabled = p.disabled === true || o.disabled === true || overCap;
  const text = optText(o.label);
  const onChange = (event: Event) => {
   if (disabled) return;
   const checked = (event.target as HTMLInputElement).checked;
   if (multi && checked && picked.length >= maxPick) return;
   const rest = multi ? picked.filter(v => v !== o.value) : [];
   const value = multi ? (checked ? [...rest, o.value] : rest) : o.value;
   report(handlers, 'onInput', type, p, 'value', value);
  };
  return h('label', { key: str(o.value), class: 'g-option', 'data-measure': optionMeasure(text) }, [
   h('input', { name, disabled, type: multi ? 'checkbox' : 'radio', value: str(o.value),
    'aria-label': text || undefined, checked: isChecked,
    onChange: !disabled && handlers?.onInput ? onChange : undefined }),
   h('span', text),
  ]);
 });
 return h('div', { class: ['g', 'g-field'], role: multi ? 'group' : 'radiogroup', 'aria-label': label }, [
  h('span', { class: 'g-field-label' }, label),
  withDirectives(h('div', {
   class: segmented ? ['g', 'g-segmented', `g-tone-${str(p.tone)}`, 'g-options', 'g-layout-row'] : ['g-options', `g-layout-${str(p.layout)}`],
   'data-many': multi && !p.disabled && choices.filter(o => !o.disabled).length > 1 ? '' : undefined,
   'data-flow': segmented ? undefined : p.layout || 'auto',
  }, controls), [[vSelectionGlide, multi ? 'multi' : 'single']]),
 ]);
};

// Only registered, bounded presentation tokens become CSS. Explicit intent wins
// over heuristic host styling; absent values preserve historical rendering.
const copyInk = { default:'var(--universal-ink)', muted:'var(--universal-muted)', accent:'var(--universal-accent)' } as const;
const copyScale = { sm:'var(--g-text-small)', md:'var(--g-text-size)', lg:'var(--g-text-lead)' } as const;
const metricScale = { sm:'var(--g-value-size)', md:'var(--g-value-normal)', lg:'var(--g-value-focus)' } as const;
const copyWeight = { normal:'var(--weight-regular)', medium:'var(--weight-medium)', strong:'var(--weight-semibold)' } as const;
function token<T extends Record<string,string>>(values:T, key:unknown):string|undefined {
 return typeof key==='string' && Object.hasOwn(values,key) ? values[key as keyof T] : undefined;
}
function copyStyle(p:Record<string,unknown>) {
 return { color:token(copyInk,p.tone), fontSize:token(copyScale,p.size), fontWeight:token(copyWeight,p.weight), textAlign:token({start:'start',center:'center',end:'end'},p.textAlign) };
}
export function render(type: ComponentType, p: Record<string, any>, children: VNodeChild[], handlers?: PrimitiveHandlers) : VNodeChild {
 const cls = ['g', `g-${type.toLowerCase()}`, `g-tone-${str(p.tone)}`];
 const surface = p.surface ?? (type === 'Card' ? 'surface' : 'none');
 const boundary = surface === 'surface' || surface === 'paper' || p.border === true;
 const box = { padding: p.padding === undefined ? (boundary ? space(3) : undefined) : space(p.padding), background: surface === 'paper' ? 'var(--universal-paper)' : surface === 'surface' ? 'var(--g-skin-surface,var(--universal-surface))' : undefined, border: p.border === true ? '1px solid var(--universal-line)' : undefined };
 const gap = space(layoutGap(type, p.gap));
 const part = p.artifactMark === 'document' ? undefined : p.artifactMark;
 const growVal = typeof p.grow === 'number' && [1, 2, 3].includes(p.grow) ? p.grow : undefined;
 const spanVal = typeof p.span === 'number' && [1, 2, 3, 4].includes(p.span) ? p.span : undefined;
 const layoutCls = [...cls, ...(growVal ? ['g-grow'] : []), ...(spanVal ? ['g-span'] : [])];
 const layoutStyle = { ...(growVal ? { '--g-grow': growVal } : {}), ...(spanVal ? { '--g-span': spanVal } : {}) };
 const maxWidths: Record<string, string> = { narrow: '28rem', prose: '65ch', wide: '54rem' };
 switch(type) {
 case 'Container': case 'Card': {
  const isDraftDocument=p.artifactMark==='draft-document'&&typeof p.artifactDraftGrant==='function';
  const copyTitle = type === 'Container' && (p.artifactMark === 'document'||isDraftDocument) ? str(p.artifactTitle).trim() : '';
  return h(copyTitle ? 'article' : 'div', { class: [...layoutCls, boundary && type !== 'Card' ? 'g-card' : ''],
   'aria-label': copyTitle || undefined, 'data-artifact-document': copyTitle ? '' : undefined, 'data-boundary': boundary ? 'explicit' : undefined, 'data-surface': surface,
   style: { ...box, ...layoutStyle, maxWidth: maxWidths[p.maxWidth], gap: p.gap === undefined ? undefined : gap } }, copyTitle ? [
   h('header', { class: 'g-artifact-head' }, [
    h('h2', { class: ['g-title', 'g-artifact-title'] }, copyTitle),
    h(ArtifactCopyButton, { title: copyTitle, draftGrant:isDraftDocument?p.artifactDraftGrant:undefined }),
   ]), ...children,
  ] : children);
 }
 case 'Row': case 'Column': case 'Grid': return h('div', { class: layoutCls, style: { ...layoutStyle, gap, alignItems: ({start:'flex-start',center:'center',end:'flex-end',stretch:'stretch',baseline:'baseline'} as Record<string,string>)[p.align], justifyContent: ({start:'flex-start',center:'center',end:'flex-end',between:'space-between'} as Record<string,string>)[p.justify], flexWrap: p.wrap === true ? 'wrap' : undefined, '--g-gap': type === 'Grid' ? gap : undefined, '--g-columns': type === 'Grid' ? Math.max(1, Math.min(4, Math.trunc(number(p.columns, 1)))) : undefined } }, children);
 case 'Stack': return h('div', { class: [...cls, `g-stack-${['start','center','end','stretch'].includes(p.align) ? p.align : 'stretch'}`] }, children.map(child => h('div', { class: 'g-stack-item' }, [child])));
 case 'Flow': return h('div', { class: cls, style: { display: 'flex', flexWrap: 'wrap', gap, alignItems: ({start:'flex-start',center:'center',end:'flex-end',stretch:'stretch'} as Record<string,string>)[p.align] } }, children);
 case 'ScrollArea': return p.direction === 'horizontal'
   ? localRail('横向内容', { class: cls }, children)
   : h('div', { class: cls, style: { maxHeight: ({sm:'192px',md:'320px',lg:'480px'} as Record<string,string>)[p.maxHeight] ?? '320px', maxWidth: '100%', overflowX: 'hidden', overflowY: 'auto' } }, children);
 case 'AspectRatio': { const ratio = ({'1:1':'1 / 1','3:4':'3 / 4','2:3':'2 / 3','4:3':'4 / 3','16:9':'16 / 9','21:9':'21 / 9'} as Record<string,string>)[p.ratio]; return h('div', { class: [...cls, ratio ? 'g-aspect-fixed' : ''], style: { aspectRatio: ratio } }, children); }
 case 'Divider': return h('div', { class: [...cls, p.orientation === 'vertical' ? 'g-vertical' : ''], role: 'separator', 'aria-orientation': p.orientation === 'vertical' ? 'vertical' : 'horizontal', style: p.orientation === 'vertical' ? { marginInline: space(p.space) } : { marginBlock: space(p.space) } });
 case 'Spacer': return h('div', { class: cls, 'aria-hidden': 'true', style: { flex: p.grow === true ? '1 1 auto' : `0 0 ${space(p.size)}`, minHeight: space(p.size), minWidth: space(p.size) } });
 case 'Carousel': {
  const last = Math.max(0, children.length - 1);
  const i = Math.min(last, Math.max(0, Math.trunc(number(p.index))));
  const button = (direction: 'previous' | 'next') => {
   const disabled = !handlers?.onAction || p.disabled === true || children.length < 2 || (!p.loop && (direction === 'previous' ? i === 0 : i === last));
   const next = direction === 'previous' ? (i === 0 ? last : i - 1) : (i === last ? 0 : i + 1);
   return h('button', { type: 'button', disabled, 'aria-label': direction === 'previous' ? 'Previous' : 'Next', onClick: () => { if (!disabled) report(handlers, 'onAction', type, p, 'index', next, { direction }); } }, direction === 'previous' ? '‹' : '›');
  };
  return h('div', { class: [...cls, `g-height-${str(p.height)}`] }, [h(Carousel,{items:children,index:i,locked:p.disabled===true,loop:p.loop===true,onSettle:(n:number)=>{if(handlers?.onAction)report(handlers,'onAction',type,p,'index',n,{direction:n>i?'next':'previous'})}}), p.controls ? h('div', { class: 'g-carousel-controls' }, [button('previous'), button('next')]) : null]);
 }
 case 'Collapse': return h('details', { class: cls, open: p.open === true }, [h('summary', handlers?.onInput ? { onClick: (event: Event) => { event.preventDefault(); report(handlers, 'onInput', type, p, 'open', p.open !== true); } } : {}, [p.icon ? icon(p.icon) : null, str(p.label)]), ...children]);
 case 'Text': return h('p', { 'data-artifact-part': part, class: [...cls,str(p.text).length>18?'g-long':''], 'data-copy': measureCopy(str(p.text)), 'data-inline-copy':p.format==='inline'?'':undefined, style:copyStyle(p) }, inlineCopy(p.text,p.format,true));
 case 'Title': return h(p.level === 1 ? 'h1' : p.level === 3 ? 'h3' : 'h2', { 'data-artifact-part': part, class: cls, 'data-copy': measureCopy(str(p.text)), style:copyStyle(p) }, str(p.text));
 case 'Caption': return h('small', { 'data-artifact-part': part, class: cls, 'data-copy': measureCopy(str(p.text)), style:copyStyle(p) }, sourceText(p.text));
 case 'Label': return h('span', { class: cls }, str(p.text));
 case 'Value': return h('span', { class: cls }, [str(p.value), p.unit ? ` ${str(p.unit)}` : '', typeof p.delta === 'number' ? ` (${p.delta > 0 ? '+' : ''}${str(p.delta)})` : '']);
 case 'Quote': return h('blockquote', { 'data-artifact-part': part, class: cls, 'data-inline-copy':p.format==='inline'?'':undefined }, [h('p', inlineCopy(p.text,p.format)), p.source ? h('cite', sourceText(p.source,true)) : null]);
 case 'Emphasis': return h('span', { 'data-artifact-part': part, class: [...cls, `g-emphasis-${str(p.style)}`] }, str(p.text));
 case 'Button': {
  // interactfix-07：长标签拆分——按钮只留动作短标签，条件/后果移按钮外说明完整保留；
  // aria-label 用原文全称（以可见短标签开头），无障碍树不丢信息。
  const rawLabel = str(p.label);
  const { buttonLabel, description } = normalizeChoiceLabel(rawLabel);
  const run = () => report(handlers, 'onAction', type, p, 'action', p.action, { action: p.action });
  const trigger = !handlers?.onAction ? {} : p.action?.type === 'submitIntent'
    ? intentPress(p.action, rawLabel, run) : { onClick: run };
  const awaiting = handlers?.awaitingTurn === true && p.disabled === true && p.action?.type === 'submitIntent';
  const button = h('button', { class: [...cls, `g-variant-${str(p.variant)}`, `g-size-${str(p.size)}`], type: 'button', 'data-submit': p.action?.type === 'submitIntent' ? '' : undefined, disabled: p.disabled === true, 'aria-label': description ? rawLabel.trim() : undefined,
   'aria-description': awaiting ? '本轮尚未完成，暂不能确认。' : undefined, ...trigger },
   [buttonLabel, ...children, awaiting ? h('span',{class:'g-button-waiting','aria-hidden':'true'},'等本轮完成') : null]);
  return description ? h('span', { class: ['g', 'g-button-wrap'] }, [button, h('span', { class: 'g-button-description' }, description)]) : button;
 }
 case 'Input': return fieldWrap(type, p, h('input', { class: cls, ...common(p), ...(handlers?.groupUndoEdit?editEvents:{}), type: p.type === 'number' ? 'number' : 'text', step: p.type === 'number' ? 'any' : undefined, value: str(p.value), placeholder: str(p.placeholder), 'aria-label': fieldLabel(type, p), maxlength: typeof p.maxLength === 'number' ? p.maxLength : undefined, required: p.required === true, ...(handlers?.onInput ? { onInput: (event: Event) => { const target = event.target as HTMLInputElement; if (p.type === 'number' && target.validity?.badInput) return; report(handlers, 'onInput', type, p, 'value', p.type === 'number' && target.value !== '' ? target.valueAsNumber : target.value,editGroup(event,handlers)); } } : {}) }));
 case 'Textarea': return fieldWrap(type, p, h('textarea', { class: cls, ...common(p), ...(handlers?.groupUndoEdit?editEvents:{}), value: str(p.value), placeholder: str(p.placeholder), 'aria-label': fieldLabel(type, p), rows: number(p.rows, 3), maxlength: typeof p.maxLength === 'number' ? p.maxLength : undefined, required: p.required === true, ...(handlers?.onInput ? { onInput: (event: Event) => report(handlers, 'onInput', type, p, 'value', (event.target as HTMLTextAreaElement).value,editGroup(event,handlers)) } : {}) }));
 case 'Radio': case 'Checkbox': case 'Segmented': return group(p, type, handlers);
 case 'Slider': {
  const min = number(p.min), max = number(p.max, 100), value = number(p.value, min);
  const ratio = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0;
  // The native range owns keyboard, touch and the value. A single painted track
  // replaces the duplicate preview; the native input still reports the same event.
  return h('label', { class: cls }, [
   h('span', { class: 'g-field-label' }, fieldLabel(type, p)),
   h('input', { ...common(p), type: 'range', 'aria-label': fieldLabel(type, p), 'aria-valuetext': value + str(p.unit), min, max, step: number(p.step, 1), value,
    style: { '--range-fill': `${ratio * 100}%` },
    ...(handlers?.onInput ? rangeEvents((event: Event,editGroup?:symbol) => {
     const target = event.target as HTMLInputElement;
     report(handlers, 'onInput', type, p, 'value', target.valueAsNumber,{editGroup});
    },handlers.groupUndoEdit) : {}) }),
   h('output', value + str(p.unit)),
  ]);
 }
 case 'Select': return fieldWrap(type, p, h('select', { class: cls, ...common(p), value: str(p.value), 'aria-label': fieldLabel(type, p), ...(handlers?.onInput ? { onChange: (event: Event) => { const target = event.target as HTMLSelectElement; if (!options(p).some(o => str(o.value) === target.value && o.disabled !== true)) return; report(handlers, 'onInput', type, p, 'value', target.value); } } : {}) }, [p.placeholder || p.value === '' ? h('option', { value: '', disabled: true, selected: !p.value }, str(p.placeholder || '请选择')) : null, ...options(p).map(o => h('option', { value: str(o.value), disabled: o.disabled === true, selected: p.value === o.value }, optText(o.label)))]));
 case 'Icon': return icon(p.name, p.label, p.size, p.tone);
 case 'Image': return h('span', { class: cls }, str(p.alt) || str(p.caption));
 case 'Shape': { const paths: Record<string,string> = { line: 'M2 12h20', arrow: 'M2 12h19m-6-6 6 6-6 6', circle: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', rect: 'M3 4h18v16H3z', triangle: 'M12 3L2 21h20z', dot: 'M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4' }; return h('svg', { class: cls, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', role: p.label ? 'img' : undefined, 'aria-label': p.label ? str(p.label) : undefined, 'aria-hidden': p.label ? undefined : 'true' }, [h('path', { d: paths[str(p.kind)] || '' })]); }
 case 'Progress': {
  const view = gaugePresentation(p.value,p.max,p.unit);
  return h('div', { class: cls, 'data-information': view.kind }, [p.label ? h('span', str(p.label)) : null,
   view.kind === 'gauge' ? h('progress', { value:view.value,max:view.max,'aria-label': str(p.label)||'进度','aria-valuetext':view.text }) : null,
   p.showValue || view.kind !== 'gauge' ? h('span', {class:'g-gauge-value'},view.text) : null]);
 }
 case 'StatusBadge': return h('span', { class: [...cls, `g-status-${str(p.tone)}`] }, [p.icon ? icon(p.icon) : null, str(p.label)]);
 case 'Chart': {
  const labels = arr(p.labels); const series = arr(p.data).map(obj);
  const values = series.flatMap(s => arr(s.values).map(v => number(v)));
  const scale = Math.max(1, number(p.max), ...values.map(Math.abs));
  const low = Math.min(0, ...values); const high = Math.max(0, number(p.max), ...values);
  const span = high - low || 1; const y = (v: number) => 90 - (v - low) / span * 80; const baseline = y(0);
  const count = Math.max(1, labels.length); const paths: VNodeChild[] = [];
  if (p.kind === 'bar') series.forEach((s, j) => arr(s.values).slice(0, count).forEach((v, i) => { const valueY = y(number(v)); const height = Math.abs(baseline - valueY); paths.push(h('rect', { x: (i + j / Math.max(series.length, 1)) * 100 / count, y: Math.min(baseline, valueY), width: 80 / count / Math.max(series.length, 1), height, fill: 'currentColor', opacity: 1 - j / Math.max(series.length, 1) * .6 })); }));
  if (p.kind === 'line' || p.kind === 'radar') series.forEach((s, j) => { const vals = arr(s.values).slice(0, count); const points = vals.map((v, i) => { if (p.kind === 'radar') { const angle = 2 * Math.PI * i / count - Math.PI / 2; const radius = (low < 0 ? (number(v) - low) / span : number(v) / scale) * 40; return `${50 + radius * Math.cos(angle)},${50 + radius * Math.sin(angle)}`; } return `${count === 1 ? 50 : i * 100 / (count - 1)},${y(number(v))}`; }).join(' '); paths.push(h(p.kind === 'radar' ? 'polygon' : 'polyline', { points, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, opacity: 1 - j / Math.max(series.length, 1) * .6 })); if (p.kind === 'line' && vals.length === 1) paths.push(h('circle', { cx: 50, cy: y(number(vals[0])), r: 1.5, fill: 'currentColor' })); });
  if (p.kind === 'pie') { const vals = series.map(s => Math.max(0, number(arr(s.values)[0]))); const total = vals.reduce((a, b) => a + b, 0); let offset = 0; vals.forEach((v, i) => { const fraction = total ? v / total : 0; paths.push(h('circle', { cx: 50, cy: 50, r: 35, fill: 'none', stroke: 'currentColor', 'stroke-width': 30, 'pathLength': 100, 'stroke-dasharray': `${fraction * 100} ${100 - fraction * 100}`, 'stroke-dashoffset': -offset * 100, opacity: 1 - i / Math.max(vals.length, 1) * .6, transform: 'rotate(-90 50 50)' })); offset += fraction; }); }
  return h('figure', { class: [...cls, `g-height-${str(p.height)}`] }, [h('svg', { class: 'g-chart-graphic', viewBox: '0 0 100 100', role: 'img', 'aria-label': str(p.kind) }, paths), localRail('图表数据', { class: 'g-chart-scroll' }, [h('table', [h('thead', [h('tr', [h('th'), ...labels.map(x => h('th', str(x)))])]), h('tbody', series.map(s => h('tr', [h('th', str(s.label)), ...labels.map((_, i) => h('td', str(arr(s.values)[i])))])))])]), p.legend ? h('figcaption', series.map(s => str(s.label)).join(' · ')) : null]); }

 case 'List': return h(p.ordered === true ? 'ol' : 'ul', { class: [...cls, p.dense ? 'g-dense' : '', p.divider ? 'g-list-divider' : ''] }, children.map(c => h('li', [c])));
 case 'Table': case 'DataGrid': {
  if (type==='DataGrid' && (p.explore===true || p.view==='list' || p.orderBy!==undefined || p.filterBy!==undefined)) {
    return (handlers?.gridView??createGridView())({...p,columns:arr(p.columns),rows:arr(p.rows),inputPending:handlers?.gridInputPending},cls);
  }
  const columns = arr(p.columns), rows = arr(p.rows);
  const { tracks, min } = tableMeasure(columns, rows);
  const first = columns[0]?.key;
  const seen = new Map<string, number>();
  const label = str(p.caption) || columns.map(c => str(c.label)).join('、');
  const region = localRail(label, { class: ['g-table-scroll', { 'g-comparison-tall': rows.length >= 16 }] }, [
   h('table', { 'data-artifact-part': type === 'Table' && !p.caption ? part : undefined, class: [...cls, 'g-table', p.dense ? 'g-dense' : ''], 'aria-label': p.caption ? label : undefined, style: { minWidth: min, tableLayout: 'fixed' } }, [
    h('colgroup', tracks.map(t => h('col', { style: { width: t.width } }))),
    h('thead', [h('tr', columns.map((c, i) => h('th', { scope: 'col', class: 'g-align-' + tracks[i]!.align }, str(c.label))))]),
    h('tbody', rows.map((row,index) => {
      const identity = typeof first === 'string' ? str(row[first]) : '';
      const order = seen.get(identity) ?? 0; seen.set(identity, order + 1);
      return h('tr', { key: JSON.stringify([identity, order]) }, columns.map((c, i) => {
        const heading = i === 0 && !isQuantity(row[c.key]);
        const v = row[c.key];
        const text = typeof v === 'boolean' ? (v ? '是' : '否') : p.frameReadout?.[index]?.has(c.key) && typeof v === 'number' ? frameText(v) : str(v);
        return h(heading ? 'th' : 'td', { scope: heading ? 'row' : undefined, class: 'g-align-' + tracks[i]!.align, 'data-number': isQuantity(v) ? '' : undefined }, tableCell(text));
      }));
    })),
   ]),
  ], 'comparison');
  // Keep the heading on the reading surface, outside the rail's moving edge masks.
  if (type === 'Table' && !p.caption) return region;
  return h('figure', { class: 'g-datagrid-wrap', 'data-artifact-part': part }, [
   p.caption ? h('div', {class:'g-data-head'}, [h('strong',label)]) : null,
   region,
   type === 'DataGrid' && p.source ? h('figcaption', { class: 'g-datagrid-source' }, sourceText(p.source,true)) : null,
  ]);
 }
 case 'Popup': {
  if (p.open !== true) return null;
  // 默认可关：只有模型显式 dismissible:false 才不可关。无关闭配置时也必须有 ×/Esc/外点，
  // 不能把玩家困在弹层里。
  const closable = true;
  const close = () => { if (handlers?.onAction) report(handlers, 'onAction', type, p, 'open', false); };
  return h(NativeModal, { class: [...cls, 'g-popup', 'g-native-modal', `g-placement-${str(p.placement)}`], label: str(p.title), closable, onDismiss:close },
   {default:()=>[h('div', { class: 'g-popup-content' }, [h('h2', str(p.title)), ...[h('button', { class: 'g-popup-close', type: 'button', disabled: !closable, 'aria-label': '关闭', onClick: close }, '×')], ...children])]});
 }
 case 'Metric': {
  const delta = typeof p.delta === 'number' && Number.isFinite(p.delta) ? p.delta : undefined;
  // Keep the legacy no-unit node shape. A unit belongs to the
  // reading, not to its explanatory note. Explicit semantic tone wins over sign.
  const reading = h('span', { class: 'g-metric-value', style:{fontSize:token(metricScale,p.size),color:token(copyInk,p.tone),lineHeight:p.size==='lg'?'1.25':undefined} }, p.frameReadout&&typeof p.value==='number'?frameText(p.value):str(p.value));
  const unit = str(p.unit);
  const deltaRole = ['neutral','positive','negative'].includes(p.deltaTone) ? p.deltaTone : delta === undefined || delta === 0 ? 'neutral' : delta > 0 ? 'positive' : 'negative';
  return h('span', { class: [...cls, p.direction === 'vertical' ? 'g-metric-vertical' : ''], 'data-direction': p.direction }, [
   h('span', { class: 'g-metric-label' }, str(p.label)),
   unit ? h('span', { class: 'g-metric-reading' }, [reading, h('span',{class:'g-metric-unit'},unit)]) : reading,
   delta !== undefined ? h('span', { class: ['g-metric-delta', deltaRole === 'positive' ? 'g-delta-up' : deltaRole === 'negative' ? 'g-delta-down' : 'g-delta-neutral'], 'data-j-role': deltaRole === 'neutral' ? undefined : deltaRole }, `${delta > 0 ? '+' : ''}${str(delta)}`) : null,
   p.note ? h('span', { class: 'g-metric-note' }, str(p.note)) : null,
  ]);
 }
 case 'Switcher': case 'Levels': {
  const labels = arr(p.labels).map(str).slice(0, 8);
  const count = Math.max(labels.length, children.length);
  const i = Math.min(Math.max(0, count - 1), Math.max(0, Math.trunc(number(p.index))));
  // Gestures and keys select the same already-authorized tab as a direct press.
  // No simulated click, independent state, submission or automatic page scroll.
  const choose = (k: number) => report(handlers, 'onAction', type, p, 'index', k);
  const canPage = type === 'Switcher' && !!handlers?.panelSwipe && !!handlers.onAction && p.disabled !== true &&
    count >= 2 && count <= 8 && labels.length === count && children.length === count;
  const swipe = handlers?.panelSwipe;
  if (!canPage) swipe?.cancel();
  const keySelect = (event: KeyboardEvent, k: number) => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
    const next = event.key === 'ArrowLeft' ? k - 1 : event.key === 'ArrowRight' ? k + 1 :
      event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : null;
    if (next === null) return;
    const from = event.currentTarget as HTMLButtonElement;
    if (from.disabled || !from.isConnected || from.closest('[inert]')) return;
    event.preventDefault();
    if (next < 0 || next >= count) return;
    const target = from.parentElement?.children[next] as HTMLButtonElement | undefined;
    choose(next);
    // Focus only after an accepted selection, and never steal focus if the reader moved on.
    queueMicrotask(() => {
      if (target?.isConnected && from.ownerDocument.activeElement === from && target.getAttribute('aria-pressed') === 'true')
        target.focus({ preventScroll: true });
    });
  };
  const tabs = Array.from({ length: count }, (_, k) => h('button', {
   type: 'button', class: ['g-switch-tab', k === i ? 'g-switch-tab-on' : ''],
   'aria-pressed': k === i ? 'true' : 'false', disabled: p.disabled === true || !handlers?.onAction,
   ...(handlers?.onAction ? { onClick: () => { if (!canPage || i !== k) choose(k); } } : {}),
   ...(canPage ? { onTouchstartPassive: (event: TouchEvent) => swipe?.tabStart(event, k) } : {}),
   ...(canPage ? { onKeydown: (event: KeyboardEvent) => keySelect(event, k) } : {}),
  }, labels[k] || String(k + 1)));
  return h('div', { class: cls }, [
   h('div', { class: 'g-switch-tabs', role: 'group', 'aria-label': type === 'Levels' ? '详略层级' : '切换' }, tabs),
   h('div', { class: 'g-switch-panel', ...(canPage ? swipe?.bindings(i, count, choose) : {}) }, [children[i] ?? null]),
  ]);
 }
 case 'Glyph': return h('span', { class: [...cls, 'g-glyph-wrap'], 'data-glyph': str(p.name) }, [icon(p.name, p.label, p.size, p.tone)]);
 case 'Mark': { const word = ({ normal: '正常', active: '进行中', caution: '留意', damaged: '受损', unknown: '未知' } as Record<string,string>)[str(p.status)] ?? '未知'; return h('span', { class: [...cls, 'g-statusbadge', `g-mark-${str(p.status)}`], 'data-status': str(p.status) }, str(p.label) || word); }
 case 'Gauge': {
  const view = gaugePresentation(p.value,p.max,p.unit);
  if(view.kind !== 'gauge') return h('div',{class:[...cls,'g-progress'],'data-information':view.kind},[p.label?h('span',str(p.label)):null,h('span',{class:'g-gauge-value'},view.text)]);
  const {max,value,ratio}=view;
  const body = p.form === 'ring'
   ? h('svg', { class: 'g-gauge-ring', viewBox: '0 0 36 36', role: 'img', 'aria-label': `${str(p.label)||'数值'}：${view.text}` }, [h('circle', { cx: 18, cy: 18, r: 15, fill: 'none', stroke: 'var(--universal-line)', 'stroke-width': 4 }), h('circle', { cx: 18, cy: 18, r: 15, fill: 'none', stroke: 'currentColor', 'stroke-width': 4, pathLength: 100, 'stroke-dasharray': `${ratio * 100} ${100 - ratio * 100}`, transform: 'rotate(-90 18 18)' })])
   : p.form === 'ticks'
   ? h('span', { class: 'g-gauge-ticks', role: 'img', 'aria-label': `${str(p.label)||'数值'}：${view.text}（十格近似）` }, Array.from({ length: 10 }, (_, i) => h('span', { class: ['g-gauge-tick', i < Math.round(ratio * 10) ? 'g-gauge-tick-on' : ''] })))
   : h('progress', { value, max, 'aria-label': str(p.label)||'进度','aria-valuetext':view.text });
  return h('div', { class: [...cls, 'g-progress', `g-gauge-form-${str(p.form) || 'bar'}`], 'data-information':'gauge' }, [p.label ? h('span', str(p.label)) : null, body, p.showValue !== false ? h('span', {class:'g-gauge-value'},view.text) : null]);
 }
 case 'Disclosure': return h('details', { class: [...cls, 'g-collapse'], open: p.open === true }, [h('summary', handlers?.onInput ? { onClick: (event: Event) => { event.preventDefault(); report(handlers, 'onInput', type, p, 'open', p.open !== true); } } : {}, str(p.label)), ...children]);
 case 'Sequence': { const series = p.ordered === true ? undefined : seriesKind(children); const start = typeof p.start === 'number' && Number.isSafeInteger(p.start) ? p.start : undefined; return h(p.ordered === true ? 'ol' : 'ul', { class: [...cls, 'g-list', p.dense ? 'g-dense' : '', p.divider ? 'g-list-divider' : ''], 'data-series': series, ...(p.ordered !== true && series ? { role: 'list' } : {}), ...(p.ordered === true && start !== undefined ? { start } : {}) }, children.map(c => h('li', [c]))); }
 case 'Overlay': {
  if (p.open !== true) return null;
  const closable = true;
  const close = () => { if (handlers?.onAction) report(handlers, 'onAction', type, p, 'open', false); };
  return h(NativeModal, { class: [...cls, 'g-popup', 'g-native-modal', `g-placement-${str(p.placement)}`], label: str(p.title), closable, onDismiss:close },
   {default:()=>[h('div', { class: 'g-popup-content' }, [h('h2', str(p.title)), ...[h('button', { class: 'g-popup-close', type: 'button', disabled: !closable, 'aria-label': '关闭', onClick: close }, '×')], ...children])]});
 }
 case 'Swatch': return renderSwatch(p);
 case 'Material': return renderMaterial(p);
 case 'Inspect': return renderInspect(p);
 case 'FChart': return renderFChart(p, handlers?.chartChoices, handlers?.chartInput ? {
  pick: handlers.chartInput === 'local' && handlers.onInput
    ? value => report(handlers,'onInput',type,p,'value',value) : undefined,
 } : undefined);
 case 'Motif': return renderMotif(p);
 case 'Scene': return renderScene(p);
 case 'Media': return renderMedia(p, handlers?.mediaHost as never);
 }
}

export function primitive(type: ComponentType) {
 const definition = COMPONENT_REGISTRY.find(x => x.type === type)!;
 const props: Record<string, any> = {};
 for (const [key, value] of Object.entries(definition.props)) {
   let ctor: PropType<any> | PropType<any>[];
   if (Array.isArray(value)) ctor = (typeof value[0] === 'number' ? Number : String) as PropType<any>;
   else if (value === 'boolean') ctor = Boolean;
   else if (value === 'number') ctor = Number;
   else if (value === 'string|number') ctor = [String, Number];
   else if (value === 'Option[]' || value === 'string[]' || value === 'Series[]' || value === 'Column[]' || value === 'DataRow[]') ctor = Array;
   else if (value === 'ShortScore') ctor = Array;
   else if (value === 'Action' || value === 'Slice') ctor = Object;
   else ctor = String;
   props[key] = { type: ctor, required: (REQUIRED_PROPS[type] as readonly string[]).includes(key), default: undefined };
 }
 return defineComponent({ name: `Genui${type}`, inheritAttrs: false, props, setup(p, { slots, attrs }) {
  const gridView = type === 'DataGrid' ? createGridView() : undefined;
  const panelSwipe = type === 'Switcher' ? createPanelSwipe() : undefined;
  if (panelSwipe && getCurrentInstance()) onUnmounted(panelSwipe.cancel);
  const chartChoices = type === 'FChart' && getCurrentInstance() ? useChartSelection() : undefined;
  const initial = p as Record<string, unknown>;
  // 未绑定 Popup 的关闭状态按存档+消息+组件持久化（renderer 传 dismissKey）：
  // 关过就不再复活，live 刷新与 replay 回放都认。绑定 open 的不传键，走 state 草稿/回执。
  const dismissKey = (type === 'Popup' || type === 'Overlay') && typeof attrs.dismissKey === 'string' ? attrs.dismissKey : undefined;
  const dismissStorage = attrs.dismissStorage as InteractionStorage | undefined;
  const dismissed = dismissKey ? loadBlockState(dismissKey, dismissStorage)?.dismissed === true : false;
  const indexLocal = type === 'Carousel' || type === 'Switcher' || type === 'Levels';
  const local = ref<unknown>(indexLocal ? initial.index : dismissed ? false : initial.open);
  const disclosureLocal = type === 'Collapse' || type === 'Disclosure';
  const useLocalNow = () => (attrs.localInteractive === true && (indexLocal || disclosureLocal || type === 'Popup' || type === 'Overlay')) || ((type === 'Popup' || type === 'Overlay') && dismissKey !== undefined);
  // Both a model-bound page and a locally toggled page must report the same
  // visible branch. A new fence can adopt this Vue instance; revoke its old
  // observer on replacement without touching either page's drafts.
  let attached: BranchView | undefined;
  const readBranch = () => useLocalNow() ? local.value : initial[indexLocal ? 'index' : 'open'];
  function attachBranch(next?: BranchView) {
   if (attached === next) return;
   panelSwipe?.cancel();
   if (attached?.read === readBranch) delete attached.read;
   attached = next;
   if (next) next.read = readBranch;
  }
  if ((indexLocal || disclosureLocal || type === 'Popup' || type === 'Overlay') && getCurrentInstance())
   onUnmounted(() => attachBranch());
  const closePopup = () => {
   const view = p as Record<string, unknown>;
   if (view.dismissible === false || view.disabled === true) return;
   if (useLocalNow()) {
    local.value = false;
    if (dismissKey) saveBlockState(dismissKey, { dismissed: true }, dismissStorage);
   } else if (typeof attrs.onAction === 'function') {
    (attrs.onAction as PrimitiveHandlers['onAction'])?.({ component: type, name: str(view.name), prop: 'open', value: false, userInitiated: true });
   }
  };
  if ((type === 'Popup' || type === 'Overlay') && getCurrentInstance()) {
   // Esc 不依赖焦点落在弹层内：挂全局监听，卸载即摘。只在弹层开着且可关时动作。
   const onKeydown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    const openNow = useLocalNow() ? local.value === true : (p as Record<string, unknown>).open === true;
    if (openNow) closePopup();
   };
   onMounted(() => { if (typeof document !== 'undefined') document.addEventListener('keydown', onKeydown); });
   onUnmounted(() => { if (typeof document !== 'undefined') document.removeEventListener('keydown', onKeydown); });
  }
  const decorateLayout = (node: VNodeChild) => {
   // Native root only: preserve refs, directives, keys and component instances.
   return attrs.layoutProfile && isVNode(node) && typeof node.type === 'string' ? cloneVNode(node, layoutRootAttributes(attrs)) : node;
  };
  return () => {
   if (type === 'Slider' && attrs.previewOnly === true) {
    return decorateLayout(render(type, { ...p, value: local.value ?? initial.value }, [], {
     onInput: event => { local.value = event.value; },
    }));
   }
   if (attached || attrs.branchView) attachBranch(attrs.branchView as BranchView | undefined);
   const useLocal = useLocalNow();
   const view = useLocal ? { ...p, [indexLocal ? 'index' : 'open']: local.value } : p;
   const onAction = useLocal ? (event: PrimitiveEvent) => {
    local.value = event.value;
    if ((type === 'Popup' || type === 'Overlay') && dismissKey) {
     if (event.value === false) saveBlockState(dismissKey, { dismissed: true }, dismissStorage);
     else if (event.value === true) clearBlockState(dismissKey, dismissStorage);
    }
   } : typeof attrs.onAction === 'function' ? attrs.onAction as PrimitiveHandlers['onAction'] : undefined;
   return decorateLayout(render(type, attrs.frameReadout || attrs.artifactMark ? { ...view, frameReadout: attrs.frameReadout, artifactMark: attrs.artifactMark, artifactDraftGrant:attrs.artifactDraftGrant } : view, definition.children ? (slots.default?.() ?? []) : [], { onAction, groupUndoEdit: attrs.groupUndoEdit === true, onInput: useLocal && disclosureLocal ? onAction : typeof attrs.onInput === 'function' ? attrs.onInput as PrimitiveHandlers['onInput'] : undefined, assets: attrs.trustedAssets, mediaHost: attrs.mediaHost, awaitingTurn: attrs.awaitingTurn === true, gridInputPending: attrs.gridInputPending === true, gridView, panelSwipe: attached ? panelSwipe : undefined, chartChoices, chartInput: attrs.chartInput === 'local' || attrs.chartInput === 'read-only' ? attrs.chartInput : undefined }));
  };
 } });
}
