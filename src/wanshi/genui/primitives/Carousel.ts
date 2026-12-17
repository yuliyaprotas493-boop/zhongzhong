import {defineComponent,h,ref,onMounted,onBeforeUnmount,watch,nextTick,type PropType,type VNodeChild} from 'vue';
import {connectPageRail,pageIndex,pageSegments,mountPage} from './pageRail';

/** Full-page media uses a fixed viewing stage; arbitrary components keep natural height. */
export default defineComponent({
 props:{items:{type:Array as PropType<VNodeChild[]>,required:true},index:{type:Number,required:true},locked:Boolean,loop:Boolean,media:Boolean,ratio:{type:Number,default:1.25}},
 emits:['settle','preview'],
 setup(props,{emit}){
  const rail=ref<HTMLElement>(),current=ref(pageIndex(props.index,props.items.length));
  let controller:ReturnType<typeof connectPageRail>|undefined;
  onMounted(()=>{if(rail.value)controller=connectPageRail(rail.value,{count:()=>props.items.length,index:()=>props.index,locked:()=>props.locked,loop:()=>props.loop,preview:i=>{current.value=i;emit('preview',i);},settle:i=>emit('settle',i)});});
  watch(()=>[props.index,props.items.length,props.locked],()=>nextTick(()=>controller?.sync(props.index)));
  onBeforeUnmount(()=>controller?.destroy());
  return ()=>{
   const n=props.items.length, i=pageIndex(current.value,n);
   return h('div',{class:'g-paged-gallery','data-media-pages':props.media?'':undefined,style:{'--page-ratio':String(props.ratio)}},[
    h('div',{ref:rail,class:'g-carousel-content g-page-rail',role:'region','aria-label':props.media?'左右浏览图组':'左右浏览内容',tabindex:n>1&&!props.locked?0:undefined,style:{overflowX:props.locked?'hidden':'auto'}},props.items.map((child,j)=>h('div',{key:j,class:'g-slide g-page-slide',inert:j!==i,'aria-hidden':j!==i?'true':undefined},mountPage(props.media,i,j)?[child]:[]))),
    n>1?h('div',{class:'g-page-nav'},[
     h('div',{class:'g-page-scrubber'},[
      h('div',{class:'g-page-segments','aria-hidden':'true'},pageSegments(n,i).map((state,j)=>h('span',{key:j,'data-page-state':state}))),
      h('input',{type:'range',min:0,max:n-1,step:1,value:i,disabled:props.locked,'aria-label':props.media?'浏览图组':'浏览内容','aria-valuetext':`第 ${i+1} ${props.media?'张':'页'}，共 ${n} ${props.media?'张':'页'}`,onInput:(e:Event)=>controller?.jump(Number((e.target as HTMLInputElement).value)),onChange:()=>controller?.commit()})
     ]),
     h('span',{class:'g-page-count','aria-hidden':'true'},`${i+1}/${n}`)
    ]):null
   ]);
  };
 }
});
