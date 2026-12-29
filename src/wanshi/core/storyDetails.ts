// A field name alone is not evidence. Only reduce literal form fields; never
// rewrite prose, dialogue, a qualified absence, or a disputed reading.
const fieldPattern = /^([\p{Script=Han}／/]{1,12})[：:]\s*(.+)$/u
const empty = /^(?:空白|空着|空栏|未填(?:写)?|无|无记录|未登记|未注明|不详|未知|暂无|未提供|待填|[—\-_/／]+)$/
const standardDate = /^(?:今[天日]|昨[天日]|前[天日]|当[天日]|同[天日]|(?:\d{2,4}[年./-])?\d{1,2}[月./-]\d{1,2}[日号]?)(?:[（(]?(?:周|星期)[一二三四五六日天][）)]?)?$/
const admin = /^(?:所属单位|工作单位|来访单位|单位(?:[／/]事由)?|单位名称|部门|填表人|记录人|制表人|页码|序号|表格编号)$/
const anomaly = /更换|换过|异样|篡|污染|拼接|少了|后来|伪造|凭空|消失|[，。；？！“”「」!?]|空白处|涂|擦|刮|抹|改|划|错|不[是同符一对]|异常|冲突|伪|假|冒|矛盾|可疑|模糊|字迹|辨认|留痕|缺角|破损|覆盖|压痕|本应|唯[一独]|只有|实际|本来|却|血|倒置|反常/
const blankFields = /^(?:日期|登记日期|时间|时刻|姓名|名字|来访人|被访人|签名|签字|事由|来意|证件(?:号|号码|类型)?|身份证号|电话|联系方式|备注|地址|进入|离开|入场|出场|离开时间|进入时间|来访时间|离场时间|车牌号|编号|性别|年龄)$/
const headingOnly = /(?:^| )(?:页眉|日期页|表头|页首|登记信息|登记表头)$/u
const timeRange = /^(?:[01]?\d|2[0-3])[:：][0-5]\d\s*[-—~～至]\s*(?:[01]?\d|2[0-3])[:：][0-5]\d$/u
const clock = /^(?:[01]?\d|2[0-3])[:：][0-5]\d(?::[0-5]\d)?$/

// Extraction only, not a restriction on player names or manually authored entries.
export function isFormLabel(name:string) {
  return admin.test(name) || blankFields.test(name) || empty.test(name) || standardDate.test(name)
}

function plainField(line:string) {
  const m = fieldPattern.exec(line.trim().replace(/[。；;]$/u,''))
  if (!m) return
  const [,key,value] = m
  const administrative = admin.test(key)
  const blank = empty.test(value) && (administrative || blankFields.test(key))
  const routine = blank || (!anomaly.test(value) && (
    (/^(?:日期|登记日期|填表日期|记录日期)$/.test(key) && standardDate.test(value)) ||
    (administrative && /^[\p{L}\d ./／·-]{1,20}$/u.test(value))
  ))
  return {key,value,blank,routine}
}

// A document may genuinely compare two days, or expose a contradiction.
// In those cases keep the corresponding columns, including the difference.
export function varyingFields(rows: string[]) {
  const values = new Map<string,Set<string>>()
  for (const line of rows) {
    const f = plainField(line)
    if (!f || f.blank || !/日期$/.test(f.key)) continue
    const set = values.get(f.key) ?? new Set<string>()
    set.add(f.value)
    values.set(f.key,set)
  }
  return new Set([...values.keys()].filter(key => values.get(key)!.size>1))
}

const end = (s:string) => /[。！？…]$/.test(s) ? s : s+'。'
const shortName = (s:string) => /^[\p{Script=Han}·]{2,8}$/u.test(s) && !anomaly.test(s)
const entry = /^(?:进入|进入时间|入场|来访时间)$/
const exit = /^(?:离开|离开时间|离场时间|出场)$/
const instant = /^(?:时间|时刻)$/

/** Undefined = leave the authored record alone. An empty array means the
 * record was purely administrative; keep its original slot, not a new clue. */
