import {defineComponent,h,ref,onMounted,onBeforeUnmount} from 'vue';
import {activateModal} from '../../ui/modalLifecycle';
/** Browser top layer provides background inertness, keyboard navigation and focus restoration.
 * Keep model/host authorization in the calling primitive: cancel requests do not close locally. */
export default defineComponent({name:'GenuiNativeModal',props:{label:String,closable:Boolean},emits:['dismiss'],setup(p,{slots,emit}){
 const el=ref<HTMLDialogElement>();let cleanup:(()=>void)|undefined;const gone=ref(false);
 const dismiss=()=>{if(gone.value)return;const d=el.value;if(d?.open)d.close();gone.value=true;cleanup?.();cleanup=undefined;setTimeout(()=>emit('dismiss'),300);};
 onMounted(()=>{if(el.value)cleanup=activateModal(el.value);});
 onBeforeUnmount(()=>cleanup?.());
 return()=>gone.value?null:h('dialog',{ref:el,tabindex:-1,'aria-label':p.label||'详情','aria-modal':'true',
  onCancel:(e:Event)=>{e.preventDefault();dismiss();},
  onClick:(e:MouseEvent)=>{if(e.target===e.currentTarget)dismiss();},
  onKeydown:(e:KeyboardEvent)=>{if(e.key==='Escape'&&el.value?.hasAttribute('data-modal-fallback')){e.preventDefault();dismiss();}}
 },slots.default?.());
}});
