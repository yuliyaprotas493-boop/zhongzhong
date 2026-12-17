import {toRaw} from 'vue'
import type {GameState} from '../types'
import {activeSlot,deleteSlot,flushSaves,migrateStateDetailed,newSlot,saveState,switchSlot} from './storage'
import {backfillMessageIdentity} from './messageIdentity'
import {sha256} from './random/sha256'

// Keep a bounded local journal outside model messages. Never infer an older
// world by slicing the current transcript.
function open(){
 return new Promise<IDBDatabase>((resolve,reject)=>{
  const req=indexedDB.open('zz-message-history',1)
  let settled=false
  const timer=setTimeout(()=>{if(!settled){settled=true;reject(Error('history timeout'))}},5000)
  req.onupgradeneeded=()=>req.result.createObjectStore('points')
  req.onsuccess=()=>{if(settled){req.result.close();return}settled=true;clearTimeout(timer);req.result.onversionchange=()=>req.result.close();resolve(req.result)}
  req.onerror=req.onblocked=()=>{if(settled)return;settled=true;clearTimeout(timer);reject(Error('history'))}
 })
}
/** 前缀身份摘要：条数相同但版本不同（编辑/重生成/删后补/只改账）
 * 必须分键，旧键 [id,n] 会互相覆盖。摘要盖 id/turnId/round/role/
 * silent/turnKind/content 全量。 */
export function prefixDigest(s:GameState,n:number=s.messages.length):string{
 const tuples=s.messages.slice(0,n).map(m=>[m.id??'',m.turnId??'',m.round??0,m.role,m.silent?1:0,m.turnKind??'',m.content])
 const bytes=sha256(new TextEncoder().encode(JSON.stringify(tuples)))
 return [...bytes].map(b=>b.toString(16).padStart(2,'0')).join('').slice(0,32)
}
interface CheckpointRecord{v:2;n:number;digest:string;state:GameState}
export async function checkpoint(id:string,s:GameState){
 if(s.phase!=='life'||!s.messages.length)return
 try{
  const snapshot=JSON.parse(JSON.stringify(toRaw(s))) as GameState
  const n=snapshot.messages.length
  const digest=prefixDigest(snapshot,n)
  const db=await open()
  await new Promise<void>((resolve,reject)=>{
   const tx=db.transaction('points','readwrite'), store=tx.objectStore('points')
   const record:CheckpointRecord={v:2,n,digest,state:snapshot}
   store.put(record,[id,n,digest])
   // 裁剪按槽保留最近 64 条（条数大者优先），不再按条数区间删——
   // 删消息/分叉变短后旧高键成孤儿、再长回同 n 命中另一分支。
   const keysReq=store.getAllKeys()
   keysReq.onsuccess=()=>{
    const mine=(keysReq.result as IDBValidKey[][]).filter(k=>Array.isArray(k)&&k[0]===id)
    mine.sort((a,b)=>(Number(b[1])||0)-(Number(a[1])||0))
    for(const k of mine.slice(64))store.delete(k)
   }
   tx.oncomplete=()=>resolve();tx.onerror=tx.onabort=()=>reject(tx.error)
  })
  db.close()
 }catch{ /* Unavailable history never prevents the current turn. */ }
}
function prefixMatches(s:GameState,current:GameState,n:number):boolean{
 if(s.worldSeed!==current.worldSeed||s.genre!==current.genre||s.messages.length!==n)return false
 return s.messages.every((m,i)=>{
  const c=current.messages[i]
  if(!m||!c||m.content!==c.content||m.role!==c.role)return false
  // 身份字段两边都有才比（旧快照无盖章走兼容）；都有且不同=另一版本，拒绝。
  for(const k of ['id','turnId','round','turnKind'] as const){
   if(m[k]!==undefined&&c[k]!==undefined&&m[k]!==c[k])return false
  }
  if(!!m.silent!==!!c.silent)return false
  return true
 })
}
const recordState=(raw:unknown):GameState|undefined=>
 (raw&&typeof raw==='object'&&(raw as CheckpointRecord).v===2
  ?(raw as CheckpointRecord).state:raw) as GameState|undefined
