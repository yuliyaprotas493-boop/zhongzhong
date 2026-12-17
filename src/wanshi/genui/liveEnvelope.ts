import { activeEgiCompute } from '../core/rust/backend';
import { activeCompositionLimits, activeStateLimits } from '../core/openOutputConfig';
// Read-only observer. Final validation, authorization and persistence are exclusively
// handled by the full message parser after the closing fence.
type Dict = Record<string, unknown>
type Frame = {
  value: Dict | unknown[]
  path: readonly (string | number)[]
  key?: string
  expect: 'first'|'key'|'colon'|'value'|'separator'
}
export class LiveEnvelope {
  private stack: Frame[]=[]
  private token=''
  private quoted=false
  private escape=false
  private root?:Dict
  private ended=false
  invalid=false
  nodes=0
  scanned=0
  protected last=-1
  private lastSkeletonSig=''
  private previews=0
  private typeUpdates=0
  // A preview is read-only. Snapshot its bounds per fence, never per character.
  // Closing validation and all actions still consult the current authority.
  private readonly stateLimit=activeStateLimits()
  private readonly limit=activeCompositionLimits()
  private readonly maxToken=Math.max(12001, this.limit.maxString*6+1)

  // One budget per fence, shared by both adapters even on a mid-stream fallback.
  // Allow an empty skeleton, up to 48 non-empty previews and the final snapshot.
  // Keep early nodes eager. A single read may already close many nodes; spend
  // the remaining slots according to actual emissions, not the input chunk size.
  protected nextRevision(ended:boolean,skeletonSig=''){
    const revision=this.nodes*2+Number(ended)
    // 骨架类型写完就出帧：type 刚闭合时 nodes 没变，旧口径要等下一个
    // 子节点闭合骨架才换轮廓。只为最早的三次轮廓变化额外克隆；
    // 后面的轮廓随下一次内容帧发布，不允许每一个 type 绕开整树预算。
    const skeletonChanged=skeletonSig!==''&&skeletonSig!==this.lastSkeletonSig
    if(this.invalid || (revision===this.last && (!skeletonChanged || this.typeUpdates>=3))) return null
    // 42 child nodes plus their typed root keep v164's per-close cadence.
    if(!ended && this.nodes>43){
      const prior=Math.floor(this.last/2)
      const capNodes=this.limit.maxNodes
      if((this.nodes-prior)*(49-this.previews)<(capNodes+1)-prior) return null
    }
    return revision
  }
  protected emitted(revision:number,skeletonSig=''){
    const skeletonOnly=revision===this.last
    if(skeletonOnly)this.typeUpdates++
    this.last=revision
    if(skeletonSig)this.lastSkeletonSig=skeletonSig
    if(this.nodes || skeletonOnly)this.previews++
  }
  // Pin one lexer for this fence. Both backends share typed paths,
  // structural checks and snapshot isolation; neither can grant an action.
  private compute=activeEgiCompute()
  private lexMode=0

  feed(chunk:string) {
    if(this.invalid) return
    // The optional v2 ABI has strict lexical budgets. Continue from the same
    // state before an open-profile input can exceed them; do not replay text.
    if(this.compute && this.stateLimit.maxLiveScanned>262144 &&
        (this.scanned+chunk.length>262144 || this.token.length+chunk.length>12001)){
      this.quoted=this.lexMode===2 || this.lexMode===3
      this.escape=this.lexMode===3
      this.compute=undefined
    }
    if(!this.compute) { this.feedReference(chunk); return }
    try {
      // Preserve for-of code point counting within the caller's chunk, even
      // when a large chunk needs several bounded ABI calls.
      for(let offset=0;offset<chunk.length;){
        let end=Math.min(offset+32768,chunk.length)
        if(end<chunk.length && /[\ud800-\udbff]/.test(chunk[end-1]!) && /[\udc00-\udfff]/.test(chunk[end]!))end--
        this.feedBatch(chunk.slice(offset,end))
        if(this.invalid)return
        offset=end
      }
    } catch { this.invalid=true }
  }
  private feedBatch(text:string){
    const result=this.compute!.scanStream(text,{mode:this.lexMode,tokenLength:this.token.length,scanned:this.scanned})
    let start=this.lexMode===0?-1:0
    const events=result.events
    for(let i=0;i<events.length;i+=4){
      const kind=events[i]!,at=events[i+1]!,end=events[i+2]!
      this.scanned=events[i+3]!
      if(kind===1||kind===2){
        if(start!==-1||this.ended||(kind===1&&!this.stack.length))throw Error()
        start=at
      }else if(kind===3){
        if(start<0)throw Error()
        this.token+=text.slice(start,at)
        this.finishAtom()
        start=-1
      }else if(kind===4){
        if(start!==-1)throw Error()
        this.structure(text.slice(at,end))
      }else throw Error()
    }
    this.scanned=result.state.scanned
    if(result.invalid){this.invalid=true;return}
    if(start>=0)this.token+=text.slice(start)
    this.lexMode=result.state.mode
    if(this.token.length!==result.state.tokenLength||(start<0)!==(this.lexMode===0))throw Error()
  }

