<script setup lang="ts">
import Waterline from './edition/Waterline.vue'
import { readAppearance, mistPalette } from './theme/appearance'
import { nextTick, onMounted, onBeforeUnmount, ref, toRef, useTemplateRef } from 'vue'
import { useImeComposer, isImeComposing, initialEnterPreference, type EnterBehavior } from '../shell/useImeComposer'
import BookFrame from './edition/BookFrame.vue'
import ChatHeader from './edition/ChatHeader.vue'
import SeedPlate from './edition/SeedPlate.vue'
import StoryComposer from './edition/StoryComposer.vue'
import StartPage from './StartPage.vue'
import type { MechanismId } from '../text/mechanisms'

const props = withDefaults(defineProps<{
  saveName?: string
  model?: string
  compact: boolean
  enterPref?: EnterBehavior
  busy?: boolean
  blocked?: boolean
  sceneAllowed?: boolean
}>(),{sceneAllowed:true,enterPref:() => initialEnterPreference()})
const emit = defineEmits<{
  chat:[query:string]
  browse:[id:string,pickOnly:boolean,mode?:MechanismId,query?:string]
  model:[]; settings:[]; saves:[]; toggleRail:[]
}>()
const explore = ref(false)
const paper = ref(readAppearance())
// The settings sheet can switch skins without remounting the welcome page.
let colors: MutationObserver | undefined
onMounted(() => {
  colors = new MutationObserver(() => { paper.value = readAppearance() })
  colors.observe(document.documentElement,{attributes:true, attributeFilter:['data-skin','data-theme','style']})
})
onBeforeUnmount(() => colors?.disconnect())
const field = useTemplateRef<InstanceType<typeof StoryComposer>>('field')
const draft = defineModel<string>({required:true})
function send() {
  if (!props.busy && draft.value.trim()) emit('chat',draft.value.trim())
}
const {onCompositionStart, onCompositionEnd, handleImeKeyDown} = useImeComposer({
  isComposing:ref(false), isImeComposing, enterPref:toRef(props,'enterPref'),
  isWriting:()=>false, closeWriting:()=>{}, onSend:send
})
function focusMain() {
  void nextTick(() => field.value?.editor?.focus({preventScroll:true}))
}
</script>

<template>
  <div v-if="explore" class="start-view">
    <StartPage :can-resume="false" resume-name="" :resume-count="0"
      :model="model" start-fresh :scene-allowed="sceneAllowed" @back="explore=false"
      @model="emit('model')" @settings="emit('settings')" @saves="emit('saves')"
      @browse="(id,only,mode) => emit('browse',id,!!only,mode)" @resume="explore=false"/>
  </div>
  <BookFrame v-else welcome label="种种" :save-name="saveName" :compact="compact" :blocked="blocked"
    @settings="emit('settings')" @saves="emit('saves')"
    @toggle-rail="emit('toggleRail')" @select="focusMain">
    <template #shelf="tools"><slot name="shelf" v-bind="tools"/></template>
    <template #default="{openMenu,showMenu,mobile}">
    <main class="chat-start">
      <ChatHeader title="种种" :model="model" welcome :show-menu="showMenu" :mobile="mobile"
        @list="openMenu" @model="emit('model')" @settings="emit('settings')"/>
      <div class="start-center">
        <div class="start-identity">
          <div v-if="mobile" class="start-lake" aria-hidden="true">
            <Waterline :active="!blocked" :night="paper.skin==='night'"
              :tint="paper.skin==='mist' ? mistPalette(paper).stops[1] : undefined"/>
          </div>
          <button type="button" class="start-seed" aria-label="探索互动故事" title="探索互动故事" @click="explore=true"><SeedPlate/></button>
          <h1>种种</h1>
        </div>
        <div class="start-compose">
          <StoryComposer ref="field" v-model="draft" chat welcome
            :phase="busy ? 'settling' : 'idle'" :opening="false" :creating="false"
            :has-history="false" :limit="2000" :continue-action="false"
            @key="handleImeKeyDown" @composition-start="onCompositionStart" @composition-end="onCompositionEnd"
            @submit="send" @explore="explore=true" @clear="draft=''"/>
        </div>
      </div>
    </main>
    </template>
  </BookFrame>