// 旧档首轮仅在新候选补齐消息身份；同一段正文先前的 v2 快照仍按未补齐
// 的摘要存放。只在真实快照上走既有确定性迁移，不从当前世界倒推旧状态。
function verifiedPoint(raw:unknown,key:unknown[],current:GameState,n:number,digest:string,fillSeed=false){
 let s=recordState(raw)
 // 保留旧版分支复制时对无种子旧点的兼容；已有种子不同仍拒绝。
 if(fillSeed&&s&&!s.worldSeed&&current.worldSeed)s={...s,worldSeed:current.worldSeed}
 if(!s||!Array.isArray(s.messages)||!prefixMatches(s,current,n))return
 if(key.length===2)return s // 原 [id,n] 旧档
 if(key.length!==3)return
 const record=raw as CheckpointRecord
 if(record.v!==2||record.n!==n||record.digest!==key[2]||prefixDigest(s)!==record.digest)return
 if(record.digest===digest)return s
 // IDB 返回的是独立副本。原有身份、世界和正文先由 prefixMatches 核对，
 // 再要求正式迁移得到的完整前缀摘要逐字节一致，不能容许同文异版。
 if(backfillMessageIdentity(s)&&prefixDigest(s)===digest)return s
}
export async function point(id:string,current:GameState,n:number){
 if(n===current.messages.length)return JSON.parse(JSON.stringify(current)) as GameState
 if(n<1)return
 const db=await open()
 const get=(key:IDBValidKey)=>new Promise<unknown>((resolve,reject)=>{
  const req=db.transaction('points').objectStore('points').get(key)
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)
 })
 // 新键按期望前缀摘要直达；旧键 [id,n] 双读兼容，加强身份校验兜底。
 // fork 子槽早期版本只存了 fork 点当长的一份，更早的历史点在父槽
 // 名下——沿 messageOrigin.parent 链回退找（前缀校验把关，异分支
 // 记录进不来），旧 fork 不用等复制也能编辑更早消息。
 const digest=prefixDigest(current,n)
 let s:GameState|undefined
 const visited=new Set<string>()
 let slotId:string|undefined=id
 while(slotId&&!visited.has(slotId)&&visited.size<16){
  visited.add(slotId)
  const key=[slotId,n,digest]
  const raw=await get(key)
  s=verifiedPoint(raw,key,current,n,digest)
  if(!s&&raw===undefined){
   const keys=await new Promise<IDBValidKey[]>((resolve,reject)=>{
    const req=db.transaction('points').objectStore('points').getAllKeys(IDBKeyRange.bound([slotId!,n],[slotId!,n,[]]))
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)
   })
   for(const k of keys){
    if(!Array.isArray(k)||k[0]!==slotId||k[1]!==n)continue
    s=verifiedPoint(await get(k),k,current,n,digest)
    if(s)break
   }
  }
  if(s)break
  slotId=slotId===id?current.messageOrigin?.parent
   :recordState(raw)?.messageOrigin?.parent
 }
 db.close()
 if(!s)return undefined
 // 恢复过迁移：坏快照（坏 createdRound/origin 等）不许经 fork 复活。
 try{
  const migrated=migrateStateDetailed(s).state
  return prefixMatches(migrated,current,n)?migrated:undefined
 }catch{return undefined}
}
/** fork 时把父槽名下与子槽前缀一致的历史点复制到子槽名下：
 * 此前只 checkpoint 子槽当前长度，子槽里再编辑更早消息时
 * point() 查不到快照、直接报「缺少对应的剧情快照」；父槽被删
 * forgetPoints 还会把子槽要用的点一并清掉。只复制前缀校验
 * 通过的（异分支/已改写前缀的不带），上限同 checkpoint 64 条。
 * 失败不拦 fork（point 的父链回退兜底）。 */
