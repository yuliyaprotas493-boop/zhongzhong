// Authoring-only compatibility. Lower to existing Scene strings before the
// existing canonical validator. No evaluation, implicit binding or state writes.
import { SCENE_LIMITS, SCENE_OPS, SCENE_OP_ALIASES, SCENE_TRACK_EASES, validSceneArity } from '../schema/scene';
const NAME = /^[\p{L}_][\p{L}\p{N}_-]{0,39}$/u;
const RESERVED = new Set(['__proto__','constructor','prototype','i']);
const isRec = (v:unknown):v is Record<string,unknown> => !!v && typeof v==='object' && !Array.isArray(v);
const keys = (r:Record<string,unknown>, allowed:string[]) => Object.keys(r).every(k=>allowed.includes(k));
const name = (v:unknown):string|null => typeof v==='string' && NAME.test(v) && !RESERVED.has(v) ? v : null;
const text = (v:unknown, max=80):string|null => typeof v==='string' && v.trim() && v.length<=max && !/[|\r\n]/.test(v) ? v : null;
const numeric = (v:unknown):string|null => typeof v==='number' && Number.isFinite(v) && /^-?\d+(?:\.\d+)?$/.test(String(v)) ? String(v) : null;
const ops:Record<string,string> = { ...Object.fromEntries(SCENE_OPS.map(op => [op, op])), ...SCENE_OP_ALIASES };
// Structured numeric expressions use the same familiar ref/literal/op shape as
// K3, but references are *local Scene names*, not implicit K3 state reads.
export function sceneExpressionToString(value:unknown):string|null {
  let remaining=256;
  const visit=(v:unknown, depth:number):string|null=>{
    if(--remaining<0 || depth>12) return null;
    if(typeof v==='number') return Number.isFinite(v)?String(v):null;
    if(typeof v==='string') {
      if(!v.trim() || v.length>2000 || /[,|:=\r\n]/.test(v))return null;
      let nesting=0;
      for(const ch of v){if(ch==='(')nesting++;else if(ch===')'&&--nesting<0)return null;else if(ch===';'&&nesting===0)return null;}
      return nesting===0?v.trim():null;
    }
    if(!isRec(v))return null;
    if(Object.keys(v).length===1 && Object.hasOwn(v,'ref')) {const n=name(v.ref);return n?`$${n}`:null;}
    if(Object.keys(v).length===1 && Object.hasOwn(v,'literal')) return typeof v.literal==='number'&&Number.isFinite(v.literal)?String(v.literal):null;
    if(!keys(v,['op','args']) || typeof v.op!=='string' || !Object.hasOwn(ops,v.op) || !Array.isArray(v.args) || !v.args.length || v.args.length>64)return null;
    const op=ops[v.op]!;
    const n=v.args.length;
    if(!validSceneArity(op,n))return null;
    const args=v.args.map(x=>visit(x,depth+1));
    if(args.some(x=>x===null))return null;
    const result=`${op}(${args.join(';')})`;
    return result.length<=2000?result:null;
  };
  return visit(value,0);
}
// Reject delimiter injection into the existing wire fields; the authoritative
// parsers still decide value validity, references, budgets and execution.
const expression=(v:unknown):string|null=>{const s=sceneExpressionToString(v);return s&&!/[,|:=\r\n]/.test(s)?s:null;};
type Field='params'|'readouts'|'relations'|'tracks';
function lower(field:Field,r:Record<string,unknown>):string|null {
  if(field==='params') {
    if(!keys(r,['name','value','min','max','step','label']))return null;
    const n=name(r.name), v=numeric(r.value), lo=numeric(r.min), hi=numeric(r.max), step=numeric(r.step);
    const label=text(r.label??n);
    if(!n||v===null||lo===null||hi===null||step===null||!label||Number(lo)>Number(hi)||Number(step)<=0||Number(v)<Number(lo)||Number(v)>Number(hi))return null;
    return `${n}=${v}:${lo}:${hi}:${step}:${label}`;
  }
  if(field==='readouts') {
    if(!keys(r,['label','expression','unit']))return null;
    const label=text(r.label), e=expression(r.expression), u=r.unit===undefined?'':r.unit===''?'':text(r.unit,24);
    return label&&e&&u!==null?`${label}|${e}${u?'|'+u:''}`:null;
  }
  if(field==='relations') {
    const e=expression(r.expression);
    if(!e)return null;
    if(r.kind==='let'&&keys(r,['kind','name','expression'])) {const n=name(r.name);return n?`let ${n}=${e}`:null;}
    const label=text(r.label);
    if(!label)return null;
    if(r.kind==='check'&&keys(r,['kind','label','expression']))return `check|${label}|${e}`;
    if(r.kind==='seek'&&keys(r,['kind','param','label','expression'])) {const n=name(r.param);return n?`seek|${n}|${label}|${e}`:null;}
    if(r.kind==='solve'&&keys(r,['kind','params','label','expression','objective'])&&Array.isArray(r.params)&&r.params.length>=2&&r.params.length<=4){
      const ns=r.params.map(name);if(ns.some(n=>n===null)||new Set(ns).size!==ns.length)return null;
      const head=`solve|${ns.join(',')}|${label}|${e}`;
      if(r.objective===undefined)return head;
      const o=r.objective;
      if(!isRec(o)||!keys(o,['direction','expression'])||(o.direction!=='min'&&o.direction!=='max'))return null;
      const score=expression(o.expression);return score?`${head}|${o.direction}|${score}`:null;
    }
    return null;
  }
  if(r.kind==='cue'&&keys(r,['kind','time','label'])) {const t=numeric(r.time), label=text(r.label,120);return t!==null&&Number(t)>=0&&label?`cue=${t}|${label}`:null;}
  if(r.kind!=='track'||!keys(r,['kind','param','keys','ease'])||!Array.isArray(r.keys)||r.keys.length<2||r.keys.length>80)return null;
  const n=name(r.param),ease=r.ease??'linear';
  if(!n||typeof ease!=='string'||!(SCENE_TRACK_EASES as readonly string[]).includes(ease))return null;
  const frames=r.keys.map(k=>{if(!isRec(k)||!keys(k,['time','value']))return null;const t=numeric(k.time),v=expression(k.value);return t!==null&&Number(t)>=0&&v?`${t}=${v}`:null;});
  return frames.some(f=>f===null)?null:`${n}:${frames.join(',')}:${ease}`;
}
// Atomic at the field boundary. Never truncate a structured declaration or
// silently turn a malformed formula into a number. Existing strings are untouched.
const CAPS:Record<Field,number>={params:SCENE_LIMITS.params,readouts:SCENE_LIMITS.readouts,relations:SCENE_LIMITS.relations,tracks:SCENE_LIMITS.tracks};
export function lowerSceneAuthoringRows(field:Field, rows:unknown[]):string[]|null {
  if(rows.every(r=>typeof r==='string'))return rows as string[];
  if(rows.length>CAPS[field])return null;
  const result=rows.map(r=>typeof r==='string'?r:isRec(r)?lower(field,r):null);
  return result.every((r):r is string=>r!==null&&r.length<=2000)?result:null;
}
