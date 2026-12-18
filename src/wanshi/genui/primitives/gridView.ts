import { frameText } from './frameText';
import { h, ref, type VNodeChild } from 'vue';
import { isQuantity, tableMeasure } from '../art-policy/measure';
import type { DataRow, TableColumn } from '../schema/composition';
import { localRail } from './localRail';
import { sourceText } from './sourceText';

type View = 'table' | 'list';
type RecordView = { key:string; index:number; row:DataRow };
type Order = { by:string; desc:boolean };
type Grid = { columns:TableColumn[]; rows:DataRow[]; orderBy?:string; descending?:boolean; filterBy?:string;
  view?:View; artifactMark?: unknown; frameReadout?:ReadonlyArray<ReadonlySet<string>|undefined>; explore?:boolean; inputPending?:boolean; caption?:string; dense?:boolean; source?:string };

const copy = (v:unknown,frame=false):string => frame&&typeof v==='number'?frameText(v): typeof v==='boolean' ? (v?'是':'否') :
  typeof v==='string' || typeof v==='number' && Number.isFinite(v) ? String(v) : '';
// Only opaque, unbroken ASCII keys. Prose, quantities and mixed-script text
// keep their natural line breaks. The exact value stays in one selectable node.
export function tableCell(text:string) {
  if (text.length <= 48 || !/^[A-Za-z0-9][A-Za-z0-9_./:+=-]*$/.test(text)) return text;
  return h('details',{class:'g-cell-key',key:text},[
    h('summary',{
      'aria-label':text, 'data-preview':text.slice(0,4)+'…'+text.slice(-4),
      onKeydown:(e:KeyboardEvent)=>{
        if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase()!=='c') return;
        const el=e.currentTarget as HTMLElement;
        if (el.nextElementSibling && el.parentElement?.hasAttribute('open'))
          el.ownerDocument.getSelection()?.selectAllChildren(el.nextElementSibling);
      }
    }), h('span',text)
  ]);
}

const normalized = (v:string) => v.normalize('NFKC').toLowerCase().trim();
const absent = (v:unknown) => v==null || v==='' || v==='—';
const compare = (a:unknown,b:unknown,desc:boolean) => {
  if (absent(a) || absent(b)) return Number(absent(a))-Number(absent(b));
  // Never infer numbers/units from display text or rank missing readings as zero.
  const result = typeof a ==='number' && typeof b==='number' ? a-b :
    typeof a===typeof b ? copy(a).localeCompare(copy(b),'zh-CN') : (typeof a).localeCompare(typeof b);
  return desc ? -result : result;
};

/** A view, never a second store: project resolved, already-bounded rows. The
 * hidden predicate is checked before search, column measurement and details.
 * Changing presentation cannot mutate the caller's data or enter an action. */
export function projectGrid(p:Grid, search='', override?:Order) {
  const gate=p.filterBy, columns=p.columns.filter(c=>c.key!==gate);
  const valid=columns.length>0 && (gate===undefined || p.columns.some(c=>c.key===gate));
  const defaultOrder=p.orderBy && columns.some(c=>c.key===p.orderBy) ? {by:p.orderBy,desc:p.descending===true} : undefined;
  const order=override && columns.some(c=>c.key===override.by) ? override : defaultOrder;
  const records:RecordView[]=[];
  const q=normalized(search.slice(0,128));
  if (valid) for (let index=0;index<p.rows.length;index++) {
    const row=p.rows[index];
    if(gate!==undefined && (!Object.hasOwn(row,gate) || row[gate]!==true)) continue;
    const title=row[columns[0].key], identity=JSON.stringify([typeof title,copy(title)]);
    // Position is from the original bounded input, never the filtered rank.
    // Two namesakes must not inherit one another's expanded details.
    if(q && !columns.some(c=>normalized(copy(row[c.key],p.frameReadout?.[index]?.has(c.key))).includes(q))) continue;
    records.push({index,key:JSON.stringify([identity,index]),row});
  }
  if(order) records.sort((a,b)=>compare(a.row[order.by],b.row[order.by],order.desc)||a.index-b.index);
  return {columns,records,order,valid};
}

