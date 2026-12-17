import { h, type VNode } from 'vue';
import { pendingAlternative } from '../binding';
import { isPlainRecord as record } from '../objects';
import type { LocalState } from '../state';
import type { CompositionIndex } from '../state/scope';
import { viewForNode, type Node } from './validation';

// Look through plain layout groups, not tabs, overlays, pages or adjacent panels.
// Associate only an exact rendered group, never a model key, with its children.
const groups = new WeakMap<VNode,VNode[]>();
const guideKey = Symbol('readout');
type Leaf = { node:Node; view:VNode; row:number; blocked?:string };

function returnLink(view: VNode, label: string) {
 const jump = (event: MouseEvent) => {
  const field = view.el as Element | null;
  const source = event.currentTarget as Element;
  if (!field?.isConnected || !field.getClientRects().length || field.closest('[inert],[hidden]') ||
      field.closest('.g-column') !== source.closest('.g-column')) return;
  const input = field.querySelector<HTMLElement>('input[type=radio]:enabled,select:enabled');
  if (!input) return;
  input.focus({preventScroll:true});
  field.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
 };
 return h('button', {
  key:guideKey, type:'button', class:'g-readout-guide', onClick:jump,
  'aria-label':'试算前先选' + label + '，返回选择'
 }, [h('span','试算前先选'), h('strong',[label,h('i',{'aria-hidden':'true'},' ↑')])]);
}

// In a tall calculation the choice can be above the viewport while the verdict
// hides below the composer. Navigate inside this column only, never dispatch.
type HopPair={first:HTMLElement;down:HTMLElement;stop:()=>void};
const linked=new WeakMap<Element,HopPair>();
const upKey=Symbol('adjust'), downKey=Symbol('result');
function watchHops(vnode:VNode) {
 const up=vnode.el as HTMLElement, footer=up.parentElement;
 const box=footer?.parentElement, feed=box?.closest<HTMLElement>('.feed');
 const down=box?.querySelector<HTMLElement>(':scope > .g-readout-summary > button');
 const first=box?.querySelector<HTMLElement>(':scope > .g-field[role=radiogroup],:scope > .g-field[data-field-kind=select],:scope > .g-slider');
 const old=linked.get(up);
 if(old && old.first===first && old.down===down)return;
 old?.stop();
 if (!feed || !box || !footer || !down || !first || typeof IntersectionObserver==='undefined') return;
 const dock=feed.closest('.tab-pane')?.querySelector<HTMLElement>('.composer-wrap');
 const bottom=()=>Math.min(feed.getBoundingClientRect().bottom,dock?.getBoundingClientRect().top ?? Infinity);
 let edges:IntersectionObserver|undefined;
 const measure=()=>{
  edges?.disconnect();
  const pad=Math.max(0,feed.getBoundingClientRect().bottom-bottom());
  edges=new IntersectionObserver(entries=>{
   for (const item of entries) {
    const back=item.target===first;
    // An immediate feed jump can move a hidden control from below to above
    // without an intermediate intersection. Only its visibility matters.
    (back?up:down).toggleAttribute('data-outside',item.intersectionRatio < .98);
   }
  }, {root:feed,rootMargin:'-14px 0px -'+Math.ceil(pad+4)+'px 0px',threshold:[0,.98]});
  edges.observe(first); edges.observe(footer);
 };
 const jump=(event:Event)=>{
  if(!box.isConnected || box.closest('[inert],[hidden]') || !first.getClientRects().length) return;
  const back=event.currentTarget===up;
  const target=back ? first : footer;
  const focus=back ? first.querySelector<HTMLElement>('input:enabled:checked') ??
   first.querySelector<HTMLElement>('input[type=radio]:enabled,select:enabled,input[type=range]:enabled') : footer;
  focus?.focus({preventScroll:true});
  const r=target.getBoundingClientRect();
  const delta=back ? Math.min(0,r.top-feed.getBoundingClientRect().top-56) : Math.max(0,r.bottom-bottom()+12);
  feed.scrollBy({top:delta,behavior:'instant'});
 };
 const size=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure);
 size?.observe(feed); if(dock)size?.observe(dock);
 if(!size)measure();
 up.addEventListener('click',jump); down.addEventListener('click',jump);
 linked.set(up,{first,down,stop(){
  size?.disconnect(); edges?.disconnect();
  up.removeEventListener('click',jump); down.removeEventListener('click',jump);
  up.removeAttribute('data-outside');down.removeAttribute('data-outside');
  linked.delete(up);
 }});
}
function tallGuide(layout:Node,nodes:VNode[],visible:(id?:string)=>boolean) {
 const items=layout.children!;
 const start=items.findIndex(n=>n.type==='Metric');
 if(start<1 || !items.slice(0,start).some((n,i)=>!nodes[i].props?.disabled && ['Radio','Select','Segmented','Slider'].includes(n.type) && visible(n.id))) return;
 let end=start;
 while(items[end]?.type==='Metric' && visible(items[end].id))end++;
 if(end-start<2 || !items.slice(end).some(n=>(n.type==='DataGrid'||n.type==='FChart') && visible(n.id)))return;
 const down=h('button',{key:downKey,type:'button',class:'g-readout-hop'},'看结果 ↓');
 // A separate illustration or table can push the verdict beyond the viewport.
 // Keep the model-authored readouts in order and the original submit node intact.
 const values=nodes.slice(start,end);
 nodes.splice(start,values.length,h('div',{key:downKey,class:'g-readout-summary'},[
  h('div',{class:'g-readout-numbers'},values),down
 ]));
 return h('button',{key:upKey,type:'button',class:'g-readout-hop',onVnodeMounted:watchHops,onVnodeUpdated:watchHops,
  onVnodeBeforeUnmount:(v:VNode)=>linked.get(v.el as Element)?.stop()},'↑ 调整选项');
}

