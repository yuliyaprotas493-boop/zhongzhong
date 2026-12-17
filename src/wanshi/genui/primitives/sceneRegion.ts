import { h, ref, type VNode } from 'vue';
import { SCENE_INPUTS, SCENE_LIMITS } from '../schema/scene';
import { SCENE_CLOCK, type SceneParam } from './sceneMath';
import { createSceneBrush, type BrushBox } from './sceneBrush';

// A region is a shared view over four existing ordinary local numbers.
// Its gesture owns no storage, action, signal publisher or separate clock.
type Values = Readonly<Record<string,number>>;
export type RegionSpec = readonly [string,string,string,string];
const W=SCENE_LIMITS.canvasWidth, H=SCENE_LIMITS.canvasHeight;
const reserved=new Set<string>([...SCENE_INPUTS,...SCENE_CLOCK]);
const valid=(box:BrushBox)=>box.every(Number.isInteger) &&
  0<=box[0] && box[0]<box[2] && box[2]<=W &&
  0<=box[1] && box[1]<box[3] && box[3]<=H;
export const readRegion=(keys:RegionSpec,values:Values):BrushBox =>
  [values[keys[0]],values[keys[1]],values[keys[2]],values[keys[3]]];
export function regionSpec(raw:unknown,params:unknown,editable:readonly SceneParam[],occupied:Set<string>):RegionSpec|undefined {
  if(typeof raw!=='string' || raw.length>512 || !Array.isArray(params))return;
  const parts=raw.split(',').map(s=>s.trim());
  if(parts.length!==4 || new Set(parts).size!==4)return;
  const fields=parts as unknown as RegionSpec;
  const values:Record<string,number>=Object.create(null);
  for(let i=0;i<4;i++){
    const key=fields[i]!;
    if(!key || reserved.has(key) || occupied.has(key))return;
    const p=editable.find(q=>q.name===key);
    if(!p || p.min!==0 || p.max!==(i%2?H:W) || p.step!==1 || !Number.isInteger(p.value))return;
    const matches=params.filter(row=>typeof row==='string' && row.trim().startsWith(key+'='));
    // A clamped default or duplicate declaration cannot acquire joint ownership.
    if(matches.length!==1 || Number(matches[0].split('=')[1]?.split(':')[0])!==p.value)return;
    values[key]=p.value;
  }
  return valid(readRegion(fields,values))?fields:undefined;
}

export function regionLimit(keys:RegionSpec,key:string,values:Values) {
  const at=keys.indexOf(key);
  if(at<0)return;
  const peer=values[keys[at^2]!]!;
  return at<2 ? {min:0,max:peer-1} : {min:peer+1,max:at%2?H:W};
}
export const preservesRegion=(keys:RegionSpec|undefined,values:Values) =>
  !keys || valid(readRegion(keys,values));

export function createRegionTool(spec:()=>RegionSpec|undefined, live:()=>boolean,
    read:()=>Values, place:(next:Record<string,number>)=>void, begin:()=>void) {
  const armed=ref(false);
  let retired=false;
  const available=()=>!retired && live() && !!spec();
  const active=()=>armed.value && available();
  const position=()=>readRegion(spec()!,read());
  const gesture=createSceneBrush(active,position, box=>{
    const keys=spec();
    if(!keys || !active() || !valid(box))return;
    const next={...read()};
    keys.forEach((k,i)=>{next[k]=box[i]!;});
    place(next);
  });
  const close=()=>{gesture.cancel();armed.value=false;};
  const open=()=>{
    if(!available())return;
    if(armed.value){close();return;}
    begin();armed.value=true;
  };
  return {
    active,close, drawing:gesture.drawing,
    dispose:()=>{retired=true;gesture.dispose();},
    tools:():VNode=>h('div',{key:'brush-tools',class:'g-ink-tools g-brush-tools'},[
      h('button',{type:'button','aria-pressed':active(),title:'拖动框选范围，也可以用图下方的滑杆调整',
        onClick:(e:MouseEvent)=>{const button=e.currentTarget as Element;
          if(button?.isConnected!==false&&!button?.closest?.('[inert]'))open();},
        onKeydown:(e:KeyboardEvent)=>{if(e.key==='Escape'&&active()){e.preventDefault();close();}}},[
        h('svg',{width:16,height:16,viewBox:'0 0 20 20',fill:'none',stroke:'currentColor','aria-hidden':'true','stroke-linecap':'round','stroke-width':1.6},[
          h('path',{d:'M3 7V3h4m6 0h4v4m0 6v4h-4m-6 0H3v-4M3 10h.01M17 10h.01M10 3h.01M10 17h.01'}),
        ]), active()?'退出框选':'框选'
      ])
    ]),
    layer:():VNode|null=>{
      if(!spec())return null;
      const [x,y,r,b]=position();
      const width=r-x,height=b-y;
      const geometry={x,y,width,height,'vector-effect':'non-scaling-stroke',rx:0.15};
      // Preserve real boundaries even for a one-unit selection. A paper
      // under-stroke keeps the same line legible over light and dark plots.
      return h('g',{key:'brush',class:'g-scene-brush','aria-hidden':'true'},[
        h('g',{'pointer-events':'none'},[
          h('rect',{...geometry,fill:'none',stroke:'var(--paper, white)','stroke-width':3.6,opacity:.85}),
          h('rect',{...geometry,class:'g-scene-brush-box',fill:'var(--universal-accent, currentColor)',
            'fill-opacity':active()? .09 : .035,stroke:'var(--universal-ink, currentColor)',
            'stroke-width':active()?1.8:1.25,'stroke-dasharray':active()?undefined:'5 3'}),
        ]),
        gesture.layer(),
      ]);
    },
  };
}
