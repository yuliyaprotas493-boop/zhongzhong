// A bounded lifetime declaration for existing local controls, not a second state.
import { isPlainRecord as obj } from '../objects';
import { WRITABLE_PROPS } from '../fieldPolicy';
import { ROOT_ADDR } from './keys';
import { STATE_KEY_PATTERN, type StateValue } from '../schema/composition';
import type { CompositionIndex } from './scope';

type Node = Record<string, unknown>;
const keyPattern = new RegExp(STATE_KEY_PATTERN);
const key = (v: unknown): v is string => typeof v === 'string' && keyPattern.test(v);
const list = (n:Node): Node[] => Array.isArray(n.children) ? n.children.filter(obj) : [];
const property = (n:Node): Record<string,unknown> => obj(n.props) ? n.props : {};
const marked = (n:Node) => Object.hasOwn(property(n),'draftRowFields');
const fail = ():never => { throw Error('invalid local draft row'); };
type Coord = { addr:string; key:string };
type Lifetime = { addr:string; fields: readonly Coord[] };
export type DraftRowToggle = Readonly<{key:string;value:boolean}>;
export type DraftRows = {
  readonly fields: ReadonlyMap<string, Lifetime>;
  readonly member: WeakMap<object,string>;
  readonly toggles: WeakMap<object,DraftRowToggle>;
};
/** The existing parser may spill a large root room into one shared child.
 * A row may use that parent and its root, never an arbitrary private room.
 * Every resettable key starts empty and has exactly one Input in its own row. */
export function planDraftRows(root:Node, index:CompositionIndex):DraftRows {
 const direct=list(root).filter(marked);
 const containers=direct.length ? [root] : list(root).filter(n=>n.type==='Column'&&list(n).some(marked));
 if (containers.length!==1) return fail();
 const holder=containers[0]!, rows=list(holder).filter(marked), href=index.addrOf.get(holder);
 if (!href||!rows.length||rows.length>12) return fail();
 const top=index.byAddr.get(ROOT_ADDR)!.keys, common=index.byAddr.get(href)!.keys;
 const address=(k:string)=>common.has(k)?href:top.has(k)?ROOT_ADDR:undefined;
 const fields=new Map<string,Lifetime>(), owner=new Map<string,{flag:string;addr:string}>();
 const member=new WeakMap<object,string>(),toggles=new WeakMap<object,DraftRowToggle>();
 const identify=(n:Node,flag:string):void=>{member.set(n,flag);list(n).forEach(x=>identify(x,flag));};
 for (const row of rows) {
  const names=property(row).draftRowFields, visible=row.when;
  if (row.type!=='Column'||typeof row.id!=='string'||row.repeat!==undefined||row.state!==undefined||!obj(visible)||
      Object.keys(visible).length!==1||!key(visible.ref)||!Array.isArray(names)||!names.length||names.length>4) return fail();
  const flag=visible.ref, addr=address(flag);
  if(flag==='行动')return fail();
  if (!addr||typeof index.byAddr.get(addr)?.keys.get(flag)!=='boolean'||fields.has(flag)||owner.has(flag)) return fail();
  const members:Coord[]=[];
  for (const k of names) {
   if (!key(k)||k===flag||k==='行动'||owner.has(k)||fields.has(k)) return fail();
   const a=address(k);
   if(!a||index.byAddr.get(a)?.keys.get(k)!=='')return fail();
   owner.set(k,{flag,addr:a});members.push({addr:a,key:k});
  }
  fields.set(flag,{addr,fields:members});identify(row,flag);
 }
 const seen=new Set<string>(), add=new Set<string>(), del=new Set<string>();
 const declared=new Set(rows);
 const inspect=(n:Node,under=false):void=>{
  under ||= n===holder;
  const props=property(n), flag=member.get(n), known=index.visible.get(n);
  if (marked(n)&&!declared.has(n)) fail();
  const writer=typeof n.type==='string' ? WRITABLE_PROPS[n.type] : undefined;
  const bind=writer&&obj(n.bind)?n.bind[writer]:undefined;
  const owned=(k:unknown):k is string => {
    if(!key(k))return false;
    const declaredAddr=fields.get(k)?.addr??owner.get(k)?.addr;
    return declaredAddr!==undefined&&declaredAddr===known?.get(k);
  };
  if (obj(bind)&&owned(bind.state)) {
   const k=bind.state;
   if (fields.has(k)||n.type!=='Input'||owner.get(k)?.flag!==flag||seen.has(k)||!['text','number'].includes(String(props.type??'text'))) fail();
   seen.add(k);
  }
  const a=props.action;
  if (n.type==='Button'&&obj(a)) {
   const many=Array.isArray(a.set)?a.set:obj(a.set)?[a.set]:[];
   if (many.some(x=>obj(x)&&owned(x.key))) fail();
   if (a.type==='updateLocalState'&&owned(a.key)) {
    const k=a.key,value=a.value;
    if (!under||!fields.has(k)||Object.keys(a).length!==3||typeof value!=='boolean'||
        (value ? flag!==undefined : flag!==k)) return fail();
    const family=value?add:del;
    if (family.has(k)) fail();
    family.add(k);toggles.set(n,{key:k,value});
   }
  }
  list(n).forEach(x=>inspect(x,under));
 };
 inspect(root);
 if (seen.size!==owner.size||add.size!==rows.length||del.size!==rows.length) fail();
 return {fields,member,toggles};
}

/** A short-lived, internal row seed, never declared on the wire or part of
 * a receipt. Callers still need the adjacent same-turn continuation lease. */
export type LocalRowSeed = Readonly<{stateHash:string; state:Record<string,Record<string,StateValue>>}>;
const localSeeds=new WeakSet<LocalRowSeed>();
export function localRowSeed(stateHash:string, state:LocalRowSeed['state']):LocalRowSeed {
 for(const room of Object.values(state))Object.freeze(room);
 const seed=Object.freeze({stateHash,state:Object.freeze(state)});
 localSeeds.add(seed);return seed;
}
export const isLocalRowSeed=(seed:LocalRowSeed):boolean=>localSeeds.has(seed);
