// 只标记明确的对白排版，不补引号、不把引述的物名或内心活动分配给人物。
// UTF-16 偏移和原始的富文本分段一致，选区、朗读、图鉴仍用原文。
export function speechRanges(text: string) {
  const spans: [number, number][] = []
  const quotes = /“[^”\n]+”|「[^」\n]+」|『[^』\n]+』|"[^"\n]+"/gu
  for (const m of text.matchAll(quotes)) {
    const start = m.index
    const end = start + m[0].length
    const prefix = text.slice(Math.max(0,start-24),start).trimEnd()
    const after = text.slice(end,end+18).trimStart()
    const cue = /(?:[说道问答喊念嚷骂笑催吼叹]|回复|开口|嘟囔|出声|打断|补了句|提醒|低语|耳语|嘱咐|接话|应声|声音|传来)[：:,，]?$/u
    // 「问某人」和先动作再开口的写法。要求冒号和完整话句，避免将物件名当台词。
    const addressed = /(?:问|唤|喊|答|叫住|提醒|嘱咐)[\p{Script=Han}]{1,7}[：:]$/u.test(prefix)
    const gesture = /(?:行礼|欠身|转身|躬身|拱手|抱拳|回头|抬头|抬眼|抬眸|点头|摇头|皱眉|挑眉|摆手|招手|开腔|笑了笑|顿了顿|压低嗓音|清了清嗓子|深吸一口气)[：:]$/u
    const fullLine = gesture.test(prefix) && /[。！？…?!]$/u.test(m[0].slice(0,-1))
    if (/(?:心想|暗想|心里|默念|写着|写的是|写道|纸上|纸条上|原文|内容|题词|题字|印着|标着|刻着|叫作|题为|显示|知道|听说|据说|想到|想道|报道|通道|街道|味道|提到|传说)[：:,，]?$/u.test(prefix)) continue
    const spoken = cue.test(prefix) || addressed || fullLine || (!prefix && (!after || /[，。！？!?…、,]$/.test(m[0].slice(0,-1)) || /^[，,]?(?:他|她|我|有人|对方)/.test(after)))
    if (spoken) spans.push([start,end])
  }
  return spans
}

export function voiceParts<T extends object>(items:T[], ranges:[number,number][], read:(item:T)=>string,
  slice:(item:T,text:string)=>T, atomic:(item:T)=>boolean=()=>false): (T & {spoken?:boolean})[] {
  if (!ranges.length) return items
  let cursor=0, i=0
  const out:(T & {spoken?:boolean})[]=[]
  for (const item of items) {
    const s=read(item), end=cursor+s.length
    if (atomic(item) || !s) {out.push(item);cursor=end;continue}
    const base=cursor
    while (cursor<end) {
      while (i<ranges.length && ranges[i][1]<=cursor) i++
      const range=ranges[i]
      const spoken=!!range && cursor>=range[0]
      const stop=range ? Math.min(end,range[spoken?1:0]) : end
      const part=cursor===base && stop===end ? item : slice(item,s.slice(cursor-base,stop-base))
      out.push(spoken ? {...part, spoken:true} : part)
      cursor=stop
    }
  }
  return out
}
