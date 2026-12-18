import { defineComponent, h, ref, onBeforeUnmount, watch, type PropType, type VNode } from 'vue';
import NativeModal from './NativeModal';
import { validAssetId, focusPosition, chooseLayout, MediaTask, type AssetRecord, type TaskState } from '../resources';
import { HostMediaPlayer, safeMediaSrc } from './mediaPlayer';
import type { LocalMediaLease } from '../resources/localMedia';
import Carousel from './Carousel';
import { pageIndex, pageRatio } from './pageRail';

/** Trusted host supplies authorization and temporary URLs; never accept URLs as component props. */
export interface MediaHost { lookup(id: string): AssetRecord | undefined; resolve(id: string, variant: 'preview'|'original'): { src: string; srcset?: string; sizes?: string } | undefined; canInteract(action: string, id?: string): boolean; list?(): AssetRecord[]; local?: { available(): boolean; accept(id: string): string | undefined; acquire(id: string, file: File): LocalMediaLease | undefined; scoreAvailable?(): boolean; acquireScore?(score: unknown, signal?:AbortSignal): Promise<LocalMediaLease | undefined> } }
const hostProp = { type: Object as PropType<MediaHost>, required: true as const };
const text = (v: unknown) => typeof v === 'string' ? v : '';
const ids = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
const count = (v: unknown, fallback: number) => typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const can = (host: MediaHost | null | undefined, action: string, id?: string) => !!host && host.canInteract(action, id);
const itemsOf = <T,>(v: unknown): T[] => Array.isArray(v) ? v as T[] : [];
/** P0–P5 (M17)：0–1 首屏/主动打开 eager+high；2 当前轮 eager；3+ 懒加载。 */
const loadingFor = (priority: number) => priority <= 2 ? 'eager' : 'lazy';
const fetchPriorityFor = (priority: number) => priority <= 1 ? 'high' : 'auto';
/** 九种混合布局（M17 §4）。 */
const LAYOUTS = ['Single', 'Carousel', 'Uniform Grid', 'Masonry', 'Justified', 'Bento', 'Image List', 'Comparison', 'Timeline Gallery'] as const;
type LayoutName = (typeof LAYOUTS)[number];