  private feedReference(chunk:string) {
    if(this.invalid) return
    try {
      for(const ch of chunk){
        if (++this.scanned > this.stateLimit.maxLiveScanned || this.token.length > this.maxToken) throw Error()
        if(this.quoted){
          this.token+=ch
          if(this.escape){this.escape=false;continue}
          if(ch==='\\'){this.escape=true;continue}
          if(ch==='"'){this.quoted=false;this.finishAtom()}
          continue
        }
        if(this.token && /[\s,}\]]/.test(ch)) this.finishAtom()
        if(/[ \n\t\r]/.test(ch)) continue
        if(this.ended) throw Error()
        if(this.token){this.token+=ch;continue}
        if(ch==='"'){this.quoted=true;this.token=ch;continue}
        if(/[-0-9tfn]/.test(ch) && !['{','[','}',']',',',':'].includes(ch)){
          if(!this.stack.length)throw Error()
          this.token=ch
        }else this.structure(ch)
      }
    }catch{ this.invalid=true }
  }
  private structure(ch:string){
    if(this.ended)throw Error()
    const top=this.stack.at(-1)
    if(ch==='{'||ch==='['){
      if(this.stack.length>=this.stateLimit.maxLiveStack) throw Error()
      const value:Dict|unknown[]=ch==='['?[]:Object.create(null)
      let path: (string | number)[]=[]
      if(top){
        const segment=Array.isArray(top.value)?top.value.length:top.key
        if(segment===undefined) throw Error()
        path=[...top.path,segment]
        this.put(top,value)
      }else{
        if(Array.isArray(value)) throw Error()
        this.root=value
      }
      if(path.filter((segment,i)=>segment==='children' && typeof path[i+1]==='number').length > this.limit.maxDepth - 1) throw Error()
      this.stack.push({value,path,expect:'first'})
      return
    }
    if(!top) throw Error()
    if(ch==='}'||ch===']'){
      if((ch===']')!==Array.isArray(top.value)||!['separator','first'].includes(top.expect)) throw Error()
      if(!Array.isArray(top.value)&&typeof top.value.type==='string')if (++this.nodes > this.limit.maxNodes) throw Error()
      this.stack.pop()
      this.ended=!this.stack.length
    }else if(ch===',' && top.expect==='separator'){
      top.expect=Array.isArray(top.value)?'value':'key'
    }else if(ch===':' && top.expect==='colon'){
      top.expect='value'
    }else throw Error()
  }
  private put(frame:Frame,value:unknown){
    const target=frame.value
    if(frame.expect!=='value' && !(frame.expect==='first'&&Array.isArray(target))) throw Error()
    if(Array.isArray(target)) target.push(value)
    else {
      if(frame.key===undefined) throw Error()
      target[frame.key]=value
      frame.key=undefined
    }
    frame.expect='separator'
  }
  private finishAtom(){
    const top=this.stack.at(-1)
    if(!top) throw Error()
    const value=JSON.parse(this.token)
    if(typeof value==="string" && value.length>this.limit.maxString) throw Error()
    this.token=''
    if(!Array.isArray(top.value) && (top.expect==='first'||top.expect==='key')){
      if(typeof value!=='string'||Object.hasOwn(top.value,value)||value==='__proto__')throw Error()
      top.key=value
      top.expect='colon'
    }else this.put(top,value)
  }
  // Render only on a newly closed node or envelope boundary. The mutable right
  // edge never escapes. Open child objects are omitted, even if they have a type.
  take(){
    // A failed preview is never allowed to interrupt the authoritative parser.
    try { return this.snapshot() } catch { this.invalid=true; return null }
  }
  private snapshot(){
    const label=(parts: readonly (string | number)[])=>parts.map((v,i)=>typeof v==='number'?`[${v}]`:i?`.${v}`:v).join('')||'$'
    const pendingPaths=this.stack.map(f=>label(f.path))
    // Structural identity, never interpret model-controlled key names as a path.
    const open=this.stack.find(f=>f.path.length>=3 && f.path.length%2===1 && f.path[0]==='root' && f.path.slice(1).every((v,i)=>i%2===0?v==='children':typeof v==='number'))
    // Keep v164's typed skeleton. Labels are display metadata only.
    const path=open ? label(open.path) : this.stack.length===1 ? '' : pendingPaths.at(-1)??'root'
    const hint=open && (open.value as Dict).type
    const skeletons=this.ended?[]:[{path,nodeType:typeof hint==='string'?hint:null}]
    // 只在类型已知时签名：未知骨架搭下一帧便车，避免每节点多一帧空轮廓。
    const skeletonSig=!this.ended&&typeof hint==='string'?`${path}:${hint}`:''
    const revision=this.nextRevision(this.ended,skeletonSig)
    if(revision===null)return null
    this.emitted(revision,skeletonSig)
    if(!this.nodes||!this.root) return {value:null,pendingPaths,skeletons}
    const value=structuredClone(this.root)
    if(open){
      let list:unknown=value
      for(const key of open.path.slice(0,-1)) {
        if(!list || typeof list!=='object' || !Object.hasOwn(list,key)) throw Error()
        list=(list as Dict)[key]
      }
      const index=open.path.at(-1)
      if(!Array.isArray(list) || index!==list.length-1) throw Error()
      list.pop()
    }
    return {value,pendingPaths,skeletons}
  }
}
