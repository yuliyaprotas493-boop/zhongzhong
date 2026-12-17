// Pure scene arithmetic / parameter sampling. No Vue, DOM, model, or host state.
import { SCENE_INPUTS, SCENE_LIMITS, SCENE_OP_ALIASES, SCENE_TRACK_EASES, SCENE_TRACK_MODES, validSceneArity } from '../schema/scene';
export { SCENE_INPUTS };
// This module is the parity boundary for future egi-core Rust/WASM migration.
const str = (v: unknown): string => typeof v === 'string' ? v : '';
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const fmt = (v: number) => String(Math.round(v * 100) / 100);

/* ---------------- G 表达式 ---------------- */
// 坐标 token：数字 | $参数 | op(a;b) 嵌套（分号分隔参数，逗号留给对象字段）；
// op 白名单同 PROTOCOL_G。除零/负开根返回 null（不将无定义结果显示为事实）；结果夹 ±1e6；深度 ≤12。
// Deterministic 1D value noise. Lattice samples have no mutable seed,
// smoothstep keeps value and first derivative continuous across cells.
function sceneNoise(seed:number,x:number):number {
  if (!Number.isInteger(seed)) return NaN;
  const i=Math.floor(x), f=x-i;
  function lattice(k:number) {
    let h = Math.imul(seed,0x9e3779b1) + Math.imul(k,0x85ebca6b) + 0x3c6ef372;
    h = Math.imul(h^(h>>>16),0x7feb352d);
    h = Math.imul(h^(h>>>15),0x846ca68b);
    return ((h^(h>>>16))>>>0)/4294967296;
  }
  const a=lattice(i);
  return a+(lattice(i+1)-a)*(f*f*(3-2*f));
}
const OPS: Record<string, (a: number[]) => number> = {
  add: a => a.reduce((x, y) => x + y, 0),
  sub: a => a.slice(1).reduce((x, y) => x - y, a[0] ?? 0),
  mul: a => a.reduce((x, y) => x * y, 1),
  div: a => a[0]! / a[1]!,
  min: a => Math.min(...a),
  max: a => Math.max(...a),
  sin: a => Math.sin(((a[0] ?? 0) * Math.PI) / 180),
  cos: a => Math.cos(((a[0] ?? 0) * Math.PI) / 180),
  sqrt: a => Math.sqrt(a[0]!),
  abs: a => Math.abs(a[0] ?? 0),
  neg: a => -(a[0] ?? 0),
  eq: a => Number(a[0] === a[1]),
  neq: a => Number(a[0] !== a[1]),
  lt: a => Number(a[0]! < a[1]!),
  lte: a => Number(a[0]! <= a[1]!),
  gt: a => Number(a[0]! > a[1]!),
  gte: a => Number(a[0]! >= a[1]!),
  not: a => Number(a[0] === 0),
  clamp: a => a[1]! <= a[2]! ? clamp(a[0]!, a[1]!, a[2]!) : NaN,
  floor: a => Math.floor(a[0]!),
  ceil: a => Math.ceil(a[0]!),
  round: a => Math.round(a[0]!),
  mod: a => a[0]! % a[1]!,
  noise: a => sceneNoise(a[0]!,a[1]!),
};
// 两套运算词互通：外层表达式 subtract/multiply/divide 与 Scene 短名 sub/mul/div
// 模型常混用（强模型实测 subtract/$mul 写进 Scene 全丢图元），解析层接住别名，
// 不逼模型记哪层用哪套。$op(...) 形同理（$ 只该加在变量上，模型高频误加）。
const OP_ALIASES: Readonly<Record<string, string>> = SCENE_OP_ALIASES;