export const MediaImage = defineComponent({ name:'MediaImage', props: { assetId:String, alt:{type:String,required:true}, caption:String, host:hostProp, fit:String, priority:{type:Number,default:4}, focus:Object as PropType<{x:number;y:number}>, original:Boolean }, emits: { load: (size: { width: number; height: number }) => Number.isFinite(size.width) && Number.isFinite(size.height) }, setup(p, { emit }) {
  const failed = ref(false);
  const reloadKey = ref(0);
  const attempt = ref(0);
  const mediaState = ref<TaskState>('Pending');
  let task: MediaTask | null = null;
  let seenId: string | undefined = undefined;
  let seenVersion = 0;
  const ensureTask = (id: string | undefined, version: number) => {
    if (id === seenId && version === seenVersion && task) return task;
    seenId = id; seenVersion = version; attempt.value++;
    task = new MediaTask(`img:${id ?? 'none'}#${attempt.value}`, version);
    mediaState.value = 'Pending';
    return task;
  };
  const apply = (next: TaskState) => { if (!task) return; task.transition(task.taskId, task.version, next); mediaState.value = task.state; };
  return () => {
    const id = typeof p.assetId === 'string' ? p.assetId : undefined;
    const host = p.host;
    const record = validAssetId(id) && host ? host.lookup(id) : undefined;
    // assetId 变化（或新版本）后失败状态重置：新任务回 Pending，不沿用旧失败。
    const isNew = id !== seenId || (record?.version ?? 1) !== seenVersion;
    ensureTask(id, record?.version ?? 1);
    if (isNew) failed.value = false;
    let source: ReturnType<MediaHost['resolve']>;
    try { source = record && host ? host.resolve(id!, p.original ? 'original' : 'preview') : undefined; } catch { source = undefined; }
    if (source && !safeMediaSrc(source.src, 'image')) source = undefined;
    if (source && !p.original && mediaState.value === 'Pending') apply('PreviewReady');
    const ratio = record?.aspectRatio || (record?.width && record?.height ? record.width / record.height : 1);
    const alt = text(p.alt);
    const priority = count(p.priority, 4);
    const onLoad = (e: Event) => {
      const el = e.target as HTMLImageElement | null;
      apply('Ready');
      emit('load', { width: el?.naturalWidth ?? 0, height: el?.naturalHeight ?? 0 });
    };
    const onError = () => { apply('Failed'); failed.value = true; };
    const retry = () => { failed.value = false; reloadKey.value++; task = null; seenId = undefined; mediaState.value = 'Pending'; };
    const state = failed.value ? 'Failed' : mediaState.value;
    return h('figure', { style: { margin: 0 }, 'data-media-state': state }, [
      source && !failed.value
        ? h('img', { key: `${id}:${seenVersion}:${reloadKey.value}`, src: source.src, alt, width: record?.width, height: record?.height, loading: loadingFor(priority), fetchpriority: fetchPriorityFor(priority), decoding: 'async', style: { display:'block', width:'100%', height:'auto', aspectRatio: `auto ${ratio}`, objectFit: p.fit === 'cover' ? 'cover' : 'contain', objectPosition:focusPosition(p.focus) }, onLoad, onError })
        : h('div', { role: 'img', 'aria-label': alt, style: { aspectRatio: String(ratio) } }, [
            `${alt}：${!id ? '无图片' : !validAssetId(id) ? '图片标识无效' : !record ? '图片不可用或未授权' : '图片加载失败'}`,
            failed.value ? h('button', { type: 'button', onClick: retry }, '重新加载') : null,
          ]),
      text(p.caption) ? h('figcaption', text(p.caption)) : null,
    ]);
  };
}});
export const Avatar = defineComponent({name:'Avatar',props:{assetId:String,alt:{type:String,required:true},size:{type:Number,default:48},shape:String,host:hostProp},setup:p=>()=>h('div',{style:{width:`${count(p.size,48)}px`,overflow:'hidden',borderRadius:p.shape==='square'?'0':'50%'}},[h(MediaImage,{assetId:p.assetId,alt:p.alt,host:p.host})])});
const idsProp={type:Array as PropType<string[]>,default:()=>[]};
export const ImageGrid=defineComponent({name:'ImageGrid',props:{assetIds:idsProp,host:hostProp,columnsHint:{type:Number,default:3},layoutHint:String},setup:p=>()=>h('div',{class:'g-host-image-grid',style:{'--host-columns':Math.max(1,Math.min(6,Math.round(count(p.columnsHint,3))))}},ids(p.assetIds).map((id,j)=>h(MediaImage,{key:id+':'+j,assetId:id,alt:p.host?.lookup(id)?.description||id,host:p.host})))});
/** 九种混合布局真实渲染（M17 §4）：layoutHint 明确指定时优先，否则按比例/数量/容器宽自动选。 */
export const Gallery=defineComponent({name:'Gallery',props:{assetIds:idsProp,host:hostProp,layoutHint:String,comparable:Boolean,sequence:Boolean,timeline:Boolean,primary:Boolean,text:Boolean,width:{type:Number,default:600}},setup(p){
 const lane=ref<HTMLElement>(), measured=ref(0);let observer:ResizeObserver|undefined;
 watch(lane,el=>{observer?.disconnect();if(!el)return;measured.value=el.clientWidth;
   if(typeof ResizeObserver!=='undefined'){observer=new ResizeObserver(entries=>{const w=entries[0]?.contentRect.width;if(w&&Math.abs(w-measured.value)>2)measured.value=w;});observer.observe(el);}
 },{flush:'post'});onBeforeUnmount(()=>observer?.disconnect());
 return()=>{const assets=ids(p.assetIds), host=p.host;
 const record=(id:string)=>host?.lookup(id);
 const ratioOf=(id:string)=>{const r=record(id);const ratio=r?.aspectRatio??(r?.width&&r?.height?r.width/r.height:undefined);return typeof ratio==='number'&&Number.isFinite(ratio)&&ratio>0?ratio:undefined;};
 const ratios=assets.map(ratioOf),hint=text(p.layoutHint);
 const layout:LayoutName=(LAYOUTS as readonly string[]).includes(hint)?hint as LayoutName:chooseLayout({ratios,width:measured.value||count(p.width,600),comparable:p.comparable,sequence:p.sequence,timeline:p.timeline,primary:p.primary,text:p.text});
 const image=(id:string,j:number)=>h(MediaImage,{key:id+':'+j,assetId:id,alt:record(id)?.description||id,host});
 let body:VNode;
 if(layout==='Single')body=assets.length?image(assets[0]!,0):h('span','无图片');
 else if(layout==='Carousel')body=h(MediaCarousel,{assetIds:assets,host,controls:true,loop:true});
 else if(layout==='Masonry')body=h('div',{class:'g-host-masonry'},assets.map((id,j)=>h('div',{key:id+':'+j},[image(id,j)])));
 else if(layout==='Justified')body=h('div',{class:'g-host-justified'},assets.map((id,j)=>{const r=Math.max(.25,Math.min(4,ratioOf(id)??1));return h('div',{key:id+':'+j,style:{flexGrow:r,flexBasis:`${Math.round(r*120)}px`}},[image(id,j)]);}));
 else if(layout==='Bento')body=h('div',{class:'g-host-bento'},assets.map((id,j)=>h('div',{key:id+':'+j},[image(id,j)])));
 else if(layout==='Image List')body=h(ImageList,{items:assets.map(id=>({assetId:id,title:record(id)?.description||id})),host});
 else if(layout==='Comparison'&&assets.length===2)body=h(ImageCompare,{beforeId:assets[0],afterId:assets[1],host});
 else if(layout==='Timeline Gallery')body=h(ImageTimeline,{items:assets.map(id=>({assetId:id,time:record(id)?.worldTime||'',label:record(id)?.description||id})),host});
 else body=h(ImageGrid,{assetIds:assets,host});
 return h('div',{ref:lane,class:'g-host-gallery','data-layout':layout},[body]);};
}});
export const MediaCarousel=defineComponent({name:'MediaCarousel',props:{assetIds:idsProp,host:hostProp,index:{type:Number,default:0},loop:Boolean,controls:Boolean},setup(p){
 const current=ref(pageIndex(p.index,p.assetIds.length)), preview=ref(current.value);
 return()=>{
  const assets=ids(p.assetIds), host=p.host, i=pageIndex(current.value,assets.length);
  if(!assets.length)return h('span','无图片');
  if(!p.controls||!can(host,'carousel'))return h(MediaImage,{assetId:assets[i],alt:host?.lookup(assets[i]!)?.description||'图片',host});
  const slides=assets.map((id,j)=>j===preview.value||(Math.abs(j-preview.value)<=1&&can(host,'prefetch',id))
   ?h(MediaImage,{key:id+':'+j,assetId:id,alt:host?.lookup(id)?.description||'图片',host,priority:j===preview.value?2:4})
   :h('div',{'aria-hidden':'true'}));
  return h(Carousel,{items:slides,index:i,media:true,ratio:pageRatio(assets.map(id=>host?.lookup(id)?.aspectRatio)),loop:p.loop,
   onPreview:(j:number)=>{if(can(host,'carousel'))preview.value=j;},onSettle:(j:number)=>{if(can(host,'carousel')){current.value=j;preview.value=j;}}});
 };
}});
export const Lightbox=defineComponent({name:'Lightbox',props:{assetId:String,alt:{type:String,required:true},open:Boolean,host:hostProp},emits:['close'],setup(p,{emit}){const allowed=()=>can(p.host,'close',p.assetId??undefined);const close=()=>{if(allowed())emit('close');};return()=>p.open?h(NativeModal,{class:'g-popup g-native-modal g-placement-center g-host-lightbox',label:text(p.alt),closable:allowed(),onDismiss:close},{default:()=>[h('div',{class:'g-popup-content'},[h('button',{type:'button',disabled:!allowed(),onClick:close},'关闭'),h(MediaImage,{assetId:p.assetId,alt:p.alt,host:p.host,priority:0,original:true,fit:'contain'})])]}):null;}});
export const ImageCompare=defineComponent({name:'ImageCompare',props:{beforeId:String,afterId:String,host:hostProp,labels:{type:Array as PropType<string[]>,default:()=>['之前','之后']}},setup:p=>()=>{const labels=ids(p.labels); return h('div',{class:'g-host-compare'},[h(MediaImage,{assetId:p.beforeId,alt:labels[0]||'之前',host:p.host,fit:'contain'}),h(MediaImage,{assetId:p.afterId,alt:labels[1]||'之后',host:p.host,fit:'contain'})]);}});
export const ImageList=defineComponent({name:'ImageList',props:{items:{type:Array as PropType<{assetId:string;title:string;text?:string}[]>,default:()=>[]},host:hostProp},setup:p=>()=>h('ul',{class:'g-host-image-list'},itemsOf<{assetId?:string;title?:string;text?:string}>(p.items).map(item=>h('li',[h(MediaImage,{assetId:item?.assetId,alt:text(item?.title),host:p.host}),h('strong',text(item?.title)),text(item?.text)?h('p',text(item?.text)):null])))});
export const ImageTimeline=defineComponent({name:'ImageTimeline',props:{items:{type:Array as PropType<{assetId:string;time:string;label?:string}[]>,default:()=>[]},host:hostProp},setup:p=>()=>h('ol',itemsOf<{assetId?:string;time?:string;label?:string}>(p.items).map(item=>h('li',[h('time',text(item?.time)),h(MediaImage,{assetId:item?.assetId,alt:text(item?.label)||text(item?.time),host:p.host})])))});
export const AssetPicker=defineComponent({name:'AssetPicker',props:{selectedIds:idsProp,host:hostProp,multiple:Boolean},emits:['confirm','cancel'],setup(p,{emit}){const selected=ref<string[]>(ids(p.selectedIds));return()=>{const host=p.host; const options=(host?.list?.()||[]).filter(r=>validAssetId(r.assetId)&&host?.lookup(r.assetId)); return h('div',{role:'dialog','aria-label':'选择图片'},[...options.map(r=>h('button',{type:'button','aria-pressed':selected.value.includes(r.assetId),onClick:()=>{if(!can(host,'select',r.assetId))return; selected.value=p.multiple?(selected.value.includes(r.assetId)?selected.value.filter(id=>id!==r.assetId):[...selected.value,r.assetId]):[r.assetId];}},r.description)),h('button',{type:'button',onClick:()=>{if(can(host,'confirm'))emit('confirm',selected.value.filter(id=>host?.lookup(id)));}},'确认'),h('button',{type:'button',onClick:()=>emit('cancel')},'取消')]);};}});
// H 真播放：与 Media 声明同一宿主播放器——禁自动播放、手势才 resolve+起播、失败降级文字记录。
const playerProps={assetId:String,label:String,alt:String,transcript:{type:Array as PropType<string[]>,default:undefined},host:{type:Object as PropType<MediaHost>,default:undefined}};
export const AudioPlayer=defineComponent({name:'AudioPlayer',props:playerProps,setup:p=>()=>h(HostMediaPlayer,{kind:'audio',asset:p.assetId,label:p.label,alt:p.alt,transcript:p.transcript,host:p.host})});
export const VideoPlayer=defineComponent({name:'VideoPlayer',props:playerProps,setup:p=>()=>h(HostMediaPlayer,{kind:'video',asset:p.assetId,label:p.label,alt:p.alt,transcript:p.transcript,host:p.host})});