let nextGrid = 0;
const glyphs = {
  clear:'M6.5 6.5l11 11 M17.5 6.5l-11 11',
  find:'M14.5 14.5l5 5 M4 10a6 6 0 1 0 12 0 6 6 0 1 0-12 0',
  table:'M4 5h16v14H4z M4 10h16 M4 14.5h16 M10 5v14',
  list:'M4 6h2 M10 6h10 M4 12h2 M10 12h10 M4 18h2 M10 18h10',
  expand:'M7 10l5 5 5-5', up:'M12 19V5M7 10l5-5 5 5', down:'M12 5v14M7 14l5 5 5-5'
};
const glyph=(k:keyof typeof glyphs)=>h('svg',{viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',
  'stroke-width':1.6,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'},[h('path',{d:glyphs[k]})]);

// Per mounted DataGrid; no save, network, shared query cache or model-facing input.
// The surrounding host keeps its original lock, publication and history rules.
export function createGridView(){
  const version=ref(0), prefix='g-data-row-'+(++nextGrid).toString(36)+'-';
  let scope='', term='', layout:View|undefined, manual:Order|undefined, active:string|undefined;
  let focused:string|undefined, opened:string[]|undefined;
  const refresh=()=>{version.value++};
  let table:HTMLTableElement|null=null, rail:HTMLElement|null=null;
  let observer:ResizeObserver|undefined, frame:number|undefined;
  let metrics:{hidden:Set<number>; widths:number[]; available:number}|undefined;
  const sample=()=>{
    frame=undefined;
    if(!table?.isConnected || !rail)return;
    const head=table.tHead?.rows[0];
    if(!head)return;
    const right=rail.clientWidth;
    let used=0;
    const hidden=new Set<number>(), widths=Array.from(head.cells,(cell,i)=>{
      const r=cell.getBoundingClientRect();
      used+=r.width;
      if(used>right+2)hidden.add(i);
      return Math.round(r.width);
    });
    const available=Math.floor(rail.clientWidth*.57);
    if(metrics?.available===available && widths.length===metrics.widths.length &&
       widths.every((w,i)=>w===metrics!.widths[i]&&hidden.has(i)===metrics!.hidden.has(i)))return;
    metrics={hidden,widths,available};refresh();
  };
  const schedule=()=>{
    if(frame===undefined&&rail&&typeof requestAnimationFrame==='function')frame=requestAnimationFrame(sample);
  };
  const bindTable=(node:unknown)=>{
    const next=node as HTMLTableElement|null;
    if(table===next)return;
    observer?.disconnect();observer=undefined;
    if(frame!==undefined){cancelAnimationFrame(frame);frame=undefined;}
    table=next;rail=table?.parentElement??null;metrics=undefined;
    if(!table||!rail)return;
    if(typeof ResizeObserver!=='undefined'){
      observer=new ResizeObserver(schedule);
      observer.observe(rail); observer.observe(table);
    }
    schedule();
  };
  return (p:Grid, cls:string[]):VNodeChild=>{
    void version.value;
    const interactive=p.explore===true;
    const signature=JSON.stringify([p.columns.map(c=>[c.key,c.label]),p.filterBy,p.orderBy,p.view,interactive]);
    if(signature!==scope){scope=signature;term='';layout=undefined;manual=undefined;active=undefined;focused=undefined;opened=undefined}
    const {records,columns,order,valid}=projectGrid(p,term,manual);
    if(!valid) return h('p',{class:'g-caption'},'数据暂不可用');
    if(active!==undefined && !records.some(s=>s.key===active)){active=undefined;opened=undefined}
    if(focused!==undefined && !records.some(s=>s.key===focused))focused=undefined;
    const view=layout??p.view??'table', first=columns[0], total=records.length;
    const label=p.caption||columns.map(c=>c.label).join('、');
    const title=(s:RecordView)=>copy(s.row[first.key],p.frameReadout?.[s.index]?.has(first.key))||'第 '+(records.indexOf(s)+1)+' 项';
    const id=(s:RecordView)=>prefix+records.indexOf(s);
    const value=(s:RecordView,c:TableColumn)=>copy(s.row[c.key],p.frameReadout?.[s.index]?.has(c.key));
    const detailColumns=(s:RecordView)=>view==='list' ? (columns.length>1?columns.slice(1):columns) :
      columns.filter((c,i)=>{
        if(i===0)return false;
        const text=value(s,c);
        if(!text)return false;
        if(metrics?.hidden.has(i))return true;
        if(!metrics || metrics.available<metrics.widths[i]+32)return false;
        // Favor materially wider reading of paragraphs, not short display values.
        return text.length>=48 || text.includes('\n');
      });
    const heading=(s:RecordView,canExpand:boolean)=>!interactive?title(s):!canExpand&&focused!==s.key?h('span',{class:'g-data-title'},title(s)):h('button',{
      type:'button',class:'g-data-title','aria-expanded':String(active===s.key),
      'aria-controls':active===s.key?id(s):undefined,
      'aria-disabled':!canExpand&&active!==s.key?'true':undefined,
      onFocus:()=>{focused=s.key},
      onBlur:()=>{if(focused===s.key){focused=undefined;refresh()}},
      onClick:()=>{
        if(active===s.key){active=undefined;opened=undefined}
        else if(canExpand){active=s.key;opened=view==='table'?detailColumns(s).map(c=>c.key):undefined}
        else return;
        refresh();
      }
    },[h('span',title(s)),glyph('expand')]);
    const details=(s:RecordView,fields=detailColumns(s))=>h('dl',{id:id(s),class:'g-data-details',
      ...(view==='table'?{style:{position:'sticky',insetInlineStart:'0'}}:{})},fields
      .map(c=>h('div',{key:c.key},[h('dt',c.label),h('dd',value(s,c))])));
    const sort=(by:string)=>{manual={by,desc:order?.by===by?!order.desc:false};refresh()};
    const toolbar=interactive?h('div',{class:'g-data-tools'},[
      // Keep the leading SVG mounted. Exchanging two comment nodes around
      // a keyed query can move that input and collapse the IME or selection.
      h('div',{class:['g-data-search',{'g-has-query':!!term}]},[glyph('find'),h('input',{
        key:'query',type:'search','aria-label':'搜索当前数据',placeholder:'搜索',autocomplete:'off',spellcheck:false,
        maxlength:128,value:term,onInput:(e:Event)=>{term=(e.target as HTMLInputElement).value.slice(0,128);refresh()},
        onKeydown:(e:KeyboardEvent)=>{if(e.key==='Enter'&&!e.isComposing){e.stopPropagation();e.preventDefault()}}
      }),term?h('button',{class:'g-data-clear',type:'button','aria-label':'清空搜索',
        onPointerdown:(e:PointerEvent)=>e.preventDefault(),
        onClick:(e:Event)=>{
          const input=(e.currentTarget as HTMLButtonElement).previousElementSibling as HTMLInputElement;
          term='';refresh();input.focus({preventScroll:true});
        }
      },[glyph('clear')]):null]),
      h('div',{class:'g-data-modes',role:'group','aria-label':'数据视图'},(['table','list'] as const).map(mode=>
        h('button',{type:'button','aria-label':mode==='table'?'表格视图':'列表视图','aria-pressed':String(mode===view),
          onClick:()=>{layout=mode;refresh()}},[glyph(mode)])))
    ]):null;
    const waiting=!total&&p.inputPending===true;
    const empty=!total?h('p',{class:'g-data-empty'},waiting?'填写筛选条件后，再判断哪些条目符合。':'没有匹配的条目'):null;
    let body:VNodeChild;
    if(view==='list'){
      body=h('ul',{class:'g-data-list','aria-label':label},records.map(s=>h('li',{key:s.key},[
        h('div',{class:'g-data-line'},[heading(s,true), interactive&&columns.length>1&&active!==s.key
          ?h('span',{class:'g-data-summary'},[h('small',columns[1].label),copy(s.row[columns[1].key],p.frameReadout?.[s.index]?.has(columns[1].key))]):null]),
        !interactive||active===s.key?details(s):null
      ])));
    }else{
      const {tracks,min}=tableMeasure(columns,records.map(s=>s.row));
      const header=h('thead',[h('tr',columns.map((c,i)=>{
        const current=order?.by===c.key;
        return h('th',{key:c.key,scope:'col',class:'g-align-'+tracks[i].align,'aria-sort':current?(order!.desc?'descending':'ascending'):undefined},
          interactive?[h('button',{class:'g-data-sort',type:'button','aria-label':'按'+c.label+'排序',onClick:()=>sort(c.key)},
            [h('span',c.label),current?glyph(order!.desc?'down':'up'):null])]:c.label);
      }))]);
      const rows=records.flatMap(s=>{
        const fields=!interactive?[]:active===s.key&&opened?columns.filter(c=>opened!.includes(c.key)):detailColumns(s);
        const expanded=active===s.key && fields.length>0;
        const tr=h('tr',{key:s.key,class:{'g-data-selected':expanded}},columns.map((c,i)=>{
          const v=s.row[c.key],numeric=isQuantity(v);
          return h(!i?'th':'td',{key:c.key,scope:!i?'row':undefined,class:'g-align-'+tracks[i].align,'data-number':numeric?'':undefined},
             !i && interactive ? [heading(s,fields.length>0)] : tableCell(!i ? title(s) : value(s,c)));
        }));
        return expanded?[tr,h('tr',{key:'d'+s.key},[h('td',{colspan:columns.length,class:'g-data-extra'},[details(s,fields)])])]:[tr];
      });
      body=localRail(label,{class:['g-table-scroll',{'g-comparison-tall':total>=16}]},[
        h('table',{class:[...cls,'g-table',{'g-dense':p.dense}],'aria-label':label,style:{minWidth:min,tableLayout:'fixed'},
          ...(interactive?{ref:bindTable,onVnodeUpdated:schedule}:{})},[
          h('colgroup',tracks.map(t=>h('col',{style:{width:t.width}}))),header,h('tbody',rows)
        ])
      ],'comparison');
    }
    return h('figure',{class:'g-datagrid-wrap g-data-view','data-artifact-part':p.artifactMark === 'table' ? 'table' : undefined},[
      h('div',{class:'g-data-head'},[p.caption?h('strong',p.caption):null,
        h('span',{role:'status','aria-atomic':'true'},waiting?'待填写':total+' 条')]),
      toolbar,body,empty,p.source?h('figcaption',{class:'g-datagrid-source'},sourceText(p.source,true)):null
    ]);
  };
}