// Syntax-only cache: never retain a variable, getter, state, result or budget.
// A bounded FIFO admits immutable token plans; long/unique input cannot grow it forever.
// Preserve the legacy top-level +/- backtracking (notably hyphenated variable names).
type Split = { at: number; add: boolean };
type Call = { op: string; args: string[] };
export type ExprSyntax = { literal?: number; ref?: string; splits?: Split[]; call?: Call | null };
const MAX_SYNTAX_ENTRIES = 2048, MAX_SYNTAX_UNITS = 256_000;
const syntaxCache = new Map<string, { syntax: ExprSyntax; cost: number }>();
let syntaxUnits = 0;
function compileSyntax(t: string): ExprSyntax {
  const cached = syntaxCache.get(t);
  if (cached) return cached.syntax;
  const syntax: ExprSyntax = {};
  let cost = t.length + 32;
  if (/^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(t)) syntax.literal = Number(t);
  else {
    const ref = /^\$([\p{L}_][\p{L}\p{N}_-]*)$/u.exec(t);
    if (ref) syntax.ref = ref[1]!;
    // A simple reference can never have a fallback split or call.
    if (!ref || t.includes('-')) {
      const splits: Split[] = [];
      let nesting = 0;
      for (let i = t.length - 1; i > 0; i--) {
        const ch = t[i];
        if (ch === ')') nesting++;
        else if (ch === '(') nesting--;
        else if (nesting === 0 && (ch === '+' || ch === '-')) {
          splits.push({at:i,add:ch==='+'});
          cost += 32;
        }
      }
      syntax.splits = splits;
      const call = /^\$?([a-z]+)\((.*)\)$/.exec(t);
      const callOp = call ? OP_ALIASES[call[1]!] ?? call[1]! : '';
      if (call && (Object.hasOwn(OPS, callOp) || ['if','and','or'].includes(callOp))) {
        const inner=call[2]!, args:string[]=[];
        let level=0, start=0, valid=true;
        for(let i=0;i<inner.length;i++) {
          if(inner[i]==='(') level++;
          else if(inner[i]===')') {if(--level<0){valid=false;break;}}
          else if(inner[i]===';'&&level===0){args.push(inner.slice(start,i));start=i+1;}
        }
        args.push(inner.slice(start));
        if(valid&&level===0&&args.every(a=>a.trim())) { syntax.call={op:callOp,args}; cost+=inner.length+args.length*16; }
      }
    }
  }
  if(cost<=MAX_SYNTAX_UNITS) {
    while(syntaxCache.size>=MAX_SYNTAX_ENTRIES || syntaxUnits+cost>MAX_SYNTAX_UNITS) {
      const oldest=syntaxCache.keys().next().value!;
      syntaxUnits-=syntaxCache.get(oldest)!.cost; syntaxCache.delete(oldest);
    }
    syntaxCache.set(t,{syntax,cost}); syntaxUnits+=cost;
  }
  return syntax;
}
// Detached read-only syntax view for the bounded native batch compiler.
// The cache itself is never exposed to callers.
export function sceneBatchSyntax(token:string): ExprSyntax {
  const s=compileSyntax(token);
  return {literal:s.literal,ref:s.ref,splits:s.splits?.map(x=>({...x})),call:s.call?{op:s.call.op,args:[...s.call.args]}:null};
}
function bounded(n:number, strict?:boolean):number|null {
  return !Number.isFinite(n)||(strict&&Math.abs(n)>1e6)?null:clamp(n,-1e6,1e6);
}
function productSplit(t:string):number {
    let nesting=0, at=-1;
    for(let i=0;i<t.length;i++){
      const ch=t[i]!;
      if(ch==='(')nesting++;
      else if(ch===')')nesting--;
      else if(nesting===0&&(ch==='*'||ch==='/'||ch==='%')&&i>0)at=i;
    }
    return at;
}
export function evalSceneExpr(token: string, vars: Record<string, number>, depth = 0, budget: { remaining: number; strict?: boolean } = { remaining: 256 }): number | null {
  const t=token.trim();
  if (--budget.remaining<0||!t||t.length>2000||depth>12) return null;
  const syntax=compileSyntax(t);
  if(syntax.literal!==undefined)return bounded(syntax.literal,budget.strict);
  // 纯括号包裹（($i+$input1) 单独成段）：剥一层同义求值。
  if(t.startsWith('(')&&t.endsWith(')')){
    let nesting=0, wraps=true;
    for(let i=0;i<t.length;i++){
      if(t[i]==='(')nesting++;
      else if(t[i]===')'&&--nesting===0&&i<t.length-1){wraps=false;break;}
    }
    if(wraps&&nesting===0)return evalSceneExpr(t.slice(1,-1),vars,depth+1,budget);
  }
  if(syntax.ref&&Object.hasOwn(vars,syntax.ref))return bounded(vars[syntax.ref]!,budget.strict);
  if(syntax.splits)for(const split of syntax.splits){
    const a=evalSceneExpr(t.slice(0,split.at),vars,depth+1,budget);
    const b=evalSceneExpr(t.slice(split.at+1),vars,depth+1,budget);
    if(a!==null&&b!==null)return bounded(split.add?a+b:a-b,budget.strict);
    if(budget.remaining<=0)return null;
  }
  // 中缀 */%（强模型实测 $i*14%98）：+,- 已由 splits 先切（低优先级），
  // 这里切最后一个顶层 */% 左结合。括号内不切，调用形不误伤。
  if(!syntax.call){
    const at=productSplit(t), op=t[at];
    if(at>0){
      const a=evalSceneExpr(t.slice(0,at),vars,depth+1,budget);
      const b=a===null?null:evalSceneExpr(t.slice(at+1),vars,depth+1,budget);
      if(a!==null&&b!==null)return bounded(op==='*'?a*b:op==='/'?a/b:a%b,budget.strict);
      if(budget.remaining<=0)return null;
    }
  }
  if(!syntax.call)return null;
  const {op,args}=syntax.call;
  if(op==='if'){
    if(args.length!==3)return null;
    const condition=evalSceneExpr(args[0]!,vars,depth+1,budget);
    return condition===null?null:evalSceneExpr(args[condition!==0?1:2]!,vars,depth+1,budget);
  }
  if(op==='and'||op==='or'){
    if(args.length<2)return null;
    for(const arg of args){
      const value=evalSceneExpr(arg,vars,depth+1,budget);
      if(value===null)return null;
      if(op==='and'&&value===0)return 0;
      if(op==='or'&&value!==0)return 1;
    }
    return op==='and'?1:0;
  }
  const values:number[]=[];
  for(const arg of args){const v=evalSceneExpr(arg,vars,depth+1,budget);if(v===null)return null;values.push(v);}
  if(!validSceneArity(op,values.length))return null;
  return bounded(OPS[op]!(values),budget.strict);
}

