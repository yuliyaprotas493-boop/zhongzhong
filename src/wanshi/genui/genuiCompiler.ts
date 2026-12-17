import { optionalWasm, warmOptionalWasm } from '../core/optionalWasm'
import { LiveEnvelope } from './liveEnvelope'
import type { CompositionSpec } from './schema'

declare const __RUST_GENUI_ENABLED__: boolean

type Kernel = {
  memory: WebAssembly.Memory
  input(): number
  genui_abi(): number
  catalog(): number
  catalog_len(): number
  compile_nodes(n: number): number
}
type Frame = NonNullable<ReturnType<LiveEnvelope['take']>>
const descriptors = new WeakSet<Frame>()
const asset = () => new URL('./genui.wasm?no-inline', import.meta.url).href
const TAPE = 7 + 18 * 12
export function warmGenui() {
  if (!__RUST_GENUI_ENABLED__) return
  try { warmOptionalWasm(asset()) } catch { /* offline */ }
}
export function observeGenui(module?: WebAssembly.Module): LiveEnvelope {
  if (!__RUST_GENUI_ENABLED__) return new LiveEnvelope()
  try {
    const mod = module ?? optionalWasm(asset())
    if (mod) {
      const core = new WebAssembly.Instance(mod).exports as unknown as Kernel
      if (core.genui_abi() === 5) return new Compiler(core)
    }
  } catch { /* original observer */ }
  return new LiveEnvelope()
}

// Only the accepted declarative subset of an inert preview can omit the general
// normalizer. Vue, canonical validation, session and final checks are untouched.
export const compiledFrame = (frame: Frame) => descriptors.has(frame)
export const closedFrame = (observer: LiveEnvelope | undefined, body: string) =>
  observer instanceof Compiler ? observer.sealed(body) : undefined

class Compiler extends LiveEnvelope {
  private routes: string[]
  private wire = ''
  private sent = 0
  private chars?: Uint16Array
  private meta?: Uint32Array
  constructor(private port?: Kernel) {
    super()
    const k = port!, p = k.compile_nodes(0)
    if (!p || (p & 3)) throw Error()
    const catalog = new Uint8Array(k.memory.buffer, k.catalog(), k.catalog_len())
    this.routes = new TextDecoder().decode(catalog).split('|')
    this.chars = new Uint16Array(k.memory.buffer, k.input(), 65536)
    this.meta = new Uint32Array(k.memory.buffer, p, TAPE + 120 * 4)
  }
  // Replay from the last observed revision once. Preserve original split
  // surrogate counts; no listeners or downstream work is run during replay.
  private recover() {
    this.port = this.chars = this.meta = undefined
    const count = this.scanned
    this.nodes = this.scanned = 0
    // The observer already owns the emitted revision. Rebuild parser state
    // without cloning or charging that same snapshot a second time.
    if (this.last >= 0) super.feed(this.wire.slice(0, this.sent))
    super.feed(this.wire.slice(this.sent))
    this.scanned = count
    this.wire = ''
  }
  override feed(chunk: string) {
    if (this.port) {
      const a = this.chars!, m = this.meta!, start = this.wire.length
      if (start + chunk.length <= a.length) {
        try {
          for (let i=0;i<chunk.length;i++) a[start+i] = chunk.charCodeAt(i)
          if (this.port.compile_nodes(chunk.length) === m.byteOffset && m[1]<=120 && m[2]<=18 && m[4]<=120) {
            this.wire += chunk
            this.scanned = m[0]
            this.nodes = m[1]
            return
          }
        } catch { /* no partial result may escape */ }
      }
      this.recover()
    }
    super.feed(chunk)
  }

  // Decode a checked preorder tape. Only literal values are read from the
  // wire; there is no concatenation, repair or parsing of an unfinished tree.
  // Each snapshot owns all descendants so mutations cannot leak to later ones.
  private materialize() {
    const m = this.meta!, end = TAPE + m[4]*4, wire = this.wire
    let cursor = TAPE
    const read = (): CompositionSpec['root'] => {
      if (cursor >= end) throw Error()
      const kind = m[cursor], start = m[cursor+1], stop = m[cursor+2], count=m[cursor+3]
      cursor += 4
      const route = this.routes[kind]
      const type = route?.slice(1) as CompositionSpec['root']['type']
      if (!type || start>stop || stop>wire.length) throw Error()
      if (route[0]==='C') {
        const children: CompositionSpec['root'][] = []
        for(let i=0;i<count;i++) children.push(read())
        return { type, children }
      }
      if (route[0]==='V') {
        const field = wire.slice(count>>>16, count&65535)
        return { type, props: JSON.parse(wire.slice(start,stop)), bind: { value: {state:field} } }
      }
      if (route[0]!=='T' && route[0]!=='P') throw Error()
      return { type, props: route[0]==='T'
        ? { text: JSON.parse(wire.slice(start,stop)) }
        : JSON.parse(wire.slice(start,stop)) }
    }
    const root = read()
    if (cursor!==end || root.type!=='Column') throw Error()
    return {
      schema:'wanshi-composition' as const, version:1 as const,
      ...(m[6] ? { state:JSON.parse(wire.slice(m[5],m[6])) } : {}), root
    }
  }
  sealed(body: string): CompositionSpec | undefined {
    if (!this.port || !this.meta?.[3] || this.wire!==body+'\n') return
    try { return this.materialize() } catch { return }
  }
  override take(): ReturnType<LiveEnvelope['take']> {
    if (!this.port) return super.take()
    const m = this.meta!, ended = !!m[3]
    let name='', open='', nodeType:string|null=null
    const pendingPaths:string[]=[]
    for(let i=0;i<m[2];i++) {
      const f=7+i*12, at=m[f+1], size=m[f+2]
      if (i) name += size ? (name ? '.' : '')+this.wire.slice(at,at+size) : '['+at+']'
      pendingPaths.push(name||'$')
      if (!open && /^root(?:\.children\[\d+\])+$/.test(name)) {
        open=name
        // ABI5 Frame.id points to the open node. Only the registered route
        // name is a hint: its unfinished props never enter the published tape.
        const id=m[f+10]
        nodeType=id<120 ? this.routes[m[TAPE+id*4]]?.slice(1)||null : null
      }
    }
    const path=open||(m[2]?name:'root'), skeletons=ended?[]:[{path,nodeType}]
    const skeletonSig=!ended&&nodeType?`${path}:${nodeType}`:''
    const revision = this.nextRevision(ended,skeletonSig)
    if (revision===null) return null
    try {
      const value=this.nodes ? this.materialize() : null
      const frame = {value,pendingPaths,skeletons}
      if (value) descriptors.add(frame)
      this.emitted(revision,skeletonSig)
      this.sent=this.wire.length
      return frame
    } catch {
      this.recover()
      return super.take()
    }
  }
}
