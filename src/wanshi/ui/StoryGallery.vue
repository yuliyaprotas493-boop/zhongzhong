<script setup lang="ts">
import { computed, h, ref, watch, onBeforeUnmount, type ObjectDirective } from 'vue';
import type { TujianRegistry } from '../core/tujian';
import Carousel from '../genui/primitives/Carousel';
import { pageIndex, pageRatio } from '../genui/primitives/pageRail';
import { galleryPlan } from '../genui/art-policy/galleryLayout';
import { avifSize } from '../genui/art-policy/avif-size';
import { measureCopy } from '../genui/art-policy/measure';

const p = defineProps<{ names?: readonly string[]; registry?: TujianRegistry; images?: readonly string[] }>();
// This presentation layer takes preexisting offline raster assets from the slot.
const bitmap = /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,/i;
function readableBitmap(source: string | undefined) {
  return typeof source === 'string' && source.length <= 8_000_000 && bitmap.test(source) ? source : '';
}
function sizeFor(src: string): {w:number;h:number} | undefined {
  if (!src) return;
  try {
    const comma=src.indexOf(',');
    // Bounded header parse: no full-image decoding just to measure a thumbnail.
    const bytes=atob(src.slice(comma+1,comma+1+65536));
    if (src.slice(0,comma).toLowerCase()==='data:image/avif;base64') return avifSize(bytes);
    const b=(n:number)=>bytes.charCodeAt(n);
    const be16=(n:number)=>b(n)*256+b(n+1);
    const le16=(n:number)=>b(n)+b(n+1)*256;
    const be32=(n:number)=>be16(n)*65536+be16(n+2);
    const valid=(w:number,h:number)=>w>0 && h>0 && w<=16000 && h<=16000 ? {w,h} : undefined;
    if(bytes.slice(1,4)==='PNG' && bytes.slice(12,16)==='IHDR') return valid(be32(16),be32(20));
    if(bytes.startsWith('GIF87a') || bytes.startsWith('GIF89a')) return valid(le16(6),le16(8));
    if(bytes.startsWith('RIFF') && bytes.slice(8,12)==='WEBP') {
      const tag=bytes.slice(12,16);
      if(tag==='VP8X') return valid(1+b(24)+b(25)*256+b(26)*65536,1+b(27)+b(28)*256+b(29)*65536);
      if(tag==='VP8L' && b(20)===47) return valid(1+b(21)+((b(22)&63)<<8),1+(b(22)>>6)+(b(23)<<2)+((b(24)&15)<<10));
      if(tag==='VP8 ' && b(23)===157 && b(24)===1 && b(25)===42) return valid(le16(26)&16383,le16(28)&16383);
    }
    if(b(0)===255 && b(1)===216) {
      for(let i=2;i+9<bytes.length;) {
        if(b(i++)!==255) break;
        while(i<bytes.length && b(i)===255)i++;
        const marker=b(i++);
        if(marker===217 || marker===218) break;
        if(marker===1 || (marker>=208 && marker<=215)) continue;
        const len=be16(i);
        if(!Number.isFinite(len)||len<2)break;
        if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)) return valid(be16(i+5),be16(i+3));
        i+=len;
      }
    }
  } catch { /* Unknown dimensions keep a fixed, uncropped fallback frame. */ }
}
// Attachments belong to the message, not the story registry. Never treat
// arbitrary Markdown or a provider-supplied URL as permission to fetch it.
const figures = computed(() => p.images ? p.images.map((image,i)=>{
  const src = readableBitmap(image);
  return {name:'配图 '+(i+1),src,caption:'',size:sizeFor(src)};
}) : (p.names ?? []).map(name => {
  const found = p.registry?.entries[name]; const src = readableBitmap(found?.image);
  return { name, src, caption:found?.desc || '', size:sizeFor(src) };
}));
const gallery = ref<HTMLElement>();
const galleryWidth = ref(360);
let observer: ResizeObserver | undefined;
watch(gallery, el => {
  observer?.disconnect();
  if (!el || typeof ResizeObserver === 'undefined') return;
  observer = new ResizeObserver(entries => {
    const w = entries[0]?.contentRect.width;
    if (w && Math.abs(w-galleryWidth.value)>2) galleryWidth.value = w;
  });
  galleryWidth.value = el.clientWidth || 360;
  observer.observe(el);
}, { flush: 'post' });
onBeforeUnmount(() => observer?.disconnect());
const selection=ref<number>(-1), dialog=ref<HTMLDialogElement>(), origin=ref<HTMLElement>();
const errors=ref(new Set<string>());
const plan=computed(()=>galleryPlan(figures.value.map(item=>({
  available:!!item.src,
  ratio:item.size ? item.size.w/item.size.h : undefined,
  caption:item.caption,
})), galleryWidth.value, p.images ? 'reply' : 'story'));
// Browser-native lazy loading may fetch far outside a scrolling reading pane.
 // Only the long-caption list needs this gate; the horizontal rail already
 // mounts only nearby slides. Preserve existing frames and titles throughout.