// Curves evaluate the same expression at many points. Specialize only a
// straight line of operations for this frame. No generated JS and no cache of
// user values. Short circuiting, aliases needing backtracking and uncertain
// forms continue through evalSceneExpr with its regular per-node meter.
type Sample = (u:number) => number;
export function prepareTraceAxis(source:string, vars:Record<string,number>):{at:Sample; cost:number}|undefined {
  let cost=0;
  function plan(text:string,depth:number):Sample|undefined {
    const t=text.trim();
    if (++cost>256 || depth>12 || !t || t.length>2000) return;
    const s=compileSyntax(t);
    if (s.literal!==undefined) {
      const n=bounded(s.literal,true); return n===null?undefined:()=>n;
    }
    if (s.ref && Object.hasOwn(vars,s.ref)) {
      if (s.ref==='u') return u=>u;
      const n=bounded(vars[s.ref]!,true); return n===null?undefined:()=>n;
    }
    let call=s.call;
    if(!call) {
      // The general evaluator can retry different parses of "a-b-c" and
      // names containing hyphens. A series cannot speculate about that.
      if (s.ref || (s.splits?.length??0)>1 || (t[0]==='(' && t.endsWith(')'))) return;
      const split=s.splits?.[0];
      const at=split?.at??productSplit(t);
      if(at<1)return;
      const op = split ? (split.add?'add':'sub') : t[at]==='*'?'mul':t[at]==='/'?'div':'mod';
      call={op,args:[t.slice(0,at),t.slice(at+1)]};
    }
    if (!Object.hasOwn(OPS,call.op) || !validSceneArity(call.op,call.args.length)) return;
    const fn=OPS[call.op]!, reads:Sample[]=[], values:number[]=[];
    for(const arg of call.args) {
      const read=plan(arg,depth+1); if(!read)return;
      reads.push(read);
    }
    return u=>{
      for(let i=0;i<reads.length;i++){
        const v=reads[i]!(u);
        if(!Number.isFinite(v))return NaN;
        values[i]=v;
      }
      return bounded(fn(values),true)??NaN;
    };
  }
  const at=plan(source,0);
  return at ? {at,cost} : undefined;
}