export async function copyForkPoints(parentId:string,childId:string,s:GameState):Promise<boolean>{
 if(s.phase!=='life'||!s.messages.length)return true
 try{
  const snapshot=JSON.parse(JSON.stringify(toRaw(s))) as GameState
  const db=await open()
  await new Promise<void>((resolve,reject)=>{
   const tx=db.transaction('points','readwrite'),store=tx.objectStore('points')
   const range=IDBKeyRange.bound([parentId,1],[parentId,snapshot.messages.length])
   const keysReq=store.getAllKeys(range),valsReq=store.getAll(range)
   let keys:IDBValidKey[]|undefined,vals:unknown[]|undefined
   const maybeCopy=()=>{
    if(!keys||!vals)return
    const mine=keys.map((k,i)=>({k:k as unknown[],v:vals![i]}))
     .filter(({k})=>Array.isArray(k)&&k[0]===parentId
      &&Number.isInteger(k[1])&&(k[1] as number)>=1
      &&(k[1] as number)<snapshot.messages.length)
     .sort((a,b)=>Number(b.k[1])-Number(a.k[1]))
    // 同长可能同时存在旧未编号和补齐身份后的点。优先精确键，
    // 不能让按摘要排序靠后的旧状态覆盖已匹配的账目。
    const chosen=new Map<number,{record:CheckpointRecord;rank:number}>()
    for(const {k,v} of mine){
     const n=k[1] as number
     const prior=chosen.get(n)
     if(!prior&&chosen.size>=63)break // 第 64 位给当前分叉点
     const digest=prior?.record.digest??prefixDigest(snapshot,n)
     const rank=k[2]===digest?2:k.length===3?1:0
     if(prior&&prior.rank>=rank)continue
     const state=verifiedPoint(v,k,snapshot,n,digest,true)
     if(state)chosen.set(n,{record:{v:2,n,digest,state},rank})
    }
    for(const {record} of chosen.values())store.put(record,[childId,record.n,record.digest])
    // 当前长度一份必有（父槽未必存过 fork 点当长，如编辑版）。
    const n=snapshot.messages.length,digest=prefixDigest(snapshot,n)
    store.put({v:2,n,digest,state:snapshot} as CheckpointRecord,[childId,n,digest])
   }
   keysReq.onsuccess=()=>{keys=keysReq.result as IDBValidKey[];maybeCopy()}
   valsReq.onsuccess=()=>{vals=valsReq.result as unknown[];maybeCopy()}
   tx.oncomplete=()=>resolve();tx.onerror=tx.onabort=()=>reject(tx.error)
  })
  db.close()
  return true
 }catch{ /* 历史点复制失败不拦 fork，point 父链回退兜底。 */ return false }
}
export async function forkMessage(s:GameState,label:string,index:number,anchorTurnId?:string){
 const old=activeSlot()
 if(!old)throw Error()
 try{migrateStateDetailed(s)}catch{throw Error()}
 // fork 只留前缀内标注，未来轮次标注不预标信任级。
 if(s.inferenceAnnotations){const ids=new Set(s.messages.map(m=>m.id));const maxRound=Math.max(0,...s.messages.map(m=>m.round??0));s.inferenceAnnotations=s.inferenceAnnotations.filter(a=>a.messageId?ids.has(a.messageId):(a.round??0)<=maxRound);if(!s.inferenceAnnotations.length)delete s.inferenceAnnotations}
 s.messageOrigin={parent:old.id,index,...(anchorTurnId?{anchorTurnId}:{})}
 const child=newSlot(label+' · '+old.name.slice(-18),{persist:false})
 try{
  if(!saveState(s)||!await flushSaves())throw Error()
 }catch(e){
  deleteSlot(child);switchSlot(old);throw e
 }
 return {historyCopied:await copyForkPoints(old.id,child.id,s)}
}
export async function forgetPoints(id:string){
 try{
  const db=await open()
  await new Promise<void>((resolve,reject)=>{
   const tx=db.transaction('points','readwrite')
   tx.objectStore('points').delete(IDBKeyRange.bound([id,0],[id,Number.MAX_SAFE_INTEGER]))
   tx.oncomplete=()=>resolve();tx.onerror=tx.onabort=()=>reject(tx.error)
  })
  db.close()
 }catch{}
}
