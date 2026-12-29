<script setup lang="ts">
import {gestureRevision,protectedChannels} from './motion'
import {planWithPerception} from '../genui/art-policy/perceptionBridge'
import { computed, ref, watch } from 'vue';
import { User, Package, Coins, MountainSnow, MapPin, Layers, SlidersHorizontal, Check } from './icons';
import { store } from '../core/storage';
import { SIDEBAR_OVERVIEW_PREF_PREFIX } from '../text/storageKeys';
import { peekTujian } from '../core/tujian';
import { resolveCategoryForKind } from '../core/worldSchema';
import { displayCategory } from '../core/entryPresentation';
import type { GameState } from '../types';
import { SIDEBAR_TYPES, sidebarMetrics, sidebarView, parseSidebarPreference, serializeSidebarPreference, toggleSidebarType, type SidebarType, type SidebarCategory } from '../genui/art-policy/sidebar';
const props = defineProps<{ state:GameState; open:boolean; slotId:string }>();
const emit = defineEmits<{ (e:'open-category',category:SidebarCategory):void }>();
const icons = { 人物:User, 物品:Package, 货币:Coins, 宗门:MountainSnow, 地点:MapPin, 其他:Layers };
// Same shelf predicate as TujianBoard's normal (non-archived, no search) view.
const current = computed(()=>{
  const counts:Partial<Record<SidebarCategory,number>>={};
  const reg = peekTujian(props.state);
  for(const e of Object.values(reg.entries)){
    if(e.archived)continue;
    const cat=resolveCategoryForKind(reg, e.kind);counts[cat]=(counts[cat]??0)+1;
  }
  return sidebarMetrics(counts);
});
const openingIds=ref<SidebarType[]>([]),hidden=ref<SidebarType[]>([]),editing=ref(false),saveFailed=ref(false);
let loadedScope='';
const storageKey=computed(()=>props.slotId?SIDEBAR_OVERVIEW_PREF_PREFIX+encodeURIComponent(props.slotId):'');
watch(()=>[props.open,storageKey.value] as const,([open,key])=>{
  editing.value=false;
  if(loadedScope!==key){loadedScope=key;hidden.value=key?parseSidebarPreference(store.get(key)):[];saveFailed.value=false;}
  openingIds.value=open?current.value.map(x=>x.id):[];
},{immediate:true});
const columns=ref(2)
watch([current,gestureRevision,()=>props.open,storageKey],()=>{
 if(!props.open)return
 const cats=current.value.map(({id})=>({id,displayType:id,authorized:true,hasInformation:true,forms:[{id:'entry',shape:'entry' as const,width:70,height:76,hitWidth:70,hitHeight:76}]}))
 const plan=planWithPerception(cats,{width:Math.max(144,Math.min(innerWidth-76,280)),height:260,gap:5,previousIds:openingIds.value},{},protectedChannels())
 if(plan.status==='defer')return
 openingIds.value=current.value.map(c=>c.id)
 columns.value=plan.status==='ready'&&plan.rows>2&&innerWidth>=300?3:2
},{immediate:true})
const view=computed(()=>sidebarView(current.value,openingIds.value,hidden.value));
// Only real known category labels and explicit existing hidden rules are offered.
const manageable=computed(()=>SIDEBAR_TYPES.filter(([,id])=>openingIds.value.includes(id)||hidden.value.includes(id)));
function toggle(id:SidebarType){
  if(!storageKey.value||loadedScope!==storageKey.value)return;
  hidden.value=toggleSidebarType(hidden.value,id);
  saveFailed.value=!store.set(storageKey.value,serializeSidebarPreference(hidden.value));
}
</script>
<template>
  <section v-if="view.visible.length || (slotId && manageable.length)" class="pb-overview" aria-label="图鉴概览" :data-material="view.material">
    <div v-if="slotId && manageable.length" class="pb-overview-head">
      <span>世界记录</span>
      <button type="button" class="pb-overview-manage" :aria-expanded="editing" :aria-label="editing ? '完成概览设置' : '调整概览显示'" @click="editing=!editing"><component :is="editing ? Check : SlidersHorizontal" aria-hidden="true"/><span>{{ editing ? '完成' : '展示' }}</span></button>
    </div>
    <div v-if="view.visible.length" class="pb-category-field" :style="{ '--columns': columns }">
      <button v-for="c in view.visible" :key="c.id" type="button" class="pb-category" :data-mark="c.mark" :aria-label="`${displayCategory(c.cat, state)} ${c.count} 项，打开分类`" @click="emit('open-category',c.cat)"><component :is="icons[c.cat]" aria-hidden="true"/><strong>{{ c.count }}</strong><span>{{ displayCategory(c.cat, state) }}</span></button>
    </div>
    <button v-if="view.pending && !editing" class="update-categories" type="button" @click="openingIds = current.map(c => c.id)">显示新增分类</button>
    <div v-if="editing" class="pb-overview-options" aria-label="概览展示偏好">
      <button v-for="[cat,id] in manageable" :key="id" type="button" :aria-pressed="!hidden.includes(id)" @click="toggle(id)">{{ displayCategory(cat, state) }}<Check v-if="!hidden.includes(id)" aria-hidden="true"/></button>
      <p>只改变侧栏展示，图鉴与小说记录不受影响。</p>
    </div>
    <p v-if="saveFailed" role="status" class="pb-overview-warning">无法保存展示偏好，本次会话有效。</p>
  </section>
</template>
