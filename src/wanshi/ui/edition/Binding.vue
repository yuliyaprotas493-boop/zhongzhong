<script setup lang="ts">
import {computed} from 'vue'

// A small two-ink print chosen by the work, never by its save slot or date.
// Covers therefore stay identical between the shelf, archive and a resumed book.
const props=defineProps<{title:string;unwritten?:boolean}>()
const palettes=[
  ['#213c50','#598990','#f7e6b9'],['#482d30','#ac6043','#ffdbaa'],
  ['#254539','#65907b','#ffe1ae'],['#353154','#736793','#f4e9d0'],
  ['#243e65','#647fac','#fff0cd'],['#5a4228','#b58e53','#ffffd9']
]
const seed=computed(()=>Array.from(props.title).reduce((a,ch)=>(a*31+ch.codePointAt(0)!)%7919,17))
const pigment=computed(()=>props.unwritten ? ['#a99986','#ccbca6','#fffbef'] : palettes[seed.value%palettes.length])
const plate=computed(()=>{
  if (props.unwritten) return 'folio'
  const title=props.title
  if (/门|馆|楼|房|室|廊|窗|闭|局|塔|城/.test(title)) return 'threshold'
  if (/昨|回|记|梦|重|返|环|镜|错|影/.test(title)) return 'orbit'
  if (/海|江|雨|潮|河|岸|湖|舟|船|渡/.test(title)) return 'tide'
  if (/晨|晓|日|昏|光|夜|霞|暮|星|月/.test(title)) return 'sun'
  return ['threshold','tide','orbit','sun','fold'][Math.floor(seed.value/7)%5]
})
const run = computed(()=> seed.value%13-6)
const waves=computed(()=>{
  if (plate.value!=='tide') return ''
  let d=''
  for(let line=0;line<13;line++){
    const y=42+line*5
    d+='M-10 '+y+'Q17 '+(y-24+run.value)+' 56 '+(y+3)+'T116 '+(y+run.value)
  }
  return d
})
</script>
<template>
  <span aria-hidden="true" class="binding" :style="{'--cloth':pigment[0],'--dye':pigment[1],'--thread':pigment[2]}">
    <svg viewBox="0 0 100 143" preserveAspectRatio="none" fill="none" stroke="currentColor" stroke-width=".8">
      <g v-if="plate==='threshold'" :transform="'translate('+run+' 0)'">
        <path stroke="none" fill="var(--cloth)" opacity=".8" d="M25 105V25L82 13V105Z"/>
        <path d="M19 104V21L87 6V104M25 104V25L82 13V104" opacity=".65"/>
        <path d="M37 104V34H72V104" opacity=".72"/>
        <path fill="currentColor" stroke="none" d="M62 38L72 34V104H62ZM62 104H72L34 148H-5Z"/>
        <path d="M48 43V100M54 43V100M10 104H110" opacity=".5"/>
        <path d="M26 108H83M15 115H88M7 126H93" opacity=".32"/>
      </g>
      <g v-else-if="plate==='orbit'" :transform="'rotate('+(-20+run)+' 53 72)'">
        <circle v-for="i in 9" :key="i" :r="42-i*1.9" :cx="47+i*1.6" :cy="66+i*1.3" :opacity=".4+i*.06"/>
        <path d="M60 20V115" stroke-width="3" stroke="var(--cloth)"/>
        <path d="M60 14V129"/>
        <circle cx="60" :cy="48+run" r="6.5" fill="currentColor"/>
        <circle cx="60" :cy="98-run" r="4" fill="var(--cloth)"/>
      </g>
      <g v-else-if="plate==='sun'">
        <circle :cx="60+run" cy="60" r="23" fill="currentColor" stroke="none"/>
        <path fill="var(--cloth)" :d="'M0 72L'+(68+run)+' 62 100 67V143H0Z'" stroke="none"/>
        <path v-for="i in 8" :key="i" :d="'M0 '+(72+i*4)+'L'+(68+run)+' '+(62+i*3)+' 100 '+(67+i*2)" :opacity="1-i*.093"/>
        <path d="M30 120H62M34 124H55" opacity=".7"/>
      </g>
      <g v-else-if="plate==='tide'">
        <path :d="waves"/>
        <path d="M55 72 48 46 77 76 52 69 45 63Z" fill="currentColor"/>
      </g>
      <g v-else-if="plate==='fold'" :transform="'translate('+run+' 0)'">
        <path d="M13 99 55 15 95 111 39 61 70 41 61 125Z"/>
        <path d="M13 99 39 61 61 125Z" fill="currentColor"/>
        <path d="M19 115 49 31 80 105Z" opacity=".65"/>
      </g>
      <path v-else d="M27 19H79V124H27ZM34 35H70M34 43H58"/>
    </svg>
  </span>
</template>
<style scoped>
.binding{display:block;position:relative;box-sizing:border-box;aspect-ratio:100/143;isolation:isolate;flex:none;
 color:var(--thread);background:linear-gradient(90deg,#0003,transparent 5%,#0003 7%,#ffffff1c 9%,transparent 12%),linear-gradient(155deg,var(--cloth) 10%,var(--dye) 59%,var(--cloth));
 border-radius:3% 6% 5% 3%;box-shadow:inset 0 1px 1px #fff4,1px 2px 0 #d1c7b2,1px 3px 0 var(--cloth),1px 6px 11px #1d190f2a;overflow:hidden}
.binding svg{position:absolute;inset:0;display:block;width:100%;height:100%;max-width:none}
.binding::after{content:'';position:absolute;inset:0;pointer-events:none;background:linear-gradient(90deg,#0002,transparent 6%,#0002 7%,#fff2 9%,transparent 12%),repeating-linear-gradient(90deg,#fff0 0 2px,#fff1 2px 3px);mix-blend-mode:soft-light}
</style>