// A dash alone proves nothing. Only name a live readout's active dependency
// if it matches one visible, writable choice in the same state room.
// No action, draft write, network request, implicit required field or guessed value.
export function guideReadout(layout: Node, parent:VNode, nodes: VNode[], state: LocalState,
                             index: CompositionIndex, visible?: (id?: string) => boolean) {
 if (!visible || !layout.children?.length) return;
 if (layout.type==='Row' || layout.type==='Grid' || layout.type==='Flow') {
  groups.set(parent,nodes);
  return;
 }
 if (layout.type!=='Column') return;
 const fields = new Map<string, Leaf | null>();
 const results: (Leaf & {expression:unknown})[] = [];
 const collect = (node:Node, view:VNode, row:number) => {
  const group = groups.get(view);
  if (group) {
   node.children?.forEach((child,i)=>collect(child,group[i],row));
   return;
  }
  const props=view.props, bind=node.bind?.value;
  if (!props || !record(bind)) return;
  if ((node.type==='Metric' || node.type==='Value') && record(bind.expression) && !props.frameReadout) {
   results.push({node,view,row,expression:bind.expression});
  } else if ((node.type==='Radio' || node.type==='Select' || node.type==='Segmented') &&
     typeof bind.state==='string' && visible(node.id)) {
   // The host renders a retained, fully blocked choice as a caption.
   // Its reason is useful, but there is no active target to focus.
   const blocked = node.props?.disabled === true && typeof props.text === 'string' ? props.text : undefined;
   if (!blocked && (props.disabled || !Array.isArray(props.options) || !props.options.some(o=>record(o) && !o.disabled))) return;
   fields.set(bind.state, fields.has(bind.state) ? null : {node,view,row,blocked});
  }
 };
 layout.children.forEach((child,i)=>collect(child,nodes[i],i));
 if (!results.length || !fields.size) return;
 let link: VNode | undefined, position = -1;
 for (const {node,view,row,expression} of results) {
  if (view.props?.value!=='—' || !visible(node.id)) continue;
  const missing=pendingAlternative(expression,viewForNode(state,node));
  if (!missing) continue;
  const target=fields.get(missing), owner=index.visible.get(node)?.get(missing);
  if (!target || target.row>=row || !owner || index.visible.get(target.node)?.get(missing)!==owner) continue;
  if (target.blocked) {
   link=h('span',{key:guideKey,class:'g-readout-reason'},[h('span','暂不能试算'),h('strong',target.blocked)]);
  } else {
   const label=target.view.props?.label;
   if (typeof label!=='string'||!label.trim()) continue;
   link=returnLink(target.view,label.trim());
  }
  position=row;
  break;
 }
 const last=nodes.length-1, button=nodes[last], action=button.props?.action;
 // Keep the action mounted and in place as values resolve. Local-only
 // calculations do not need a submit button to expose their missing input.
 if (layout.children[last]?.type==='Button' && record(action) && action.type==='submitIntent') {
  link ??= tallGuide(layout,nodes,visible);
  nodes[nodes.length-1]=h('div',{class:'g-readout-footer',key:button.key??undefined,tabindex:link?.key===upKey?-1:undefined},[link??null,button]);
 } else if (link) {
  for (const result of results) if (result.row===position+1) position++;
  nodes.splice(position+1,0,link);
 }
}
