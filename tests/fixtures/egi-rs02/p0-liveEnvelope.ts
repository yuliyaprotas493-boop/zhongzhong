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
  private last=-1

  feed(chunk:string) {
    if(this.invalid) return
    try {
      for(const ch of chunk){
        if (++this.scanned > 262144 || this.token.length > 12001) throw Error()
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
        const top=this.stack.at(-1)
        if(ch==='"'){this.quoted=true;this.token=ch;continue}
        if(ch==='{'||ch==='['){
          if(this.stack.length>=64) throw Error()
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
          if(path.filter((segment,i)=>segment==='children' && typeof path[i+1]==='number').length>9) throw Error()
          this.stack.push({value,path,expect:'first'})
          continue
        }
        if(!top) throw Error()
        if(ch==='}'||ch===']'){
          if((ch===']')!==Array.isArray(top.value)||!['separator','first'].includes(top.expect)) throw Error()
          if(!Array.isArray(top.value)&&typeof top.value.type==='string')if (++this.nodes > 120) throw Error()
          this.stack.pop()
          this.ended=!this.stack.length
        }else if(ch===',' && top.expect==='separator'){
          top.expect=Array.isArray(top.value)?'value':'key'
        }else if(ch===':' && top.expect==='colon'){
          top.expect='value'
        }else if(/[-0-9tfn]/.test(ch)){
          this.token=ch
        }else throw Error()
      }
    }catch{ this.invalid=true }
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
    if(typeof value==="string" && value.length>2000) throw Error()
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
    const revision=this.nodes*2+Number(this.ended)
    if(this.invalid || revision===this.last) return null
    this.last=revision
    const label=(parts: readonly (string | number)[])=>parts.map((v,i)=>typeof v==='number'?`[${v}]`:i?`.${v}`:v).join('')||'$'
    const pendingPaths=this.stack.map(f=>label(f.path))
    // Structural identity, never interpret model-controlled key names as a path.
    const open=this.stack.find(f=>f.path.length>=3 && f.path.length%2===1 && f.path[0]==='root' && f.path.slice(1).every((v,i)=>i%2===0?v==='children':typeof v==='number'))
    // Keep v164's typed skeleton and eager cadence. Labels are display metadata only.
    const path=open ? label(open.path) : this.stack.length===1 ? '' : pendingPaths.at(-1)??'root'
    const hint=open && (open.value as Dict).type
    const skeletons=this.ended?[]:[{path,nodeType:typeof hint==='string'?hint:null}]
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