/**
 * 图集条目 → 受信宿主适配器（BlockRenderer [图集] 块用）。
 * 入口只含已授权的图鉴条目图片地址；id 必须是合法 assetId（图鉴中文名由调用方映射成稳定 ASCII id，
 * 如 gallery-0），非法 id 或无图条目直接丢弃、不进宿主。模型与组件 props 永远只见 assetId，不见 URL。
 */
export interface GalleryEntryInput { id: string; image: string; title?: string; description?: string }
export function createEntryMediaHost(entries: GalleryEntryInput[]): MediaHost {
  const byId = new Map<string, GalleryEntryInput>();
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || !validAssetId(e.id) || typeof e.image !== 'string' || !e.image) continue;
    if (!byId.has(e.id)) byId.set(e.id, e);
  }
  const toRecord = (e: GalleryEntryInput): AssetRecord => ({ assetId: e.id, type: 'image', source: 'gallery', description: e.title || e.id, tags: [], variants: [], license: '', contentHash: '', createdAt: '', version: 1, status: 'ready' });
  return {
    lookup: (id: string) => { const e = byId.get(id); return e ? toRecord(e) : undefined; },
    resolve: (id: string, _variant: 'preview' | 'original') => { const e = byId.get(id); return e ? { src: e.image } : undefined; },
    canInteract: () => true,
    list: () => [...byId.values()].map(toRecord),
  };
}
