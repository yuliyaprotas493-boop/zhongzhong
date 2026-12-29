import type { GameBlock, ProseBlock, WidgetBlock } from '../types'
import { closesWidget, strayWidgetEnd, widgetOpening } from './widgetFence'

/** The only executable surface in a chat is a complete, explicitly marked
 * widget. Ordinary Markdown and quoted examples never enter the story parser.
 * Keep block identities while streaming so the iframe isn't recreated per token. */
export class ChatReply {
  private line = ''
  private prose?: ProseBlock
  private widget?: WidgetBlock
  private committed = ''
  private codeFence = ''
  private lines = 0
  constructor(private readonly blocks: GameBlock[], private readonly nextId: () => number) {}

  private write(text:string) {
    if (!this.prose) {
      if (!text.trim()) return
      this.blocks.push({type:'prose',id:this.nextId(),text:''})
      this.prose = this.blocks.at(-1) as ProseBlock
    }
    this.prose.text = this.committed + text
  }
  private finishLine() {
    const line = this.line.trim()
    if (this.widget) {
      if (closesWidget(line,this.widget.fence)) {
        if (this.widget.code.trim()) this.widget.streaming = false
        else this.discardWidget()
        this.widget = undefined
      } else {
        this.widget.code += (this.lines++ ? '\n' : '') + this.line
      }
      return
    }
    if (!this.codeFence) {
      const opening = widgetOpening(line)
      if (opening) {
        if (this.prose) this.prose.text = this.committed.trimEnd()
        this.prose = undefined
        this.committed = ''
        this.blocks.push({type:'widget',id:this.nextId(),...opening,code:'',streaming:true})
        this.widget = this.blocks.at(-1) as WidgetBlock
        this.lines = 0
        return
      }
      if (strayWidgetEnd(line)) return
      this.codeFence = line.match(/^(?:\x60{3,}|~{3,})/)?.[0] ?? ''
    } else if (line.startsWith(this.codeFence) && !line.slice(this.codeFence.length).trim()) {
      this.codeFence = ''
    }
    this.write(this.line+'\n')
    this.committed = this.prose?.text ?? ''
  }
  private discardWidget() {
    const index = this.blocks.findIndex(b => b.id===this.widget?.id)
    if (index>=0) this.blocks.splice(index,1,{type:'error',id:this.nextId(),text:'组件没有生成完整。'})
    this.widget=undefined
  }
  push(chunk:string) {
    const parts = chunk.split('\n')
    for (let i=0;i<parts.length;i++) {
      this.line += parts[i]
      if (i===parts.length-1) break
      if (this.line.endsWith('\r')) this.line = this.line.slice(0,-1)
      this.finishLine()
      this.line = ''
    }
    // Withhold potential control lines until we know what they are. The rest
    // of the answer is visible immediately, including an unterminated last line.
    if (!this.widget && this.line && (this.codeFence || !/^\s*(?:<|\x60)/.test(this.line))) this.write(this.line)
  }
  finish() {
    if (this.line) this.finishLine()
    if (this.widget) this.discardWidget()
    if (this.prose) this.prose.text = this.committed.trimEnd()
    this.line=''
  }
}

export function chatBlocks(text:string,nextId:(()=>number)) {
  const blocks:GameBlock[]=[]
  const stream=new ChatReply(blocks,nextId)
  stream.push(text)
  stream.finish()
  return blocks
}