/* ---------------- G params / tracks ---------------- */
// params 每条「名=值:最小:最大:步长:标签」；tracks 每条「名:时=值,时=值[:linear|smooth|hold]」，
// 另可写 duration=秒、mode=record|explain|hypothesis。演形只采样，不改世界状态。
export interface SceneParam { name: string; value: number; min: number; max: number; step: number; label: string }
export type SceneEase = typeof SCENE_TRACK_EASES[number];
export interface SceneTrack { param: string; keys: { time: number; value: number | string }[]; ease: SceneEase }
export interface SceneCue { time: number; label: string }
export interface SceneMotion { duration: number; step?: number; mode: string; tracks: SceneTrack[]; clock: boolean; cues: SceneCue[]; invalid: number }
export const SCENE_CLOCK = ['scene_time', 'scene_progress'] as const;
export function sceneTime(motion: SceneMotion, time: number): number {
  return clamp(Number.isFinite(time) ? time : 0, 0, motion.duration);
}
export function sceneMotionActive(motion: SceneMotion): boolean {
  return motion.clock || motion.tracks.length > 0 || motion.cues.length > 0;
}
export function sceneCueAt(motion: SceneMotion, time: number): SceneCue | undefined {
  const t = sceneTime(motion, time);
  for (let i = motion.cues.length - 1; i >= 0; i--) if (motion.cues[i]!.time <= t) return motion.cues[i];
  return undefined;
}

export function parseSceneParams(raw: unknown): SceneParam[] {
  if (!Array.isArray(raw)) return [];
  const out: SceneParam[] = [];
  for (const item of raw.slice(0, SCENE_LIMITS.params)) {
    const m = /^([\p{L}_][\p{L}\p{N}_-]*)=(-?[\d.]+)(?::(-?[\d.]+):(-?[\d.]+)(?::([\d.]+))?(?::(.+))?)?$/u.exec(str(item).trim());
    if (!m || ['i','__proto__','constructor','prototype'].includes(m[1]!) || out.some(p => p.name === m[1])) continue;
    const value = Number(m[2]);
    const min = m[3] !== undefined ? Number(m[3]) : Math.min(0, value);
    const max = m[4] !== undefined ? Number(m[4]) : Math.max(100, value);
    const step = m[5] !== undefined ? Number(m[5]) : 1;
    if (![value, min, max, step].every(Number.isFinite) || min > max || step <= 0) continue;
    out.push({ name: m[1]!, value: clamp(value, min, max), min, max, step, label: (m[6] ?? m[1]!).trim() });
  }
  return out;
}