const nearby=ref(new Set<string>());
const probes=new Map<HTMLElement,string>();
let nearObserver:IntersectionObserver|undefined;
function removeProbe(el:HTMLElement) {
  nearObserver?.unobserve(el);
  probes.delete(el);
  if (!probes.size) {nearObserver?.disconnect();nearObserver=undefined;}
}
function syncProbe(el:HTMLElement,src:string) {
  if (probes.get(el)===src) return;
  if (probes.has(el)) removeProbe(el);
  if (!src || nearby.value.has(src) || typeof IntersectionObserver==='undefined') return;
  if (!nearObserver) nearObserver=new IntersectionObserver(entries=>{
    for (const entry of entries) {
      const target=entry.target as HTMLElement, source=probes.get(target);
      if (!entry.isIntersecting || !target.isConnected || !source) continue;
      nearby.value.add(source); removeProbe(target);
    }
  },{root:el.closest('.feed'),rootMargin:'120px 0px'});
  probes.set(el,src); nearObserver.observe(el);
}
const vListNearby:ObjectDirective<HTMLElement,string>={
  mounted:(el,b)=>syncProbe(el,b.value),
  updated:(el,b)=>syncProbe(el,b.value),
  unmounted:removeProbe,
};
function plateSource(src:string) {
  return plan.value.kind!=='list' || typeof IntersectionObserver==='undefined' || nearby.value.has(src) ? src : undefined;
}
onBeforeUnmount(()=>{nearObserver?.disconnect();probes.clear();});
const current=computed(()=>figures.value[selection.value]);
function stepImage(delta:number) {
  for(let i=selection.value+delta;i>=0&&i<figures.value.length;i+=delta){
    const item=figures.value[i];if(item?.src&&!errors.value.has(item.src)){selection.value=i;return;}
  }
}
const canStep=(delta:number)=>figures.value.some((item,i)=>(delta<0?i<selection.value:i>selection.value)&&!!item.src&&!errors.value.has(item.src));
const show=(i:number, e: MouseEvent) => {
  const item=figures.value[i];
  if (!item?.src || errors.value.has(item.src) || !dialog.value || typeof dialog.value.showModal !== 'function') return;
  origin.value = e.currentTarget as HTMLElement;
  selection.value=i;
  dialog.value.showModal();
};
const close=() => { selection.value=-1; origin.value?.focus({preventScroll:true}); origin.value=undefined; };
// Native modal traps document focus; arrow navigation operates only inside the viewer.
function containTab(e: KeyboardEvent) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dialog.value?.close(); return; }
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();stepImage(e.key==='ArrowLeft'?-1:1);}
}
const page=ref(0), previewPage=ref(0);
const overview=ref(false);
watch(()=>figures.value.length,n=>{page.value=pageIndex(page.value,n);previewPage.value=pageIndex(previewPage.value,n);});
watch(()=>p.images,(images,previous)=>{
  if (images && previous && images.length===previous.length && images.every((src,i)=>src===previous[i])) return;
  overview.value=false;page.value=previewPage.value=0;errors.value.clear();dialog.value?.close();
});
function jumpTo(i:number) {
  page.value=previewPage.value=i;
  overview.value=false;
  const rail=gallery.value?.querySelector<HTMLElement>('.g-page-rail');
  rail?.focus({preventScroll:true});
  rail?.scrollIntoView({block:'nearest'});
}
const captionIndex=computed(()=>pageIndex(previewPage.value,figures.value.length));
const ratio=computed(()=>pageRatio(figures.value.map(item=>item.size ? item.size.w/item.size.h : undefined)));
const slides=computed(()=>figures.value.map((item,i)=>item.src&&!errors.value.has(item.src)
  ? h('button',{type:'button',class:'g-page-photo','aria-label':'查看原图：'+item.name,onClick:(e:MouseEvent)=>show(i,e)},[
      h('img',{src:item.src,alt:item.name,width:item.size?.w,height:item.size?.h,loading:'lazy',decoding:'async',onError:()=>errors.value.add(item.src)})
    ])
  : h('p',{class:'g-flow-missing'},item.name+'：图片暂不可用')));
