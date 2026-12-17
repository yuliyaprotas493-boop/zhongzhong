// Bounded Scene composition. Plain data in/out: no Vue, DOM, host access, or
// second state authority. Matrix/expansion semantics are a Rust parity boundary.
import { splitSceneFields } from './sceneGeometry';
import { evalSceneExpr } from './sceneMath';
import { sceneObjectToString, flattenSceneObjects } from './sceneObjectCodec';
import { parseSceneClip, type SceneClip } from './scenePaint';
import type { SceneBounds } from './sceneViewport';

export type SceneMatrix = [number, number, number, number, number, number];
export const SCENE_IDENTITY: SceneMatrix = [1, 0, 0, 1, 0, 0];
const MAX_DEPTH = 8, MAX_ENTRIES = 120, MAX_LEAVES = 5760, MAX_VISITS = 12000;
const validName = (s: string) => /^[\p{L}_][\p{L}\p{N}_-]{0,39}$/u.test(s);
const finiteMatrix = (m: SceneMatrix) => m.every(n => Number.isFinite(n) && Math.abs(n) <= 1e6);
export function composeSceneMatrix(a: SceneMatrix, b: SceneMatrix): SceneMatrix {
  return [a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1], a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3], a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]];
}
export function transformSceneBounds(b: SceneBounds, m: SceneMatrix): SceneBounds {
  const pts = [[b[0],b[1]],[b[0],b[3]],[b[2],b[1]],[b[2],b[3]]].map(([x,y]) => [m[0]*x!+m[2]*y!+m[4],m[1]*x!+m[3]*y!+m[5]]);
  return [Math.min(...pts.map(p=>p[0]!)),Math.min(...pts.map(p=>p[1]!)),Math.max(...pts.map(p=>p[0]!)),Math.max(...pts.map(p=>p[1]!))];
}
export function sceneGroupTransform(fields: string[], vars: Record<string, number>): {matrix: SceneMatrix; opacity: number; clip?: SceneClip} | null {
  let clip: SceneClip | undefined;
  if (fields.at(-1)?.startsWith('clip=')) {
    const parsed = parseSceneClip(fields.at(-1)!.slice(5), vars); if (!parsed) return null;
    clip=parsed; fields=fields.slice(0,-1);
  }
  if (fields.length !== 0 && fields.length !== 5 && fields.length !== 6) return null;
  const values = fields.map(v=>evalSceneExpr(v,vars));
  if (values.some(v=>v===null)) return null;
  const [x=0,y=0,sx=1,sy=1,angle=0,opacity=1] = values as number[];
  if (Math.abs(x)>1000 || Math.abs(y)>1000 || Math.abs(sx)>16 || Math.abs(sy)>16 || opacity<0 || opacity>1) return null;
  const r=(angle%360)*Math.PI/180, c=Math.cos(r), s=Math.sin(r);
  // Quantize once: emitted SVG and camera use the identical local matrix.
  const matrix=[c*sx,s*sx,-s*sy,c*sy,x,y].map(n=>Number(n.toFixed(8))) as SceneMatrix;
  return {matrix,opacity,...(clip?{clip}:{})};
}
type RawNode = {kind:'leaf';raw:string} | {kind:'group';fields:string[];children:RawNode[]} | {kind:'use';name:string;fields:string[]};
export type SceneComposedNode = {kind:'leaf';raw:string;vars:Record<string,number>} | {kind:'group';matrix:SceneMatrix;opacity:number;clip?:SceneClip;children:SceneComposedNode[]};
export interface SceneComposition {nodes:SceneComposedNode[]; invalid:number; truncated:boolean}

