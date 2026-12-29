<script lang="ts">
import { defineComponent, h, type VNodeChild } from 'vue'

// Never render provider HTML in the host DOM. Code, links and inline emphasis
// become Vue nodes, and only explicit widget fences reach the sandbox.
function inline(text:string):VNodeChild[] {
  const result:VNodeChild[] = []
  const token=/\*\*([^*\n]+)\*\*|\x60([^\x60\n]+)\x60|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g
  let last=0
  for (const hit of text.matchAll(token)) {
    if (hit.index>last) result.push(text.slice(last,hit.index))
    if (hit[1]) result.push(h('strong',hit[1]))
    else if (hit[2]) result.push(h('code',hit[2]))
    else result.push(h('a',{href:hit[4],target:'_blank',rel:'noopener noreferrer'},hit[3]))
    last=hit.index+hit[0].length
  }
  if (last<text.length) result.push(text.slice(last))
  return result
}
const listItem = /^\s*(?:(\d+)[.)、]|[-+*])\s+(.+)$/
const cells = (line:string) => line.trim().replace(/^\||\|$/g,'').split('|').map(c => c.trim())
function content(text:string) {
  const lines=text.split('\n')
  const nodes:VNodeChild[]=[]
  let paragraph:string[]=[]
  function flush() {
    if (paragraph.length) nodes.push(h('p',{class:'prose-para'},inline(paragraph.join('\n'))))
    paragraph=[]
  }
  for(let i=0;i<lines.length;i++) {
    const line=lines[i]
    if (!line.trim()) {flush();continue}
    const heading=line.match(/^(#{1,6})\s+(.+)/)
    const fence=line.match(/^\s*(\x60{3,}|~{3,})(.*)/)
    const bullet=line.match(listItem)
    if (fence) {
      flush()
      const body:string[]=[]
      while(++i<lines.length && lines[i].trim()!==fence[1]) body.push(lines[i])
      nodes.push(h('pre',{tabindex:0},[h('code',body.join('\n'))]))
    } else if (heading) {
      flush()
      nodes.push(h(heading[1].length<3?'h2':'h3',inline(heading[2])))
    } else if (bullet) {
      flush()
      const numbered=!!bullet[1]
      const items=[h('li',inline(bullet[2]))]
      while(i+1<lines.length) {
        const next=lines[i+1].match(listItem)
        if (!next || !!next[1]!==numbered) break
        items.push(h('li',inline(next[2])))
        i++
      }
      nodes.push(h(numbered?'ol':'ul',numbered?{start:Number(bullet[1])}:{},items))
    } else if (line.startsWith('> ')) {
      flush()
      nodes.push(h('blockquote',inline(line.slice(2))))
    } else if (line.includes('|') && lines[i+1]?.includes('|') && cells(lines[i+1]).every(cell=>/^:?-{3,}:?$/.test(cell))) {
      flush()
      const head=h('tr',cells(line).map(cell=>h('th',inline(cell))))
      const rows:VNodeChild[]=[]
      i++
      while(lines[i+1]?.includes('|')) rows.push(h('tr',cells(lines[++i]).map(cell=>h('td',inline(cell)))))
      nodes.push(h('div',{class:'chat-table',tabindex:0},[h('table',[h('thead',[head]),h('tbody',rows)])]))
    } else if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      flush()
      nodes.push(h('hr'))
    } else paragraph.push(line)
  }
  flush()
  return nodes
}
export default defineComponent({
  name:'ChatText',
  props:{text:{type:String,required:true}},
  setup(props) {
    return ()=>h('div',{class:'chat-text prose'},content(props.text))
  }
})
</script>

<style scoped>
.app .edition .feed .chat-text.prose {
  font:400 var(--reading-size,16px)/var(--reading-leading,1.8) var(--sans);
  letter-spacing:.009em;overflow-wrap:anywhere;line-break:auto;color:var(--ink);text-align:start;
}
.app .edition .feed .chat-text.prose .prose-para {
  margin:0 0 .85em;white-space:pre-wrap;line-height:inherit;text-indent:0;text-align:start;
}
.app .edition .feed .chat-text.prose > :last-child {margin-bottom:0}
.chat-text :is(h2,h3) {margin:1.3em 0 .55em;font:610 1.14em/1.5 var(--sans)}
.chat-text h3 {font-size:1.03em}
.chat-text :is(h2,h3):first-child {margin-top:0}
.chat-text blockquote {border-left:3px solid var(--ed-border);margin:0 0 1em;padding-inline-start:1em;color:var(--ed-dim)}
.chat-text hr {border:0;border-top:1px solid var(--ed-border);margin:1.4em 0}
.chat-text :is(ol,ul) {padding-inline-start:1.45em;margin:0 0 1em}
.chat-text ol {list-style:decimal}
.chat-text ul {list-style:disc}
.chat-text li {margin-bottom:.34em}
.chat-text :is(strong,th) {font-weight:620;color:var(--ink)}
.chat-text a {color:var(--chat-leaf);text-decoration:underline;text-underline-offset:3px}
.chat-text pre,.chat-text .chat-table {margin:0 0 1em;max-width:100%;overflow:auto;overscroll-behavior-x:contain}
.chat-text pre {padding:15px 18px;background:var(--ed-wash);border-radius:16px;line-height:1.55;white-space:pre}
.chat-text code {font:400 .9em/1.55 var(--font-mono);letter-spacing:0}
.chat-text :not(pre)>code {border-radius:5px;padding:.1em .28em;background:var(--ed-wash)}
.chat-text table {border-collapse:collapse;width:100%;text-align:left;font:400 .94em/1.65 var(--sans)}
.chat-text :is(th,td) {border-bottom:1px solid var(--ed-border);padding:10px 14px;min-width:6em}
</style>