export function focusRecord(heading:string, rows:string[], varying:ReadonlySet<string> = new Set()) {
  const fields = rows.map(plainField)
  // Treat a cover sheet as a unit. Never hide an annotation or date discrepancy
  // just because the page has a generic title.
  if (headingOnly.test(heading) && fields.every(f=>f && !varying.has(f.key) && (f.routine ||
      (f.key==='页眉' && !anomaly.test(f.value) && /(?:登记|登记册|登记表|记录表)$/u.test(f.value)) ||
      (/^(?:当日)?登记时段$/.test(f.key) && timeRange.test(f.value))))) return []
  const visitor = /来访|访客|会客|来客|第[一二三四五六七八九十\d]+条登记/.test(heading) ||
    fields.some(f=>f && /^(?:被访人|来访人)$/.test(f.key))
  const times = new Set(fields.flatMap(f=>f && entry.test(f.key) && clock.test(f.value) ? [f.value] : []))
  let changed = false
  const seen = new Set<string>()
  const parts = rows.flatMap((line,i)=>{
    const field=fields[i]
    if (!field) return [line]
    const {key,value,routine} = field
    if ((routine && !varying.has(key)) || (instant.test(key) && times.has(value)) || seen.has(line)) {
      changed=true
      return []
    }
    seen.add(line)
    return [line]
  })
  if (!changed) return
  if (!visitor) return parts

  // Only connect simple literal values. Keep ambiguous text as written,
  // including any qualifying words about a signature or uncertain time.
  const arrival = fields.find(f=>f && (entry.test(f.key) || instant.test(f.key)) && clock.test(f.value))
  const who = fields.find(f=>f && /^(?:姓名|来访人)$/.test(f.key))
  if (!arrival || !who || (!who.blank && !shortName(who.value)) ||
      fields.filter(f=>f && /^(?:姓名|来访人)$/.test(f.key)).length!==1 ||
      fields.some(f=>f && (entry.test(f.key) || instant.test(f.key)) && !f.blank && f.value!==arrival.value)) return parts
  const whom = fields.find(f=>f && f.key==='被访人' && !f.blank && shortName(f.value))
  const left = fields.find(f=>f && exit.test(f.key) && clock.test(f.value))
  const name = who.blank ? '未留姓名' : who.value+'来访'
  const lead = arrival.value+'　'+name+(whom?'，找'+whom.value:'')+'。'+(left?left.value+' 离开。':'')
  const extra:string[]=[]
  for (const line of parts) {
    const f=plainField(line)
    if (!f) { extra.push(line); continue }
    if ([who,whom,arrival,left].some(v=>v?.key===f.key && v.value===f.value)) continue
    if ((entry.test(f.key) || instant.test(f.key)) && f.value===arrival.value) continue
    if (/^(签名|签字)$/.test(f.key)) {
      if (f.value!==who.value || who.blank) {
        extra.push(end(f.key+(/^(?:一行|一串|一团|一个|一笔)/.test(f.value) ? '是' : '：')+f.value))
      }
    } else if (f.key==='证件号' && /^尾号\s*\d+$/.test(f.value)) {
      extra.push('证件'+f.value+'。')
    } else extra.push(line)
  }
  return [lead,...extra]
}

// Reduce enumerations only. A single, deliberate omission can be a clue.
const boxNames = /^(?:姓名|证件号|被访人|离开时间|离开|来访单位|单位|日期|备注|事由|联系方式|电话)$/
function emptyList(part:string) {
  const m=/^(.{3,90}?)(?:一栏|栏)?(?:均为?|都是?|全部|全)?(?:空白|未填写|未填|空着|为空)[。.]?$/u.exec(part)
  const labels=m?.[1].split(/[、和及与]/u) ?? []
  return labels.length>=2 && labels.every(n=>boxNames.test(n)) ? labels : undefined
}