</template>

<style scoped>
.chat-start,.start-center {display:flex;flex-direction:column;min-height:0;min-width:0;box-sizing:border-box}
.chat-start {
  height:100%;position:relative;isolation:isolate;
  background:
    radial-gradient(ellipse 65% 65% at 6% 0%, color-mix(in srgb,var(--chat-sky) 50%,transparent), transparent),
    radial-gradient(ellipse 56% 62% at 96% 100%, color-mix(in srgb,var(--chat-sun) 42%,transparent),transparent)
}
.start-center {
  flex:1;align-items:center;justify-content:safe center;
  padding:0 28px clamp(55px,12dvh,146px)
}
.start-identity {
  position:relative;display:flex;justify-content:center;align-items:center;gap:8px;flex:none;
  margin-bottom:36px;padding-inline-end:22px;
}
.start-seed {
  width:108px;height:86px;display:grid;place-items:center;background:none;border:0;cursor:pointer;
  border-radius:48%;padding:0;margin:0;color:var(--chat-leaf);transition:transform .5s var(--chat-ease)
}
.start-seed svg {height:100%;width:100%}
.start-identity h1 {
  margin:0;color:var(--chat-ink);letter-spacing:.15em;
  font:500 44px/1.24 var(--chat-serif);-webkit-text-stroke:.6px;
}
.start-compose {width:min(100%,704px);flex:none;position:relative}
@media(hover:hover){.start-seed:hover {transform:translateY(-3px) rotate(-4deg)}}
@media(max-width:700px) {
  .chat-start {
    background:linear-gradient(169deg,color-mix(in srgb,var(--chat-sky) 47%,transparent),transparent 43%),
      radial-gradient(ellipse 95% 41% at 97% 100%,color-mix(in srgb,var(--chat-sun) 75%,transparent),transparent)
  }
  .start-center {flex:1;padding:0;justify-content:flex-start}
  .start-identity {
    flex:1;flex-direction:column;gap:23px;margin-bottom:0;min-height:0;
    padding:0 0 1dvh;box-sizing:border-box
  }
  .start-seed {width:clamp(132px,37vw,166px);height:auto;aspect-ratio:210/168;margin-left:18%}
  .start-identity h1 {font-size:36px;letter-spacing:.22em;padding-left:.22em}
  .start-compose {
    margin:12px auto max(18px,var(--chat-safe));width:calc(100% - 32px)
  }
}
@media(max-height:550px) {
  .start-center {padding-bottom:0}
  .start-identity {flex-direction:row;gap:8px;padding:0;margin:0 0 15px}
  .start-seed {width:66px;height:54px;margin:0}
  .start-identity h1 {font-size:26px}
  .start-compose {margin-block:5px max(8px,var(--chat-safe))}
}
@media(max-height:330px), (max-width:700px) and (max-height:435px) {
  .start-identity {display:none}
  .start-center {justify-content:flex-end}
}
@media(prefers-reduced-motion:reduce) {.start-seed {transition:none}}
.start-lake {display:none}
@media(max-width:700px) and (min-height:551px) {
  .chat-start {background:var(--chat-paper)}
  .start-identity {
    width:100%; isolation:isolate; justify-content:flex-start; padding-top:clamp(14px,6dvh,74px);
    gap:clamp(6px,1.2dvh,15px)
  }
  .start-seed {width:clamp(96px,14.5dvh,144px); margin-left:13%; touch-action:manipulation}
  .start-seed:active {transform:rotate(-5deg) scale(.94); transition-duration:.1s}
  .start-identity h1 {font:560 39px/1.25 var(--chat-serif); letter-spacing:.24em; padding-left:.24em; pointer-events:none}
  .start-lake {
    position:absolute; display:block; inset:32% 0 -13%; z-index:-1;
    mask-image:linear-gradient(transparent,#000 32%,#000 72%,transparent)
  }
  .start-lake .waterline {background-color:var(--chat-paper)}
  .start-compose {margin-bottom:max(22px,var(--chat-safe))}
}
@media(prefers-reduced-motion:reduce){.start-seed:active{transform:none;transition:none}}
</style>