export function parseSceneMotion(raw: unknown, params: SceneParam[]): SceneMotion {
  const motion: SceneMotion = { duration: 4, mode: 'explain', tracks: [], clock: false, cues: [], invalid: 0 };
  if (!Array.isArray(raw)) return motion;
  motion.invalid += Math.max(0, raw.length - SCENE_LIMITS.tracks);
  const known = new Set(params.map(p => p.name));
  let stepDeclared = false;
  for (const item of raw.slice(0, SCENE_LIMITS.tracks)) {
    const text = str(item).trim();
    const dur = /^duration=([\d.]+)$/.exec(text);
    if (dur) { motion.duration = clamp(Number(dur[1]) || 4, SCENE_LIMITS.durationMin, SCENE_LIMITS.durationMax); continue; }
    if (text.startsWith('step=')) {
      const amount = /^(?:\d+(?:\.\d{1,3})?|\.\d{1,3})$/.test(text.slice(5)) ? Number(text.slice(5)) : NaN;
      if (stepDeclared || !Number.isFinite(amount) || amount < SCENE_LIMITS.timeStepMin || amount > SCENE_LIMITS.durationMax) {
        motion.invalid++; delete motion.step;
      } else motion.step = amount;
      stepDeclared = true;
      continue;
    }
    const mode = new RegExp(`^mode=(${SCENE_TRACK_MODES.join('|')})$`).exec(text);
    if (mode) { motion.mode = mode[1]!; continue; }
    if (text === 'clock=on') {
      // Opt-in only: old parameter names must retain their meaning.
      if (SCENE_CLOCK.some(name => known.has(name))) motion.invalid++;
      else motion.clock = true;
      continue;
    }
    const cue = /^cue=(\d+(?:\.\d+)?)\|(.+)$/.exec(text);
    if (cue) {
      const time = Number(cue[1]); const label = cue[2]!.trim();
      if (!Number.isFinite(time) || !label || label.length > 120 || motion.cues.some(c => c.time === time)) motion.invalid++;
      else motion.cues.push({ time, label });
      continue;
    }
    const m = new RegExp(`^([\\p{L}_][\\p{L}\\p{N}_-]*):(.+?)(?::(${SCENE_TRACK_EASES.join('|')}))?$`, 'u').exec(text);
    if (!m || !known.has(m[1]!) || motion.tracks.some(t => t.param === m[1])) { motion.invalid++; continue; }
    const keys: SceneTrack['keys'] = [];
    let ok = true;
    for (const part of m[2]!.split(',')) {
      const kv = /^([\d.]+)=(.+)$/.exec(part.trim());
      if (!kv) { ok = false; break; }
      const time = Number(kv[1]); const token = kv[2]!.trim();
      const numeric = /^-?[\d.]+$/.test(token);
      const value = numeric ? Number(token) : token;
      // Expressions use the same bounded evaluator as geometry. No JS or new interpreter.
      // Old numeric keys retain their exact numeric representation.
      if (!Number.isFinite(time) || (typeof value === 'number' ? !Number.isFinite(value) : !token || token.length > 2000 || !/^(?:\$|[a-z]+\(|[-.\d])/.test(token))) { ok = false; break; }
      keys.push({ time, value });
    }
    if (!ok || keys.length < 2 || keys.length > 80) { motion.invalid++; continue; }
    keys.sort((a, b) => a.time - b.time);
    if (keys.some((k, i) => i > 0 && k.time <= keys[i - 1]!.time)) { motion.invalid++; continue; }
    motion.tracks.push({ param: m[1]!, keys, ease: (m[3] as SceneEase) ?? 'linear' });
  }
  // Declaration order must not alter the step rule; non-divisible intervals are valid.
  if (motion.step !== undefined && motion.step > motion.duration) { motion.invalid++; delete motion.step; }
  motion.cues = motion.cues.filter(cue => {
    if (cue.time <= motion.duration) return true;
    motion.invalid++; return false;
  }).sort((a, b) => a.time - b.time);
  return motion;
}

function easeScene(f: number, ease: SceneEase): number {
  if (ease === 'smooth') return f * f * (3 - 2 * f);
  if (ease === 'hold') return f >= 1 ? 1 : 0;
  if (ease === 'in') return f * f;
  if (ease === 'out') return 1 - (1 - f) * (1 - f);
  if (ease === 'sine') return (1 - Math.cos(f * Math.PI)) / 2;
  return f;
}

/** All keys resolve against the same immutable base inputs, not other tracks or the clock.
 * An invalid key invalidates its track; it cannot silently invent an intermediate value.
 * Direct seek and sequential playback sample the same pure function. */
export function sampleSceneMotion(motion: SceneMotion, time: number, base: Record<string, number> = Object.create(null)): Record<string, number> {
  const out: Record<string, number> = Object.create(null);
  const t = sceneTime(motion, time);
  // Bound expression work across a whole frame as well as per key.
  let remaining = 8192;
  const evaluate = (value: number | string): number | null => {
    if (typeof value === 'number') return value;
    if (remaining <= 0) return null;
    const allowance = Math.min(256, remaining);
    const budget = { remaining: allowance };
    const result = evalSceneExpr(value, base, 0, budget);
    remaining -= allowance - Math.max(0, budget.remaining);
    return result;
  };
  for (const track of motion.tracks) {
    const keys = track.keys.map(key => ({ time: key.time, value: evaluate(key.value) }));
    if (keys.some(key => key.value === null)) continue;
    const first = keys[0]!; const last = keys[keys.length - 1]!;
    if (t <= first.time) { out[track.param] = first.value!; continue; }
    if (t >= last.time) { out[track.param] = last.value!; continue; }
    const i = keys.findIndex((k, j) => j > 0 && t <= k.time);
    const a = keys[i - 1]!; const b = keys[i]!;
    const f = easeScene((t - a.time) / (b.time - a.time), track.ease);
    // Avoid overflow with finite but very large legacy endpoints.
    const delta = b.value! - a.value!;
    const value = Number.isFinite(delta) ? a.value! + delta * f : a.value! * (1 - f) + b.value! * f;
    if (Number.isFinite(value)) out[track.param] = value;
  }
  return out;
}

export function resolveSceneFrame(declared: SceneParam[], motion: SceneMotion, input?: Record<string, number>, time = 0, external?: Record<string, unknown>): { vars: Record<string, number>; invalidTracks: number } {
  const vars: Record<string, number> = Object.create(null);
  const tracked = new Set(motion.tracks.map(track => track.param));
  for (const param of declared) {
    if (tracked.has(param.name)) continue;
    const current = input?.[param.name];
    vars[param.name] = clamp(typeof current === 'number' && Number.isFinite(current) ? current : param.value, param.min, param.max);
  }
  const addExternal = () => {
    for (const name of SCENE_INPUTS) {
      const n = external?.[name];
      if (typeof n === 'number' && Number.isFinite(n)) vars[name] = n;
    }
  };
  addExternal();
  const sampled = sampleSceneMotion(motion, time, vars);
  let invalidTracks = 0;
  for (const param of declared) {
    if (!tracked.has(param.name)) continue;
    if (!Object.hasOwn(sampled, param.name)) { invalidTracks++; continue; }
    vars[param.name] = clamp(sampled[param.name]!, param.min, param.max);
  }
  // Retain the historical precedence of external bindings over local parameters.
  addExternal();
  if (motion.clock) {
    vars.scene_time = sceneTime(motion, time);
    vars.scene_progress = vars.scene_time / motion.duration;
  }
  return { vars, invalidTracks };
}

export function resolveSceneVars(declared: SceneParam[], motion: SceneMotion, input?: Record<string, number>, time = 0, external?: Record<string, unknown>): Record<string, number> {
  return resolveSceneFrame(declared, motion, input, time, external).vars;
}

export function sceneReadouts(raw: unknown, vars: Record<string, number>): { label: string; value: string; unit: string }[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, SCENE_LIMITS.readouts).flatMap(entry => {
    if (typeof entry !== 'string') return [];
    const fields = entry.split('|').map(x => x.trim());
    if (fields.length < 2 || fields.length > 3 || !fields[0] || !fields[1]) return [];
    const value = evalSceneExpr(fields[1], vars);
    return [{ label: fields[0].slice(0, 80), value: value === null ? '无法计算' : fmt(value), unit: value === null ? '' : (fields[2] ?? '').slice(0, 24) }];
  });
}