// Some old turns narrated a row literally, comma by comma. Only shorten
// consecutive empty fields in a record; dialogue and free text stay intact.
function readEnumeration(text:string) {
  if (!text.includes('姓名') || !/(?:登记|签名|来访)/.test(text) || !/(?:空白|未填|空着|为空)/.test(text) ||
      /^[“「『"‘]/.test(text) || /(?:唯独|偏偏|本该|只有|本应|刻意|故意|伪造|涂改)/.test(text)) return text
  // Quoted text can itself contain labels. Only touch unquoted segments.
  return text.split(/(“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"|‘[^’]*’)/gu).map((part,i)=>{
    if (i%2 || /[“「『"‘]/.test(part)) return part
    return part.replace(/(^|[。，：；])([^。，：；]{1,96})(?=[，。；]|$)/gu,(all,prefix,fields)=>
      emptyList(fields)?.includes('姓名') ? prefix+'未留姓名' : all)
      .replace(/(^|[。，：；])姓名(?:栏)?(?:空白|未填|空着)(?:[，、](?:证件号|被访人|电话|离开时间|事由|单位|备注)(?:栏)?(?:空白|未填|空着)){2,}(?=[，。；]|$)/gu,'$1未留姓名')
      .replace(/(未留姓名)，进入时间有记录，离开栏空着(?=，|。)/gu,'$1')
      .replace(/未留姓名。单位[／/]事由一栏只写着$/u,'未留姓名，只写着')
  }).join('')
}

// Descriptive notes on a register sometimes list the same empty boxes
// a second time. Remove just the matching list, not a witness's speech.
export function registerNote(line:string) {
  return line.replace(/^(第[一二三四五六七八九十\d]+条(?:记录|登记)的)((?:“[^”]{1,8}”){3,})栏均为?空(?:白)?；(?=“[^”]{1,8}”栏)/u,
    (all,lead,fields)=>emptyList(fields.slice(1,-1).replaceAll('”“','、')+'空白') ? lead : all)
}

export function memoryText(text:string):string {
  const original=text.trim()
  const prefix=original.match(/^[\p{Script=Han}·]{1,8}记得(?=(?:单位|日期|姓名|编号|备注|证件号)[：:、])/u)?.[0] ?? ''
  const s=readEnumeration(original.slice(prefix.length))
  if (!s || !/[：:、]/.test(s)) return prefix+s
  // Do not split quoted statements, including phrases used as passwords.
  const chunks=s.split(/([，；;\n])/u)
  const varying = /日期[：:]/.test(s) ? varyingFields(chunks) : undefined
  let result='', join='', changed=false, quoting=false
  for (let i=0;i<chunks.length;i+=2) {
    const part=chunks[i].trim()
    const field=plainField(part)
    let kept=part
    if (!quoting) {
      const blanks=emptyList(part)
      if (field?.routine && !varying?.has(field.key)) kept=''
      else if (blanks) kept=blanks.includes('姓名') && chunks.length>1 ? '未留姓名' : ''
      else if (/^单位[／/]事由为[\p{L}]{1,8}[／/][\p{L}]{1,8}$/u.test(part) && !anomaly.test(part)) kept=''
    }
    for (const match of part.matchAll(/[“「『"‘”」』’]/gu))
      quoting=match[0]==='"' ? !quoting : /[“「『‘]/.test(match[0])
    if (kept!==part) changed=true
    if (kept) result+=(result?join:'')+kept
    join=chunks[i+1] || ''
  }
  return changed ? (result ? prefix+result : '') : prefix+s
}

// Only descriptive books. Never reinterpret money, inventory, contracts,
// case truth, authored settings or the mechanics of a different genre.
export function chronicleText(book:string, text:string) {
  if (!/^(?:世界账|人物志|线索|见闻)$/.test(book)) return text
  return text.split('\n').map(memoryText).filter(Boolean).join('\n')
}

// The app prepends a citation when sending; it isn't a second decision.
// The unmodified message is the source of truth for editing and history.
const citation = /^（(我想起此前循环的片段，只在心里，没有说出口|引用第\d+条消息(?:的第\d+段)?)：「([\s\S]{1,1024}?)」）(?:\r?\n\r?\n| +)(?=\S)/u
export function decisionText(input:string) {
  return input.replace(citation,'').trim()
}
// Name the attachment rather than quoting the beginning of a long scene.
// In a comparison the two literal spellings are what the reader needs.
function quotePreview(text:string) {
  const titles=[...new Set(text.match(/《[^《》\r\n]{1,36}》/gu) ?? [])]
  if (titles.length>1) return titles.slice(0,2).map(title=>title.slice(1,-1)).join(' · ')
  const record=/^《([^》\r\n]{1,40})》([^：:\r\n]{1,20})[：:]/u.exec(text)
  if (!record) return text
  const [,title,page]=record
  const row=title.includes('登记') ? page.replace(/^(第[一二三四五六七八九十\d]+条)登记$/u,'$1') : page
  return title+' · '+row
}
export function quotedAction(input:string) {
  const hit=citation.exec(input)
  if (!hit) return {text:input}
  const quote=readingQuote(hit[2])
  return {quote,preview:quotePreview(quote),private:hit[1].startsWith('我想起'),text:input.slice(hit[0].length)}
}

// Request-only projection of a previous automatic attachment, never the
// player's words, the latest input, the persistent message or its fingerprint.
export function priorActionContent(content:string) {
  if (!content.includes('：「《')) return content
  try {
    const obj=JSON.parse(content)
    const input=obj?.玩家输入
    const hit=typeof input==='string' && citation.exec(input)
    if (!hit) return content
    const quote=readingQuote(hit[2])
    if (quote!==hit[2]) {
      obj.玩家输入=hit[0].replace(hit[2],()=>quote)+input.slice(hit[0].length)
      return JSON.stringify(obj)
    }
  } catch { /* Some old imports use unstructured input. */ }
  return content
}

export function storyMemories(items: readonly string[] = [], name?:unknown) {
  const hero=typeof name==='string' ? name.trim() : ''
  const out=new Set<string>()
  for (const item of items) {
    if (typeof item!=='string') continue
    const text=memoryText(item)
    const lead=hero+'记得'
    const focus=hero && text.startsWith(lead) && text.length>lead.length ? text.slice(lead.length).replace(/^[，：\s]+/u,'') : text
    if (focus) out.add(focus)
  }
  return [...out]
}

// Old assistant replies sometimes copied the form directly into prose. Match
// only runs of literal labels, never narrative mentions of a date or a unit.
// Keep empty slots so existing line bookmarks survive the reading projection.
const formLabel=/^(?:日期|登记日期|单位(?:[／/]事由)?|工作单位|姓名|来访人|被访人|签名|签字|事由|时间|时刻|进入|离开|出场|入场|备注|电话|编号|证件号|进入时间|离开时间)[：:]/u
export function readingSlots(lines:string[]) {
  let out:string[]|undefined
  for (let i=0;i<lines.length;) {
    if (!formLabel.test(lines[i].trim())) {
      const text=readEnumeration(lines[i])
      if (text!==lines[i]) (out ??= [...lines])[i]=text
      i++
      continue
    }
    const start=i
    while (i<lines.length && formLabel.test(lines[i].trim())) i++
    if (i-start<2) continue
    const rows=lines.slice(start,i).map(s=>s.trim())
    if (!rows.every(plainField)) continue
    const focused=focusRecord(lines[start-1] || '',rows,varyingFields(rows))
    if (!focused || (!focused.length && start===0 && i===lines.length)) continue
    out ??= [...lines]
    out.fill('',start,i)
    // Anchor a reformatted line to its source field, not to a removed
    // date or unit above it. Old explicit marks can still resolve that slot.
    for(const value of focused) {
      const at=rows.findIndex((line,k)=>{
        if (out![start+k]) return false
        const f=plainField(line)!
        return value===line || ((instant.test(f.key) || entry.test(f.key)) && value.startsWith(f.value+'　')) ||
          (/^(?:签字|签名|证件号)$/.test(f.key) && value.includes(f.value))
      })
      if (at>=0) out[start+at]=value
      else { for(let k=start;k<i;k++) out[k]=lines[k]; break }
    }
  }
  return out ?? lines
}
export function readingText(text:string) {
  if (!text.includes('\n') || !/[：:]/.test(text)) return readEnumeration(text)
  return readingSlots(text.split('\n')).join('\n')
}

// Quotes inserted by the app have an object title and a page title. Do not
// normalize ordinary player-authored input or speech that resembles a form.
export function readingQuote(text:string) {
  const m = /^(《[^》\r\n]{1,60}》[^：:\r\n]{1,42}[：:])(.+)$/u.exec(text)
  if (!m) return text
  const rows=m[2].split('　')
  if (rows.length<2 || !rows.every(plainField)) return text
  const focused=focusRecord(m[1],rows,varyingFields(rows))
  return focused ? (focused.length ? m[1]+focused.join('　') : m[1].slice(0,-1)) : text
}