</script>
<template>
  <p v-if="images && figures.every(item=>!item.src)" class="g-flow-missing">配图暂不可用</p>
  <div v-else-if="figures.every(item => !item.src)" class="block"><p v-for="(item,i) in figures" :key="i" class="g-flow-missing"><strong>{{ item.name }}</strong><template v-if="item.caption">：{{ item.caption }}</template></p></div>
  <div v-else ref="gallery" class="g-flow-gallery block" :class="{'reply-images':images}" :data-gallery-layout="plan.kind">
    <template v-if="plan.kind === 'paged'">
      <Carousel :items="slides" :index="page" :ratio="ratio" media @preview="previewPage=$event" @settle="page=$event;previewPage=$event" />
      <!-- Captions share a single measured grid row; changing slides does not move the following prose. -->
      <div v-if="!images" class="g-page-caption-slot">
        <p v-for="(item, i) in figures" :key="item.name + ':' + i" class="g-page-caption"
           :class="{ 'is-unshown': i !== captionIndex }" :aria-hidden="i !== captionIndex ? 'true' : undefined">
          <strong>{{ item.name }}</strong><template v-if="item.caption"> · {{ item.caption }}</template>
        </p>
      </div>
      <template v-else>
        <button class="gallery-browse" type="button" :aria-expanded="overview" @click="overview=!overview">
          {{ overview ? '收起缩略图' : '浏览全部 '+figures.length+' 张' }}
        </button>
        <div v-if="overview" class="gallery-index">
          <button v-for="(item,i) in figures" :key="i" type="button" :disabled="!item.src || errors.has(item.src)"
            :aria-label="'跳至第 '+(i+1)+' 张'" :aria-current="captionIndex===i?'true':undefined"
            @click="jumpTo(i)">
            <img v-if="item.src && !errors.has(item.src)" loading="lazy" decoding="async" :src="item.src" :alt="item.name" @error="errors.add(item.src)" />
            <span v-else>不可用</span>
          </button>
        </div>
      </template>
    </template>
    <ul v-else role="list">
      <li v-for="(item,i) in figures" :key="item.name + ':' + i"
        :style="{ '--gallery-span': plan.spans[i] }"
        :data-orientation="!item.size ? undefined : item.size.w/item.size.h < .82 ? 'portrait' : item.size.w/item.size.h < 1.2 ? 'square' : 'landscape'">
        <figure v-if="item.src" class="g-flow-plate" :data-copy="measureCopy(item.caption)">
          <button v-list-nearby="plan.kind === 'list' ? item.src : ''" type="button" :class="{ 'g-plate-failed': errors.has(item.src) }"
                  :aria-label="(errors.has(item.src) ? '图片暂不可用：' : '查看：')+item.name"
                  :aria-disabled="errors.has(item.src) ? 'true' : undefined"
                  :tabindex="errors.has(item.src) ? -1 : undefined" @click="show(i, $event)">
            <img :src="plateSource(item.src)" :alt="item.name" :width="item.size?.w" :height="item.size?.h"
              :class="{ 'g-plate-awaiting': !plateSource(item.src) }"
              :style="{ aspectRatio:item.size ? item.size.w+' / '+item.size.h : '4 / 3' }"
              loading="lazy" decoding="async" @error="errors.add(item.src)" />
            <span v-if="errors.has(item.src)" class="g-plate-error-note" aria-hidden="true">图片暂不可用</span>
          </button>
          <figcaption v-if="!images"><strong>{{ item.name }}</strong><template v-if="item.caption"> · {{ item.caption }}</template></figcaption>
        </figure>
        <p v-else class="g-flow-missing">{{ item.name }}<template v-if="images"> 暂不可用</template><template v-if="item.caption"> · {{ item.caption }}</template></p>
      </li>
    </ul>
    <dialog ref="dialog" :aria-label="current?.name || '查看原图'" @close="close" @keydown="containTab">
      <header class="g-viewer-bar"><span>{{ selection+1 }} / {{ figures.length }}</span><button type="button" autofocus @click="dialog?.close()">关闭</button></header>
      <div class="g-viewer-stage"><img v-if="current?.src" :src="current.src" :alt="current.name" /></div>
      <div v-if="figures.length>1" class="g-viewer-bar"><button type="button" aria-label="上一张图片" :disabled="!canStep(-1)" @click="stepImage(-1)">‹</button><strong>{{ current?.name }}</strong><button type="button" aria-label="下一张图片" :disabled="!canStep(1)" @click="stepImage(1)">›</button></div>
      <p v-if="current?.caption">{{ current.caption }}</p>
    </dialog>
  </div>
</template>

<style scoped>
.reply-images {margin:6px 0 16px;min-width:0}
.reply-images .g-flow-plate img {object-position:center;border-radius:10px}
.reply-images :deep(.g-page-rail) {border-radius:12px;background:var(--ed-wash)}
.gallery-browse,.gallery-index button {
  min-height:44px;min-width:44px;border:0;background:none;color:var(--chat-leaf);
  padding:0;font:500 13px/1.4 var(--sans);cursor:pointer
}
.gallery-index {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(70px,100%),1fr));gap:7px}
.gallery-index button {aspect-ratio:1;border-radius:8px;background:var(--ed-wash);overflow:hidden}
.gallery-index button[aria-current] {outline:2px solid var(--chat-leaf);outline-offset:1px}
.gallery-index img {display:block;width:100%;height:100%;object-fit:contain}
@media(prefers-reduced-motion:no-preference){
  .gallery-index button,.reply-images .g-flow-plate button {transition:scale .16s ease-out}
  .gallery-index button:active,.reply-images .g-flow-plate button:active {scale:.975}
}
@media(prefers-reduced-motion:reduce){
  .reply-images dialog,.reply-images dialog::backdrop {transition:none}
}
</style>