export interface SceneObjectPlan { root: RawNode[]; defs: Map<string,RawNode[]>; invalid: number; truncated: boolean }
export function prepareSceneObjects(input: unknown): SceneObjectPlan {
  const root:RawNode[]=[]; const defs=new Map<string,RawNode[]>();
  const frames:{kind:'root'|'group'|'def';nodes:RawNode[];fields?:string[];name?:string;valid:boolean}[]=[{kind:'root',nodes:root,valid:true}];
  let invalid=0, truncated=false;
  const entries=Array.isArray(input)?(flattenSceneObjects(input,MAX_ENTRIES) ?? input):[];
  if(entries.length>MAX_ENTRIES){invalid+=entries.length-MAX_ENTRIES;truncated=true;}
  // Parse the flat wire first. Definitions are local to this Scene and never
  // paint until used. Forward references work without evaluating raw code.
  for(const entry of entries.slice(0,MAX_ENTRIES)){
    const raw=typeof entry==='string'?entry:sceneObjectToString(entry);
    if(raw===null){invalid++;continue;}
    const fields=splitSceneFields(raw.trim(),','); const head=fields[0]; const cur=frames[frames.length-1]!;
    if(head==='group'||head==='def'){
      const name=fields[1]??'';
      const valid=cur.valid && frames.length<=MAX_DEPTH && (head==='group' || (frames.length===1&&fields.length===2&&validName(name)&&!defs.has(name)));
      if(!valid)invalid++;
      frames.push({kind:head,nodes:[],fields:fields.slice(1),name,valid});continue;
    }
    if(head==='end'&&fields.length===1){
      if(frames.length===1){invalid++;continue;}
      const done=frames.pop()!; if(!done.valid)continue;
      if(done.kind==='def')defs.set(done.name!,done.nodes);
      else frames[frames.length-1]!.nodes.push({kind:'group',fields:done.fields!,children:done.nodes});
      continue;
    }
    if(!cur.valid)continue;
    if(head==='use')cur.nodes.push({kind:'use',name:fields[1]??'',fields:fields.slice(2)});
    else cur.nodes.push({kind:'leaf',raw});
  }
  // Unclosed blocks are not committed: do not paint half a definition.
  invalid+=frames.length-1;
  return {root,defs,invalid,truncated};
}

export function expandSceneObjects(plan: SceneObjectPlan, vars: Record<string,number>): SceneComposition {
  const {root,defs}=plan;
  let {invalid,truncated}=plan;
  let leaves=0, visits=0;
  const expand=(nodes:RawNode[], local:Record<string,number>, depth:number, active:ReadonlySet<string>, parent:SceneMatrix):SceneComposedNode[]=>{
    const out:SceneComposedNode[]=[];
    for(const n of nodes){
      if(truncated && (visits>=MAX_VISITS||leaves>=MAX_LEAVES))break;
      if(++visits>MAX_VISITS){truncated=true;invalid++;break;}
      if(n.kind==='leaf'){
        // repeat 次数可为表达式（实测 repeat:$input1:…），体可为 group…end 块
        // （| 分隔条目）；次数 0 合法（未选时覆盖层为空），上限仍 48。
        const rawTrim=n.raw.trim();
        let repeat: {countToken:string;body:string}|null=null;
        if(rawTrim.startsWith('repeat:')){
          let nesting=0, at=-1;
          for(let i=7;i<rawTrim.length;i++){
            const ch=rawTrim[i]!;
            if(ch==='(')nesting++;
            else if(ch===')')nesting--;
            else if(ch===':'&&nesting===0){at=i;break;}
          }
          if(at>7)repeat={countToken:rawTrim.slice(7,at),body:rawTrim.slice(at+1).trim()};
        }
        if(repeat){
          const body=repeat.body;
          const countValue=evalSceneExpr(repeat.countToken,local);
          if(countValue===null||countValue<0||/^repeat:/.test(body)){invalid++;continue;}
          const count=Math.min(48,Math.floor(countValue));
          const f=splitSceneFields(body,',');
          let items:RawNode[];
          if(f[0]==='group'){
            const plan=prepareSceneObjects(splitSceneFields(body,'|'));
            if(plan.invalid||!plan.root.length){invalid++;continue;}
            items=plan.root;
          }else if(['def','end'].includes(f[0]??'')){invalid++;continue;}
          else items=[f[0]==='use'?{kind:'use',name:f[1]??'',fields:f.slice(2)}:{kind:'leaf',raw:body}];
          for(let i=0;i<count;i++){
            if(visits>=MAX_VISITS||leaves>=MAX_LEAVES){truncated=true;invalid++;break;}
            out.push(...expand(items,{...local,i},depth,active,parent));
          }
        }else if(leaves>=MAX_LEAVES){truncated=true;invalid++;break;}
        else {leaves++;out.push({kind:'leaf',raw:n.raw,vars:local});}
        continue;
      }
      if(depth>=MAX_DEPTH){invalid++;continue;}
      const t=sceneGroupTransform(n.fields,local);
      if(!t){invalid++;continue;}
      const combined=composeSceneMatrix(parent,t.matrix);
      if(!finiteMatrix(combined)){invalid++;continue;}
      let children:SceneComposedNode[];
      if(n.kind==='use'){
        const def=defs.get(n.name);
        if(!def||active.has(n.name)){invalid++;continue;}
        children=expand(def,local,depth+1,new Set([...active,n.name]),combined);
      }else children=expand(n.children,local,depth+1,active,combined);
      if(children.length)out.push({kind:'group',...t,children});
    }
    return out;
  };
  return {nodes:expand(root,vars,0,new Set(),SCENE_IDENTITY),invalid,truncated};
}

export function composeSceneObjects(input: unknown, vars: Record<string,number>): SceneComposition {
  return expandSceneObjects(prepareSceneObjects(input),vars);
}
