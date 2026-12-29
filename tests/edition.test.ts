import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { newGameState, type GameState } from '../src/wanshi/types'
import { groupedChoices, hasStorySettings, modelChoices, hasModelEdits, hasProfileEdits,
  modelDraft, profileDraft } from '../src/wanshi/ui/settingsCatalog'
import { initialEnterPreference, isImeComposing, useImeComposer } from '../src/wanshi/shell/useImeComposer'
import { applyThinkingStrength, getApis, type ApiProfile } from '../src/wanshi/core/storage'
import { KEY } from '../src/wanshi/text/storageKeys'
import { ref } from 'vue'
import { readSlotMeta, saveChoices } from '../src/wanshi/core/saveCard'
import { chatHistoryText } from '../src/wanshi/core/chatContent'
import { ChatReply, chatBlocks } from '../src/wanshi/protocol/chatReply'
import { WaterSurface } from '../src/wanshi/ui/edition/waterSurface'
import { bookTicket, isBookOnly } from '../src/wanshi/core/bookTicket'
import { storyStart, drawProfile, prepareOpening, preparedOpening } from '../src/wanshi/core/storyStart'
import { identityIn } from '../src/wanshi/core/premise'
import { chatProbeIssue } from '../src/wanshi/core/kernel/chatProbe'
import { endpoint, modelsEndpoint } from '../src/wanshi/core/modelUrls'
import { GenuiMessageStream } from '../src/wanshi/genui/messageKernel'
import { BlockParser, newCtx, parseLine, parseRelations } from '../src/wanshi/protocol/parser'
import { completedWidgets, outsideWidgets } from '../src/wanshi/protocol/widgetFence'
import { chapterInserts, readChapters } from '../src/wanshi/core/chapters'
import { bookTarget, buildExportPayload, parseImportText } from '../src/wanshi/core/saveIo'
import { writeHistorySummary } from '../src/wanshi/core/historySummary'
import { remapAfterMessageRemoval } from '../src/wanshi/core/messageIdentity'
import { commitTimeline, timelineContext } from '../src/wanshi/core/timeline'
import { passageAt, carryMarks, findPassage, rememberedClues, storyMarks, updateMark, CLUE_LIMIT } from '../src/wanshi/core/storyMarks'
import { quoteExcerpt, quoteForMessages } from '../src/wanshi/core/messageRef'
import { readDraft, saveDraft, transferOpeningDraft } from '../src/wanshi/core/composerDraft'
import { readingSelection } from '../src/wanshi/ui/readerSelection'
import { sceneCast, storyCast, encounters, earlierImpressions } from '../src/wanshi/core/nameLinks'
import { titleSources, adjacentReadings, titleGuidance } from '../src/wanshi/core/titleSources'
import { firstScene, sceneLens, sceneEvidence, withSceneLens } from '../src/wanshi/core/sceneLens'
import { matchesPublicEntry, publicEntryTip, profileFacts, personalPassages } from '../src/wanshi/core/entryPresentation'
import { findScenes, matchedExcerpt } from '../src/wanshi/core/sceneSearch'
import { focusRecord, readingQuote, readingText, storyMemories, memoryText, quotedAction, priorActionContent } from '../src/wanshi/core/storyDetails'
import { recentEchoes } from '../src/wanshi/core/proseRhythm'
import { parseReportLines, applyReportLines } from '../src/wanshi/core/settlement'
import { parseSummaryBlock, summarizeRoundFullScan, validSummary, validSummaryFullScan, historySummaryLines } from '../src/wanshi/core/historySummary'
import { extractTurnRegistrations } from '../src/wanshi/core/tujianExtract'
import { mergeTimelineMemory } from '../src/wanshi/core/timelineMemory'
import { documentGroups, documentRecords, inspectDocument, objectRecords } from '../src/wanshi/core/objectRecords'
import { narrativeLines, actionOrigins, precedingAction, loopRecall } from '../src/wanshi/core/loopRecall'
import { passageMatcher, clocksIn, clockContext, indexedLines, intervalsIn, splitClocks, matchesPassage, returnsIn, roundLabel, daySequence } from '../src/wanshi/core/storyIndex'

type Turn = GameState['messages'][number]
const prose = (content:string):Turn => ({role:'assistant', content})
const user = (text:string):Turn => ({role:'user',content:JSON.stringify({玩家输入:text})})
const intro='我叫苏芮，是一名女刑警。每当午夜钟声响起，我又回到同一天早晨。我想在闭馆前查清一桩美术馆密室失窃案。'
const doc='<details><summary>第二条登记</summary>时间：06:08<br>姓名：空白<br>首字近似“沈”</details>'
const tag='<<<widget title="昨日来访登记册">>>\n'
const book=tag+doc+'\n<<</widget>>>'
const restart='[界] {"move":"restart","reason":"午夜已到","memory":["纸签是我贴的"]}'

function firstRound() {
  const st=newGameState(storyStart('刑侦').genre!.id,'time-loop')
  st.phase='life'
  st.character.姓名='苏芮'
  st.character.性别='女'
  const start='05:57，苏芮醒来。\n06:23，苏芮走进美术馆。\n地面右侧三十厘米有灰色纤维。\n馆长林岚说：“《潮汐后的白塔》不见了。”'
  st.messages.push(user(intro),prose(start))
  commitTimeline(st,start,1,{opening:true})
  return st
}
function afterMidnight() {
  const st=firstRound()
  st.messages.push(user('我把鹿角纸签贴在证件背面，再把左脚鞋带系成双结。'),
    prose('苏芮把鹿角纸签贴在证件背面。\n她弯下腰，亲手把左脚鞋带系成双结。'),
    user('我只看原件。'),prose('保安老周递过登记册。\n'+book),
    user('我在厅里等。'),prose('“那不是《潮汐后的白》的位置。”她说。\n'+restart))
  commitTimeline(st,restart,7)
  return st
}

test('设置跟随本档：空档和普通聊天不显示故事项，开始互动后才显示',()=>{
  const st = newGameState()
  assert.equal(hasStorySettings(st),false)
  st.step = 1
  assert.equal(hasStorySettings(st),true)
  st.chat = true
  assert.equal(hasStorySettings(st),false)
  st.ended = true
  assert.equal(hasStorySettings(st),false)
})

test('选择器只展示可切换模型；同名模型保留接口归属，查找不修改配置',()=>{
  const ready:ApiProfile = {id:'a',name:'甲',enabled:true,url:'https://example.invalid/v1',key:'offline',
    model:'main',models:[{id:'main',displayName:'A 版',enabled:true},{id:'off',enabled:false}]}
  const profiles:ApiProfile[] = [ready,{...ready,id:'b',name:'乙'},
    {...ready,id:'empty',key:''},{...ready,id:'paused',enabled:false},
    {...ready,id:'disabled',model:'off',models:[{id:'off',enabled:false}]}]
  const before = JSON.stringify(profiles)
  const choices = modelChoices(profiles)
  assert.deepEqual(choices.map(c=>[c.profile.id,c.model.id]),[['a','main'],['b','main']])
  assert.equal(groupedChoices(choices,' MAIN ').length,2)
  assert.equal(groupedChoices(choices,'a 版').length,2)
  assert.deepEqual(groupedChoices(choices,'乙').map(group=>group.profile.id),['b'])
  assert.deepEqual(groupedChoices(choices,'off'),[])
  assert.equal(JSON.stringify(profiles),before)
})

test('接口编辑：查看、空白模型行和还原不拦退出，未保存的增删、密钥与偏好会拦截',()=>{
  const form = profileDraft()
  assert.equal(hasProfileEdits(form), false)
  form.key = 'offline-placeholder'
  assert.equal(hasProfileEdits(form), true)
  form.key = ''
  form.models[0].id = 'example'
  assert.equal(hasProfileEdits(form), true)
  const profile:ApiProfile = {id:'x',url:'https://example.invalid',key:'offline',name:'本机',enabled:true,
    model:'a',models:[{id:'a',enabled:true},{id:'b',enabled:true}],thinking:'medium'}
  const edit = profileDraft(profile)
  edit.models.push({id:' ',enabled:true})
  assert.equal(hasProfileEdits(edit,profile),false)
  edit.thinking='high'
  assert.equal(hasProfileEdits(edit,profile),true)
  edit.thinking='medium'
  edit.models[1].enabled=false
  assert.equal(hasProfileEdits(edit,profile),true)
  edit.models[1].enabled=true
  assert.equal(hasProfileEdits(edit,profile),false)
  edit.models.splice(1,1)
  assert.equal(hasProfileEdits(edit,profile),true)
  assert.equal(profile.models.length,2)
})

test('模型参数分两步：完成后仅修改上一级草稿，三态能力不把「没有」当「未声明」',()=>{
  const profile:ApiProfile = {id:'x',url:'',key:'',name:'本机',enabled:true,model:'a',
    models:[{id:'a',enabled:true,contextWindow:4096,reasoning:false}]}
  const edit = profileDraft(profile)
  const entry = edit.models[0]
  const detail = modelDraft(entry)
  assert.equal(hasModelEdits(detail,entry),false)
  detail.reasoning=null
  assert.equal(hasModelEdits(detail,entry),true)
  assert.equal(hasProfileEdits(edit,profile),false)
  delete entry.reasoning
  assert.equal(hasModelEdits(detail,entry),false)
  assert.equal(hasProfileEdits(edit,profile),true)
  entry.reasoning=false
  assert.equal(hasProfileEdits(edit,profile),false)
  entry.contextWindow=8192
  assert.equal(hasProfileEdits(edit,profile),true)
  assert.equal(profile.models[0].contextWindow,4096)
})

test('只应用后台接口的思考强度，不切换当前模型，不带上表单里其他修改',()=>{
  const dom = new JSDOM('',{url:'https://example.invalid'})
  const prior = Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  const profiles = getApis()
  const original = {...profiles}
  try {
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:dom.window.localStorage})
    profiles.items = ['a','b'].map(id=>({id,name:id,key:'offline',url:'https://example.invalid',enabled:true,
      model:id,models:[{id,enabled:true}],thinking:'low'}))
    profiles.activeId = 'b'
    const draft = profileDraft(profiles.items[0])
    draft.name = '未保存'
    draft.thinking = 'high'
    assert.equal(applyThinkingStrength('a',draft.thinking)?.persisted,true)
    assert.equal(profiles.activeId,'b')
    const saved = JSON.parse(dom.window.localStorage.getItem(KEY.apis)!)
    assert.equal(saved.activeId,'b')
    assert.equal(saved.items[0].name,'a')
    assert.equal(saved.items[0].thinking,'high')
    assert.equal(saved.items[1].thinking,'low')
    assert.equal(hasProfileEdits(draft,profiles.items[0]),true)
    assert.equal(applyThinkingStrength('missing','low'),null)
  } finally {
    Object.assign(profiles,original)
    if (prior) Object.defineProperty(globalThis,'localStorage',prior)
    else Reflect.deleteProperty(globalThis,'localStorage')
    dom.window.close()
  }
})

test('首页和主对话共用回车偏好：中文组字、长按和 Shift 换行不误发',()=>{
  const enterPref = ref(initialEnterPreference(()=>'newline'))
  let sent = 0
  const ime = useImeComposer({enterPref,isComposing:ref(false),isImeComposing,isWriting:()=>false,
    closeWriting:()=>{},onSend:()=>{sent++}})
  const press = (extra:Partial<KeyboardEvent>={}) => ime.handleImeKeyDown({
    key:'Enter',preventDefault(){},...extra} as KeyboardEvent)
  assert.equal(press(),false)
  press({ctrlKey:true})
  assert.equal(sent,1)
  enterPref.value=initialEnterPreference(()=>'send')
  ime.onCompositionStart()
  press()
  ime.onCompositionEnd()
  press({keyCode:229})
  press({isComposing:true})
  press({repeat:true})
  press({shiftKey:true})
  assert.equal(sent,1)
  press()
  assert.equal(sent,2)
})

test('开场按题材与玩家身份落笔，抽签不覆写本人，也不把旁人当玩家',()=>{
  const {genre,mechanism}=storyStart(intro)
  assert.equal(genre?.label,'刑侦')
  assert.equal(mechanism,'time-loop')
  assert.equal(storyStart('那一天在不停重演。我是刑警。').mechanism,'time-loop')
  assert.equal(storyStart('刑侦，不要时间循环。').mechanism,undefined)
  assert.equal(storyStart('刑警检查门禁系统。').mechanism,undefined)
  assert.equal(storyStart('我开了家咖啡馆').genre?.label,'商战创业')
  assert.equal(storyStart('我是刑警，想调查一位法医的失踪案。').genre?.label,'刑侦')
  assert.equal(storyStart('我在午夜睁开眼，五分钟后这条街上的每个人都会消失。').genre?.label,'都市异能')
  assert.equal(storyStart('在小巷里经营一间旧书店。').genre?.label,'商战创业')
  assert.equal(storyStart('我在不断重复同一天。').mechanism,'time-loop')
  assert.deepEqual(identityIn('刑侦＋时间循环，林秋，女'),{name:'林秋',gender:'女'})
  assert.equal(storyStart('修仙',genre!.id).genre?.label,'刑侦')
  assert.deepEqual(identityIn('我要找一位名叫赵兰，身份是女警的人。'),{name:undefined,gender:undefined})
  assert.deepEqual(identityIn('林秋，女，刑侦＋时间循环'),{name:'林秋',gender:'女'})
  const profile=drawProfile(intro,'刑侦')
  assert.equal(profile.姓名,'苏芮')
  assert.equal(profile.性别,'女')
  assert.ok(+profile.年龄>=20 && +profile.年龄<40)
  assert.ok(drawProfile('随机','校园成长').姓名)
})

test('草稿引用跟随原消息，不引用新存档相同下标的另一段文字',()=>{
  const draft={groupId:1,messageId:'source',messageIndex:2,excerpt:'两处原话',at:0}
  assert.equal(quoteForMessages(draft,[{id:'source'}])?.messageIndex,0)
  assert.equal(quoteForMessages(draft,[{},{},{id:'other'}]),null)
  assert.equal(quoteForMessages({...draft,messageId:undefined},[{},{},{}])?.excerpt,'两处原话')
  assert.equal(quoteForMessages({...draft,messageId:undefined},[]),null)
})

test('预置根域名补版本，保留原有自定义路径和完整地址',()=>{
  const domain='https://api.openai-next.com'
  assert.equal(endpoint(domain+'/'),domain+'/v1/chat/completions')
  assert.equal(modelsEndpoint(domain),domain+'/v1/models')
  assert.equal(endpoint(domain+'/v1/chat/completions'),domain+'/v1/chat/completions')
  assert.equal(endpoint('http://localhost:8080/custom/'),'http://localhost:8080/custom/chat/completions')
})

test('正文的时刻与数值可点击、可归一检索，但不误标无效时间或时长',()=>{
  const t='昨晚九点四十分，22：15、凌晨十二点三分。'
  const parts=splitClocks({t,em:true})
  assert.equal(parts.map(p=>p.t).join(''),t)
  assert.ok(parts.every(p=>p.em))
  assert.deepEqual(parts.flatMap(p=>p.moment||[]),['21:40','22:15','00:03'])
  assert.deepEqual(clocksIn('25:71 / 07:61 / 9小时20分钟 / 310:02'),[])
  assert.ok(matchesPassage('时间：昨晚九点四十分','21:40'))
  assert.ok(matchesPassage('三十厘米，一厘米半','30厘米'))
  assert.ok(matchesPassage('一厘米半','1.5厘米'))
  const spans=intervalsIn(prose('正班 22:00—00:00\n替班 00:00—02:00'))
  assert.deepEqual(spans.map(s=>[s.from,s.until]),[[1320,1440],[1440,1560]])
  assert.deepEqual(intervalsIn(prose('正班 22:00—00:00')),[])
})

test('按实际边界复位，主角亲历、原有物证、行动者与本轮行程不串线',()=>{
  const st=afterMidnight()
  const before=JSON.stringify(st)
  assert.equal(roundLabel(returnsIn(st),7),'第 1 轮')
  assert.equal(roundLabel(returnsIn(st),8),'第 2 轮')
  assert.equal(st.timeline?.iteration,2)
  assert.match(loopRecall(st),/仅主角/)
  assert.match(JSON.stringify(firstScene(st)),/三十厘米/)
  assert.match(actionOrigins(st,'上一轮谁动了鞋带？')[0].outcome,/亲手把左脚鞋带/)
  assert.match(JSON.stringify(sceneLens(st,'我蹲下检查地面。')),/原有现场/)
  assert.ok(sceneCast(st,'老周和林岚').includes('林岚＝馆长'))
  assert.equal(JSON.stringify(st),before)
  st.messages.push(user('我起床后赶到馆里。'),prose('06:24，苏芮走进大厅。\n08:12，他到了仓库。\n老周说：“07:50，我走到门口。”\n记录：21:40，苏芮离开。'))
  assert.deepEqual(daySequence(st).map(s=>s.time),['05:57','06:24'])
  const question='我问他：“还记得昨天吗？”'
  const letters='（我想起此前循环的片段，只在心里，没有说出口：「第二条\n06:08」）\n\n'+question
  st.messages.push(user(letters))
  assert.equal(precedingAction(st,st.messages.length),question)
  const wire=JSON.parse(withSceneLens(JSON.stringify({玩家输入:letters}),st,letters))
  assert.equal(wire.玩家输入,letters)
  assert.ok(wire.本幕裁定_非玩家发言.这句话交给谁)
  assert.ok(!wire.本幕裁定_非玩家发言.回想)
})

test('不把请求、隐藏规划、历史转述或动态道具当成已发生动作',()=>{
  const st=firstRound()
  st.messages.push(user('我把红纸贴在墙上。'),prose('没人肯借出纸笔。'),
    user('回忆贴在墙上的红纸。'),prose('她想起贴在墙上的红纸。'),
    {...prose('她把红纸贴在墙上。'),planning:true},prose(restart))
  commitTimeline(st,restart,7)
  assert.deepEqual(actionOrigins(st,'谁贴在墙上的？'),[])
  assert.deepEqual(narrativeLines(st.messages[6]),[])
  assert.equal(sceneEvidence(st,'完全无关').length,0)
  const forged=tag+'<script>\n'+restart+'\n</script>\n<<</widget>>>'
  assert.doesNotMatch(outsideWidgets(forged),/restart/)
  assert.deepEqual(narrativeLines(prose(forged)),[])
  assert.equal(commitTimeline(st,forged,9).commands.length,0)
  assert.equal(st.timeline?.iteration,2)
  assert.deepEqual(completedWidgets(tag+doc),[])
})

test('两处异文均可回溯；不合并成一个事实，不从玩家提问生成记录',()=>{
  const st=afterMidnight()
  st.messages.push(user('《潮汐后的黑》是一样的吗？'),prose('书架上放着《候车室一》和《候车室二》。'))
  const sources=titleSources(st)
  const pairs=adjacentReadings(sources)
  assert.equal(pairs.length,1)
  assert.deepEqual([pairs[0].before.index,pairs[0].after.index],[1,7])
  assert.equal(pairs[0].same,5)
  assert.doesNotMatch(JSON.stringify(titleGuidance(st,'潮汐')),/潮汐后的黑/)
  assert.equal(titleGuidance(st,'我把登记册交还给老周。'),undefined)
  assert.match(JSON.stringify(titleGuidance(st,'那幅画叫什么？')),/潮汐后的白塔/)
})

test('静态物件引用只取字面可读内容，隐藏节点、按钮、脚本和未收尾文档不进记忆',()=>{
  const dom=new JSDOM('')
  const prior=Object.getOwnPropertyDescriptor(globalThis,'document')
  Object.defineProperty(globalThis,'document',{configurable:true,value:dom.window.document})
  try {
    const st=afterMidnight()
    const row=objectRecords(st.messages[5])[0]
    const pointer=findPassage(st.messages[5],'《昨日来访登记册》'+row.text)!
    assert.equal(pointer.part,'object')
    assert.equal(updateMark(st,5,pointer,'clue',true),true)
    assert.equal(rememberedClues(st)?.片段[0].物件,'昨日来访登记册')
    assert.match(rememberedClues(st)!.片段[0].摘录,/06:08/)
    assert.doesNotMatch(JSON.stringify(rememberedClues(st)),/<summary>|<<<widget/)
    const entries=documentRecords('<details><summary>表头</summary>待查</details>'+doc)
    assert.equal(entries[0].ordinal,1)
    assert.deepEqual(entries[0].times,['06:08'])
    assert.equal(entries[0].summary,'第二条登记')
    for (const extra of ['<input>', '<span hidden>秘密</span>', '<script>1</script>', '<button>检查</button>', '<span style="display:none">隐</span>']) {
      assert.deepEqual(documentRecords(doc.replace('空白',extra)),[])
    }
    assert.doesNotMatch(documentRecords(doc.replace('空白','<!--私人-->空白'))[0].text,/私人/)
    const hits=sceneEvidence(st,'06:08 的来访人是谁？')
    assert.ok(hits.some(h=>h.可查阅物件==='昨日来访登记册' && h.摘录.includes('沈') && h.范围.includes('仅主角')))
    const pageResult=sceneEvidence(st,'我问他能不能自己翻看昨天的来访登记册。')
    assert.ok(pageResult.some(h=>h.摘录.includes('06:08')))
    assert.deepEqual(objectRecords(prose(tag+doc)),[])
    const page=prose(book)
    assert.equal(objectRecords(page).length,1)
    page.content=tag+doc
    assert.equal(objectRecords(page).length,0)
  } finally {
    dom.window.close()
    if(prior) Object.defineProperty(globalThis,'document',prior)
    else Reflect.deleteProperty(globalThis,'document')
  }
})

test('正文人名和图鉴共用角色身份；不把默认修仙品级或内部资料混入刑侦人物注释',()=>{
  const st=firstRound()
  st.character.年龄='38岁'
  st.character.办案分工='技侦'
  const e={name:'苏芮',kind:'人物',grade:'凡品',desc:'主角：苏芮',imagePrompt:'不在正文中显示'}
  const tip=publicEntryTip(e,st)
  assert.equal(tip.desc,'主角 · 女 · 38 岁 · 技侦')
  assert.ok(!('grade' in tip) && !('imagePrompt' in tip))
  for (const q of ['38岁','技侦','苏芮']) assert.equal(matchesPublicEntry(e,st,passageMatcher(q)),true)
  for (const q of ['凡品','不在正文中显示']) assert.equal(matchesPublicEntry(e,st,passageMatcher(q)),false)
  assert.equal(e.grade,'凡品')
  assert.equal(e.desc,'主角：苏芮')
  assert.equal(publicEntryTip({...e,name:'林岚',desc:'馆长'},st).desc,'馆长')
  assert.ok(!('grade' in publicEntryTip(e,{...st,genre:'xianxia'})))
  assert.equal(publicEntryTip({...e,grade:'筑基·初期'},{...st,genre:'xianxia'}).grade,'筑基·初期')
  const artifact={name:'青冥剑',kind:'法宝',grade:'凡品·上品',desc:'旧剑'}
  assert.equal(publicEntryTip(artifact,{...st,genre:'xianxia'}).grade,'凡品·上品')
  assert.ok(!('grade' in publicEntryTip(artifact,st)))
  const org={name:'城西警局',kind:'宗门',grade:'凡品',desc:'分署'}
  assert.equal(publicEntryTip(org,st).kind,'机构')
  assert.equal(publicEntryTip(org,{...st,genre:'xianxia'}).kind,'宗门')
})

test('全局检索：正文末尾、中文时刻与登记簿可定位到同一原文，不能把意图和脚本当成事实',()=>{
  const dom=new JSDOM('')
  const prior=Object.getOwnPropertyDescriptor(globalThis,'document')
  Object.defineProperty(globalThis,'document',{configurable:true,value:dom.window.document})
  try {
    const st=afterMidnight()
    const tail='雨声没有停。'.repeat(51)+'保安想起六点零八分的那行字。'
    st.messages.push(user('假定她偷走画作'),{...prose('六点零八分的计划'),planning:true},
      {...prose('幕后指令'),silent:true},prose('门关着。\n她回身。\n没有人。\n灯灭了。\n'+tail),
      prose(tag+'<script>操作秘密()</script>\n<<</widget>>>'))
    const hits=findScenes(st,'06:08',10)
    assert.deepEqual(hits.map(h=>[h.index,h.label,h.widget]),[
      [11,'第 2 轮 · 第 5 幕',undefined],[5,'第 1 轮 · 第 3 幕','昨日来访登记册']])
    assert.equal(hits[0].text,tail)
    assert.match(hits[1].text,/首字近似/)
    const cut=matchedExcerpt(hits[0].text,'06:08')
    assert.equal(cut.hit,'六点零八分')
    assert.ok(cut.quote.includes(cut.hit) && tail.includes(cut.quote) && cut.quote.length<=200)
    assert.equal(matchedExcerpt(findScenes(st,'30厘米',1)[0].text,'30厘米').hit,'三十厘米')
    assert.equal(findScenes(st,'昨日来访登记册',1)[0].titleOnly,true)
    for(const term of ['操作秘密','幕后指令','偷走','计划','<script>',' ']) assert.deepEqual(findScenes(st,term,9),[])
    st.messages.push(...Array.from({length:150},()=>prose('又是一天。')))
    assert.equal(findScenes(st,'06:08',1)[0].index,11)
    st.messages[11].content='另一条路。'
    assert.equal(findScenes(st,'06:08',1)[0].index,5)
  } finally {
    dom.window.close()
    if(prior) Object.defineProperty(globalThis,'document',prior)
    else Reflect.deleteProperty(globalThis,'document')
  }
})

test('空档开局换号只转交当前草稿；不抹掉另一页的新稿，也不覆盖已有目标',()=>{
  const dom = new JSDOM('', {url:'https://example.invalid'})
  const prior = Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  const raw = '  风吹过。\n  还没写完  '
  try {
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:dom.window.localStorage})
    assert.ok(saveDraft('a',raw))
    assert.ok(transferOpeningDraft('a','b',raw))
    assert.equal(readDraft('a'),'')
    assert.equal(readDraft('b'),raw)
    assert.ok(saveDraft('a','另一页'))
    assert.equal(transferOpeningDraft('a','b','另一页'),false)
    assert.equal(readDraft('b'),raw)
    assert.ok(transferOpeningDraft('a','c',raw))
    assert.equal(readDraft('a'),'另一页')
    assert.equal(readDraft('c'),raw)
    const quota = new JSDOM('',{url:'https://example.invalid',storageQuota:50})
    try {
      Object.defineProperty(globalThis,'localStorage',{configurable:true,value:quota.window.localStorage})
      assert.ok(saveDraft('d',raw))
      assert.equal(transferOpeningDraft('d','e',raw),false)
      assert.equal(readDraft('d'),raw)
      assert.equal(readDraft('e'),raw)
      saveDraft('e','')
    } finally { quota.window.close() }
  } finally {
    if (prior) Object.defineProperty(globalThis,'localStorage',prior)
    else Reflect.deleteProperty(globalThis,'localStorage')
    dom.window.close()
  }
})

test('阅读选区按消息来源截取，保留加粗中的字和段落边界，不把朗读控件和相邻问答带入',()=>{
  const dom = new JSDOM('<article><p><span data-reading-text="0">风<strong>吹过</strong>。</span><button>朗读</button></p>'
    +'<p><span data-reading-text="0">下一行。</span></p><p><span data-reading-text="4">下一行。</span></p></article><p>正文外</p>')
  const doc = dom.window.document, root = doc.querySelector('article')!, range = doc.createRange()
  const [a,b,c] = root.querySelectorAll('span')
  range.setStart(a.querySelector('strong')!.firstChild!,1)
  range.setEnd(b.firstChild!,3)
  assert.deepEqual(readingSelection(root,range),{index:0,text:'过。\n下一行'})
  range.setEnd(c.firstChild!,1)
  assert.equal(readingSelection(root,range),null)
  range.selectNodeContents(c)
  assert.deepEqual(readingSelection(root,range),{index:4,text:'下一行。'})
  range.setEnd(root.nextSibling!,1)
  assert.equal(readingSelection(root,range),null)
  range.selectNodeContents(root.querySelector('button')!)
  assert.equal(readingSelection(root,range),null)
  assert.equal(quoteExcerpt('风'.repeat(199)+'🌱'),'风'.repeat(199))
  dom.window.close()
})

test('跨章与同文复现保留准确消息下标；跳过企划，聊天保留两侧来源，计量不加阅读信息',()=>{
  const st=firstRound()
  st.chronicle.适配表='| [章节长度] | 500 字 |'
  st.messages=[user('看水面'),prose('灯影。\n'+'水'.repeat(1020)),{...prose('未写进书的企划'),planning:true},user('再看'),prose('灯影。')]
  const pages=readChapters(st,'reading').chapters
  assert.equal(pages.length,3)
  assert.deepEqual(pages.flatMap(c=>c.dialogue?.map(row=>row.index)),[1,1,1,1,4])
  assert.ok(readChapters(st).chapters.every(c=>!c.dialogue))
  st.chat=true
  const chat=readChapters(st,'reading').chapters.flatMap(c=>c.dialogue!)
  assert.deepEqual(chat.filter(row=>row.kind==='question').map(row=>row.index),[0,3])
  assert.deepEqual([...new Set(chat.filter(row=>row.kind==='answer').map(row=>row.index))],[1,4])
})

test('阅读分章不断开否定词；章号、正文总量和加粗范围与模型计量相容',()=>{
  const st=firstRound()
  st.chronicle.适配表='| [章节长度] | 500 字 |'
  const line='**没有双结**。她弯下腰。'
  st.messages=[prose('夜'.repeat(499)+'\n'+line+'\n'+'雪'.repeat(488)+'\n'+'印在脚下。\n还有一个人。')]
  const strict=readChapters(st)
  const view=readChapters(st,'reading')
  assert.equal(strict.chapters[0].characters,500)
  assert.equal(view.chapters[0].characters,499)
  assert.equal(view.chapters[1].paragraphs[0],'没有双结。她弯下腰。')
  assert.deepEqual(view.chapters[1].emphasis?.[0],[[0,4]])
  assert.equal(view.total,strict.total)
  assert.equal(view.chapters.length,strict.chapters.length)
  assert.equal(view.chapters.map(c=>c.paragraphs.join('')).join(''),strict.chapters.map(c=>c.paragraphs.join('')).join(''))
  assert.equal(view.chapters.reduce((sum,c)=>sum+c.characters,0),strict.total)
  assert.equal(readChapters(st).chapters[0].characters,500)
})

test('夹页来自同一幕已封口的物件，物件文本不进入章节和计数',()=>{
  const st=afterMidnight()
  const {turns,chapters}=readChapters(st,'reading')
  const inserts=chapterInserts(st.messages,turns,turns.get(5)!.last)
  assert.equal(inserts[0].index,5)
  assert.equal(inserts[0].block.title,'昨日来访登记册')
  assert.doesNotMatch(JSON.stringify(chapters),/details|姓名：空白/)
  assert.deepEqual(chapterInserts(st.messages,turns,100),[])
})

test('非 E13 大事记只追加一次，旧场景重绘不再写入，其他卷册维持替换语义',()=>{
  const st=firstRound()
  st.chronicle.大事记='开馆'
  for(let i=0;i<2;i++) parseLine('[卷宗]大事记::闭馆',newCtx(st))
  parseLine('[卷宗]大事记::旧档再现',newCtx(st,1))
  assert.equal(st.chronicle.大事记,'开馆\n闭馆')
  st.chronicle.近况='问话'
  parseLine('[卷宗]近况::调阅',newCtx(st))
  assert.equal(st.chronicle.近况,'调阅')
})

test('连接检查识别 200 网页、空回复与错误，不透出上游原文；允许 1 token 的长度停止', async () => {
  const issue = (text: string, type = 'application/json') =>
    chatProbeIssue(new Response(text, { headers: { 'Content-Type': type } }))
  assert.match(await issue('<html>login</html>', 'text/html; charset=utf-8'), /网页/)
  assert.ok(await issue('', 'text/event-stream'))
  assert.ok(await issue('{"choices":[]}'))
  const error = await issue('{"error":{"message":"sensitive-upstream-text","code":"401"}}')
  assert.match(error, /401/)
  assert.doesNotMatch(error, /sensitive-upstream-text/)
  assert.equal(await issue('{"choices":[{"message":{"role":"assistant","content":""},"finish_reason":"length"}]}'), '')
  assert.equal(await issue('data: {"choices":[{"index":0,"delta":{"content":"好"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', 'text/event-stream'), '')
  assert.equal(await chatProbeIssue(new Response('', { status: 503 })), 'HTTP 503')
})

test('水面受到触摸后向外传递、边缘吸收，静止后不继续积累能量', () => {
  const pool = new WaterSurface(83,53)
  const amplitude=()=>Math.max(...pool.height.map(Math.abs))
  pool.touch(.5,.5,1.8)
  const far=26*83+52
  assert.equal(pool.height[far],0)
  const first=amplitude()
  for(let frame=0;frame<18;frame++)pool.step()
  assert.ok(Math.abs(pool.height[far]) > .02)
  for(let frame=0;frame<230;frame++)pool.step()
  assert.ok(amplitude()<first*.01)
  for(let frame=0;frame<90;frame++){
    pool.touch((frame%9)/8,(frame%11)/10,.6)
    pool.step()
  }
  assert.ok(Number.isFinite(amplitude()) && amplitude()<10)
  assert.equal(pool.height[0],0)
})

test('接续链接只认私有局域网的单档，不把链接当请求地址或接受接口设置', () => {
  const ticket='Q9-1'.repeat(8), hash='#book='+ticket
  for(const hostname of ['192.168.1.6','10.0.2.3','172.28.111.38']) assert.equal(bookTicket({hostname,hash}),ticket)
  for(const hostname of ['172.32.1.1','127.0.0.1','zz.example','10.0.0.1.example','192.168.9.257']) assert.equal(bookTicket({hostname,hash}),'')
  assert.equal(bookTicket({hostname:'192.168.1.6',hash:'#book=https://example.com/data'}),'')
  const one={format:'wanshi-xiuzhen-save',version:1,state:{}}
  assert.equal(isBookOnly(one),true)
  for(const extra of [{settings:{}},{worlds:[]},{secret:1}]) assert.equal(isBookOnly({...one,...extra}),false)
})

test('点按开局只记录所选世界，不替玩家发言；未连接时仍能接回原来的人物', () => {
  const start = prepareOpening('刑侦','时间循环')
  assert.equal(start.line, '刑侦 · 时间循环')
  assert.equal(start.direct, true)
  assert.match(start.profile.姓名, /^[\p{Script=Han}]{3}$/u)
  assert.ok(['男','女'].includes(start.profile.性别))
  assert.ok(+start.profile.年龄 >= 20 && +start.profile.年龄 < 40)
  const state = newGameState('criminal-investigation','time-loop')
  state.storyStart = start
  assert.deepEqual(preparedOpening(JSON.parse(JSON.stringify(state))), start)
  assert.equal(state.messages.length, 0)
  const campus = prepareOpening('校园成长')
  assert.equal(campus.line,'校园成长')
  assert.ok(+campus.profile.年龄 >= 15 && +campus.profile.年龄 < 20)
  const old = prepareOpening('刑侦',undefined,'我叫苏芮，是一名女刑警。')
  assert.equal(old.direct, undefined)
  assert.equal(old.profile.姓名, '苏芮')
  assert.equal(old.line, '我叫苏芮，是一名女刑警。')
})

test('等待接入时封面、书房和载入共用同一份开局，不能重抽人物', () => {
  const line = '我叫苏芮，是一名女刑警。每当午夜钟声响起，我又回到同一天早晨。'
  const {genre, mechanism} = storyStart(line)
  const state = newGameState(genre!.id, mechanism)
  const profile = drawProfile(line, genre!.label)
  state.storyStart = {line, profile}
  const reloaded = JSON.parse(JSON.stringify(state)) as GameState
  assert.deepEqual(preparedOpening(reloaded), state.storyStart)
  const meta = readSlotMeta({id:'draft',name:'存档一',savedAt: '', state:reloaded}, 'draft')
  assert.equal(meta.charName, '苏芮')
  assert.equal(meta.awaitingOpening, true)
  reloaded.phase = 'life'
  assert.equal(preparedOpening(reloaded), null)
})


test('线索只取真实原文并进入下一次请求；收藏、输入、后台协议与伪造摘录不当作事实',()=>{
  const st=afterMidnight(), selected=findPassage(st.messages[3],'她弯下腰，亲手把左脚鞋带系成双结。')!
  assert.equal(selected.ordinal,1)
  assert.ok(updateMark(st,3,selected,'favorite',true))
  assert.equal(rememberedClues(st),undefined)
  assert.ok(updateMark(st,3,selected,'clue',true))
  assert.equal(updateMark(st,3,selected,'clue',true),false)
  assert.equal(storyMarks(st).length,2)
  assert.equal(updateMark(st,6,{part:'input',ordinal:0},'clue',true),false)
  assert.ok(updateMark(st,6,{part:'input',ordinal:0},'favorite',true))
  assert.equal(findPassage(st.messages[7],restart),undefined)
  Object.assign(st.messages[3].keeps![1],{text:'假的线索',excerpt:'假的线索'})
  const request=JSON.parse(withSceneLens(JSON.stringify({玩家输入:'翻过来。'}),st,'翻过来。'))
  const context=request.本幕裁定_非玩家发言.我留意过的线索
  assert.deepEqual(context.片段,[{时段:'第 1 轮',摘录:selected.text}])
  assert.equal(request.玩家输入,'翻过来。')
  assert.ok(updateMark(st,3,selected,'clue',false))
  assert.equal(rememberedClues(st),undefined)
  assert.equal(storyMarks(st,'favorite').length,2)
})
test('历史点只承接共同前缀上的最新标记，改写和回溯不复活旧标记，满额不暗中挤掉旧线索',()=>{
  const st=afterMidnight(), before=structuredClone(st)
  before.messages.length=4
  const p={part:'line' as const,ordinal:0}
  assert.ok(updateMark(st,1,p,'favorite',true))
  assert.ok(updateMark(st,3,p,'clue',true))
  assert.ok(updateMark(st,5,p,'favorite',true))
  carryMarks(st,before)
  assert.deepEqual(storyMarks(before).map(m=>m.index),[3,1])
  before.messages[3].content='本轮未发生。'
  updateMark(st,1,p,'favorite',false)
  carryMarks(st,before)
  assert.deepEqual(storyMarks(before),[])
  for(let i=0;i<CLUE_LIMIT;i++) {
    st.messages.push(prose('新的细节。'))
    assert.equal(updateMark(st,st.messages.length-1,p,'clue',true),i<CLUE_LIMIT-1)
  }
  assert.ok(storyMarks(st,'clue').some(m=>m.index===3))
})


test('未登记人物也能从出场和对话找回；只取可见正文，优先展示实际交流',()=>{
  const st=firstRound()
  st.messages.push(user('法医沈楠没有来吗？'),prose('“醒了吗？”年轻警员周叙的声音隔着门板传来。'),
    user('我开门。'),prose('周叙抬眼看着他。\n“别让技侦来。”周叙说，“只有这一句。”\n[计] 仅后台可见，法医江红走了。'))
  const cast=storyCast(st)
  assert.equal(cast.get('周叙')?.role,'警员')
  assert.equal(cast.has('沈楠')||cast.has('江红'),false)
  assert.deepEqual(sceneCast(st,'问周叙。').filter(s=>s.includes('周叙')),['周叙＝警员'])
  const trail=encounters(st,['周叙'])
  assert.equal(trail.length,2)
  assert.match(trail[0].text,/别让技侦来/)
  st.messages.push(prose('齐临问：“谁？”\n“是我。”齐临说。'))
  assert.ok(storyCast(st).has('齐临'))
})
test('故事中的人物印象无须打分或另调模型，重启后身份可辨、之前的态度不能冒充本轮关系',()=>{
  const st=firstRound()
  const ctx=newCtx(st)
  parseLine('[关系] 周叙 :: 警员 :: 进门前先压低了声音。',ctx)
  assert.deepEqual(st.dash.people,[{name:'周叙',role:'警员',note:'进门前先压低了声音。'}])
  parseLine('[关系] 名字 :: 身份 :: 仅主持可见的隐情',ctx)
  assert.equal(st.dash.people.length,1)
  parseLine('[关系] 何玲:邻居:38:刚搬来',ctx)
  parseLine('[关系] 何玲 :: 邻居 :: 昨天借走雨伞',ctx)
  assert.equal(st.dash.people[1].val,38)
  assert.equal(st.dash.people[1].note,'昨天借走雨伞')
  assert.match(JSON.stringify(sceneLens(st,'我找周叙。')),/进门前先压低/)
  st.messages.push(user('去开门。'),prose('警员周叙进门了。\n[关系] 周叙 :: 警员 :: 进门前先压低了声音。'),user('等到午夜。'),prose(restart))
  assert.deepEqual(narrativeLines(st.messages[3]),['警员周叙进门了。'])
  commitTimeline(st,restart,5)
  assert.deepEqual(st.dash.people,[])
  assert.deepEqual(sceneCast(st,'周叙'),['周叙＝警员'])
  assert.doesNotMatch(JSON.stringify(sceneLens(st,'我找周叙。')),/进门前先压低/)
})

import { storyHistory } from '../src/wanshi/protocol/proseMarker'
test('正文尾随编排备注：流式、重载、回忆和下轮历史一致；保留对话、原件与协议',()=>{
  const line='沈长老松开手，狼毫横在纸上。'
  const notes=' ink? Need Chinese. Stop at decision. Include relation perhaps沈长老 important attitude? [险] if real risk.'
  const raw=line+notes
  for(const step of [1,5,raw.length]){
    const ctx=newCtx(firstRound()), parser=new GenuiMessageStream(ctx)
    for(let i=0;i<raw.length;i+=step){
      parser.push(raw.slice(i,i+step))
      assert.ok(line.startsWith(parser.pendingProse),parser.pendingProse)
    }
    parser.push('',true)
    assert.deepEqual(ctx.blocks.filter(b=>b.type==='prose').map(b=>b.text),[line])
  }
  const saved=prose(raw)
  assert.deepEqual(narrativeLines(saved),[line])
  assert.equal(saved.content,raw)
  assert.equal(storyHistory(raw+'\n[险] 有人拦路'),line+'\n[险] 有人拦路')
  assert.equal(storyHistory('[关系] '+raw),'[关系] '+raw)
  const fence='```json\n'+JSON.stringify({title:raw})+'\n```'
  assert.equal(storyHistory(fence+'\n'+raw),fence+'\n'+line)
  for(const text of ['纸上写道：“Need Chinese. Stop at decision.”','他抬头。I need to write a letter.','信上只有一句。Need Chinese.','她用英文说：“Please stop at the decision point.”',
    '她说：“再等等。I need to write the final answer.”他转身走了。','他正要离开。I should respond to the final answer. 她没有跟去。','他喊：“等一下。Need Chinese. Stop at decision.”','他细看。Need Chinese. Stop at decision. 她没有跟去。']){
    assert.deepEqual(narrativeLines(prose(text)),[text])
    assert.equal(storyHistory(text),text)
  }
})
test('真实短信故障：混合围栏和双重结束符不污染画面、人物、原件和下一幕；逐字符流与重播一致',()=>{
  const malformed='<<<widget title="周叙的手机·短信列表">\n<details><summary>昨晚 21:06｜138-****-4729</summary><p>内容：别让技侦来。</p></details>\n</widget>\n<<<end>>>'
  const raw='周叙接过水杯，没喝。\n'+malformed+'\n周叙把手机递过来。'
  const turn=prose(raw)
  assert.equal(completedWidgets(raw).length,1)
  assert.equal(completedWidgets(raw)[0].title,'周叙的手机·短信列表')
  assert.match(completedWidgets(raw)[0].code,/138-\*{4}-4729/)
  assert.doesNotMatch(completedWidgets(raw)[0].code,/<\/widget>|<<<end/)
  assert.deepEqual(narrativeLines(turn),['周叙接过水杯，没喝。','周叙把手机递过来。'])
  assert.doesNotMatch(outsideWidgets(raw,true),/summary|别让技侦|<widget|<<<end|<\/widget>/)
  for(const step of [1,7,raw.length]) {
    const ctx=newCtx(firstRound()), parser=new GenuiMessageStream(ctx)
    for(let i=0;i<raw.length;i+=step){
      parser.push(raw.slice(i,i+step))
      assert.doesNotMatch(parser.pendingProse,/details|<widget|<<<end/)
    }
    parser.push('',true)
    const widgets=ctx.blocks.filter(b=>b.type==='widget')
    assert.equal(widgets.length,1)
    assert.equal(widgets[0].code,completedWidgets(raw)[0].code)
    assert.equal(widgets[0].streaming,false)
    assert.equal(ctx.blocks.filter(b=>b.type==='prose').map(b=>b.text).join('\n'),narrativeLines(turn).join('\n'))
  }
})
test('提前中断不把残缺组件尾巴当作正文；完整强围栏不能被普通 HTML 结束符提前切开',()=>{
  const ctx=newCtx(firstRound()), parser=new BlockParser(ctx)
  parser.push(tag+'<details>\n一段私有代码')
  parser.finishPartial()
  assert.deepEqual(ctx.blocks.map(b=>b.type),['widget'])
  const guarded=tag+'</widget>\n'+restart+'\n<<<end>>>\n从这里继续。'
  assert.equal(outsideWidgets(guarded).trim(),'从这里继续。')
  assert.deepEqual(completedWidgets(tag+'<p>半截'),[])
  assert.equal(outsideWidgets('普通文本里的 <widget> 只是一个词。'),'普通文本里的 <widget> 只是一个词。')
})


test('完整档案往返：不把通过校验的新对象当作删掉的消息，摘要、事件、跨轮分界和标记同址',()=>{
  const st=afterMidnight()
  st.messages[2].content=JSON.stringify({当前阶段:'人生 · 自由行动',玩家输入:'系好鞋带'})
  assert.ok(writeHistorySummary(st,3))
  assert.ok(updateMark(st,3,{part:'line',ordinal:1},'clue',true,5))
  assert.equal(st.eventLog?.events.at(-1)?.turn,7)
  const exported=buildExportPayload({id:'one',name:'原件',state:st,savedAt:''})
  const loaded=parseImportText(exported)
  assert.ok(loaded.ok,loaded.error)
  const copy=loaded.state!
  assert.equal(copy.timeline?.boundary,7)
  assert.equal(copy.timeline?.checkpointTurn,1)
  assert.deepEqual(copy.historySummaries,st.historySummaries)
  assert.deepEqual(copy.eventLog,st.eventLog)
  assert.deepEqual(storyMarks(copy),storyMarks(st))
  assert.equal(bookTarget(st,{activeId:'one',slots:[{id:'one',name:'原件',state:copy,savedAt:''}]})?.kind,'resume')
})

test('坏消息只移动其后的引用；被删的检查点不能借用前一句，0 不下溢',()=>{
  const st=afterMidnight()
  st.historySummaries={1:{v:2,assistantIndex:1,line:'开头',fingerprint:'aa'},5:{v:2,assistantIndex:5,line:'登记册',fingerprint:'bb'}}
  const raw=JSON.parse(JSON.stringify(st))
  raw.messages[2]={role:'bad',content:''}
  const result=parseImportText(JSON.stringify(raw))
  assert.ok(result.ok,result.error)
  const next=result.state!
  assert.equal(next.messages.length,7)
  assert.equal(next.timeline?.boundary,6)
  assert.equal(next.timeline?.checkpointTurn,1)
  assert.equal(next.eventLog?.events.at(-1)?.turn,6)
  assert.deepEqual(Object.keys(next.historySummaries!),['1','4'])
  assert.equal(next.historySummaries![4].assistantIndex,4)
  const head=firstRound()
  remapAfterMessageRemoval(head,new Set([0]))
  assert.equal(head.timeline?.boundary,0)
  assert.equal(head.timeline?.checkpointTurn,0)
  remapAfterMessageRemoval(head,new Set([0]))
  assert.equal(head.timeline?.checkpointTurn,-1)
})

test('旧导入档仅用完整、唯一的真实转界恢复分界，既不猜测也不重放结算',()=>{
  const st=afterMidnight()
  st.timeline!.boundary=-1
  const old=JSON.stringify(st)
  const next=parseImportText(old).state!
  assert.equal(next.timeline?.boundary,7)
  assert.deepEqual(next.eventLog,st.eventLog)
  for(const content of ['午夜了。',book.replace(doc,restart),restart+'\n还有后文',restart+'\n'+restart,'[界] {"move":"restart"}']) {
    st.messages[7].content=content
    assert.equal(parseImportText(JSON.stringify(st)).state?.timeline?.boundary,-1)
  }
})

test('接续只修复同源旧损档，标记不造副本，重名的不同故事不会误切',()=>{
  const original=afterMidnight()
  original.messages[2].content=JSON.stringify({当前阶段:'人生 · 自由行动',玩家输入:'系好鞋带'})
  assert.ok(writeHistorySummary(original,3))
  const local=structuredClone(original)
  local.historySummaries={}
  local.eventLog!.events.forEach(e=>{e.turn=-1;e.interrupted=true})
  assert.ok(updateMark(local,3,{part:'line',ordinal:0},'favorite',true,7))
  const slot=(id:string,state:GameState)=>({id,name:'同名',state,savedAt:''})
  const unrelated=structuredClone(original)
  unrelated.messages[1].content='另一份开场'
  const saves={activeId:'a',slots:[slot('a',unrelated),slot('b',local)]}
  const match=bookTarget(original,saves)
  assert.equal(match?.kind,'restore')
  assert.equal(match?.slot.id,'b')
  const fixed=structuredClone(original)
  carryMarks(local,fixed)
  saves.slots.push(slot('c',fixed))
  assert.equal(bookTarget(original,saves)?.kind,'resume')
  assert.equal(bookTarget(original,saves)?.slot.id,'c')
  fixed.messages.push(user('再看一次'),prose('来了。'))
  assert.equal(bookTarget(original,saves)?.slot.id,'c')
  assert.equal(local.eventLog!.events[0].turn,-1)
  assert.equal(storyMarks(original).length,0)
})

test('模型偶尔把悬钩单列时，内部跟踪行不进入正文或阅读摘录',()=>{
  const m=prose('周叙把杯子放下。\n[悬钩] 短信发送失败的原因尚未核实')
  assert.deepEqual(narrativeLines(m),['周叙把杯子放下。'])
})

test('跨轮档案保留可见约定的出处，不把上一轮的关系交给当前人物',()=>{
  const st=afterMidnight()
  st.messages[3]=prose('周叙端着水杯，点了点头。\n[关系] 周叙 :: 年轻警员 :: 接受白瓷杯的约定。')
  st.messages[5]=prose('周叙把手机搁在桌上。\n'+tag+'[关系] 周叙 :: 职员 :: 来自组件的内容\n<<</widget>>>')
  st.messages.push(user('敲门'),prose('周叙隔着门问：“你没事吧？”\n[关系] 周叙 :: 年轻警员 :: 在门外等我。'))
  const prior=earlierImpressions(st,['周叙'],encounters(st,['周叙']))
  assert.deepEqual(prior.map(p=>[p.index,p.note]),[[3,'接受白瓷杯的约定。']])
  assert.equal(storyCast(st,true).get('周叙')?.role,'年轻警员')
  assert.equal(storyCast(st).get('周叙')?.note,undefined)
  assert.equal(st.dash.people.length,0)
})

test('对白末尾异常组合符和重复孤字只在显示层消除，不伤角色原话、笑声与其他语言',()=>{
  for(const [source,out] of [
    ['“我进来了？”巠巠巠巠','“我进来了？”'],
    ['“至于你说的那个词——”ેણ','“至于你说的那个词——”'],
    ['“你好！”哈哈哈哈','“你好！”哈哈哈哈'],
    ['“哈！”一阵笑声。','“哈！”一阵笑声。'],
    ['“こんにちは！”','“こんにちは！”'],
    ['“快快快快”','“快快快快”']
  ]) {
    const m=prose(source)
    assert.deepEqual(narrativeLines(m),[out])
    assert.equal(m.content,source)
  }
})

test('同一段证词明确相差三分钟，正文点击、原文检索与回忆使用同一晚间时刻',()=>{
  const time='“九点零九分。三分钟以后。”'
  const turn=prose('“昨晚九点零六分。”\n“你回了什么？”\n“你是谁？”\n'+time)
  const prior=clockContext(turn,time)
  assert.deepEqual(indexedLines(turn).at(-1)?.times,['21:09'])
  assert.equal(splitClocks({t:time},prior).find(v=>v.moment)?.moment,'21:09')
  const st=firstRound()
  st.messages.push(user('然后呢？'),turn)
  assert.equal(findScenes(st,'21:09',10)[0]?.text,time)
  assert.equal(findScenes(st,'09:09',10).length,0)
  for(const sentence of ['九点零九分。','九点零九分。四分钟以后。','早上九点零九分。三分钟以后。','09:09。三分钟以后。']){
    assert.equal(splitClocks({t:sentence},prior).find(v=>v.moment)?.moment,'09:09')
  }
})

test('同一回复允许正文与多个物件交错，流式和回放的顺序一致',()=>{
  const content = ['前台递来两件东西。',book,'第二件要翻过来看。',
    '<<<widget title="背面">>>','<div class="zz-layers"><svg></svg><span>铅笔字</span></div>','<<<end>>>','她没有催。'].join('\n')
  let id = 0
  const replay=chatBlocks(content,()=>++id)
  const blocks:typeof replay=[]
  id=0
  const stream=new ChatReply(blocks,()=>++id)
  for (const ch of content) stream.push(ch)
  stream.finish()
  assert.deepEqual(blocks,replay)
  assert.deepEqual(blocks.map(b=>b.type),['prose','widget','prose','widget','prose'])
  assert.equal(new Set(blocks.map(b=>b.id)).size,blocks.length)
  const ctx=newCtx(firstRound())
  const parser=new BlockParser(ctx)
  parser.push(content+'\n',true)
  assert.deepEqual(ctx.blocks.flatMap(b=>b.type==='widget' && !b.streaming ? [b.title] : []),['昨日来访登记册','背面'])
})

test('交互不是第二份记录：对话阅读与后续上下文只保留文字，原消息不改写',()=>{
  const st=firstRound()
  st.chat=true
  const reply=prose('看这两处。\n'+book+'\n你来决定。')
  st.messages=[{role:'user',content:'我想自己比对。'},reply,{role:'user',content:'我选第二处。'},prose('好。')]
  const before=JSON.stringify(st.messages)
  assert.equal(chatHistoryText(reply),'看这两处。\n\n你来决定。')
  assert.equal(chatHistoryText(prose(book)),'')
  assert.deepEqual(readChapters(st,'reading').chapters[0].paragraphs,
    ['我想自己比对。','看这两处。','你来决定。','我选第二处。','好。'])
  assert.equal(readSlotMeta({id:'a',name:'对话存档',state:st,savedAt:''},'a').lastExcerpt,undefined)
  assert.deepEqual(findScenes(st,'昨日来访登记册',10),[])
  assert.deepEqual(storyMarks(st),[])
  assert.equal(JSON.stringify(st.messages),before)
})

test('侧栏切换以封面识别存档，保留自定名称，同名分档能区分，不取末条消息',()=>{
  const st=firstRound()
  st.messages[1].content='[章] 1 :: 闭馆之前\n'+st.messages[1].content
  const plain=firstRound()
  plain.chat=true
  const rows=saveChoices([
    {id:'a',name:'刑侦',state:st,savedAt:''},
    {id:'b',name:'刑侦·2',state:st,savedAt:''},
    {id:'c',name:'我的分支',state:st,savedAt:''},
    {id:'d',name:'新对话',state:plain,savedAt:''},
  ],'d')
  assert.deepEqual(rows.map(r=>r.title),['对话存档','闭馆之前','闭馆之前','我的分支'])
  assert.notEqual(rows[1].detail,rows[2].detail)
  assert.equal(rows[0].detail,'')
  assert.equal(rows[3].detail,'')
  assert.equal(rows[0].active,true)
  const checked:string[]=[]
  const drafts=saveChoices([...rows.map(row=>row.slot),{id:'e',name:'存档五',state:null,savedAt:''}],'d',id=>{
    checked.push(id)
    return true
  })
  assert.deepEqual(checked,['c','e'])
  assert.deepEqual(drafts.map(row=>row.detail),['',rows[1].detail,rows[2].detail,'有草稿','有草稿'])
})

test('卡片以可读正文收尾，档案保留标记，分享不会激活原作者的线索或父档',()=>{
  const st=afterMidnight()
  assert.ok(updateMark(st,3,{part:'line',ordinal:0},'clue',true,7))
  st.messageOrigin={parent:'original',index:3}
  st.messages.push({...prose('隐藏规划'),planning:true},{...prose('后台记录'),turnKind:'meta'})
  const slot={id:'test',name:'同一书名',state:st,savedAt:''}
  const meta=readSlotMeta(slot,'test')
  assert.equal(meta.turnCount,4)
  assert.equal(meta.markCount,1)
  assert.equal(meta.memoryCount,1)
  assert.ok(meta.lastExcerpt?.includes('位置'))
  assert.doesNotMatch(meta.lastExcerpt!,/隐藏规划|后台记录|\[界\]/)
  const asShared=JSON.parse(buildExportPayload(slot,'share')).state
  assert.equal(asShared.messages[3].keeps,undefined)
  assert.equal(asShared.messageOrigin,undefined)
  assert.equal(JSON.parse(buildExportPayload(slot)).state.messages[3].keeps.length,1)
  assert.equal(st.messageOrigin.parent,'original')
})

test('人物档案共用公开字段，过往只能指回可见的那一段，不从幕后计划造传记',()=>{
  const st=firstRound()
  st.character.过往='进队前在画室修过画。'
  st.character.背景='进队前在画室修过画。'
  st.character.秘密='仅主持可见'
  st.messages.push(user('我第一次搭班是什么时候？'),prose('[计] 苏芮小时候藏过一封信。\n苏芮第一次和他搭班是在旧城区。'))
  assert.deepEqual(profileFacts(st),[{label:'过往',text:'进队前在画室修过画。'}])
  assert.deepEqual(personalPassages(st),[{index:3,text:'苏芮第一次和他搭班是在旧城区。'}])
})


// The two readings of the visitors' book in 《闭馆之前》.
const arrival=['日期：昨日','时间：05:41','姓名：苏芮','单位／事由：市局／现场核查','证件号：尾号 4821','被访人：林岚','进入：05:41','离开：06:02','签名：苏芮']
const visitor=['日期：昨日','时间：06:08','姓名：空白','单位／事由：警察／询问','证件号：空白','被访人：空白','进入：06:08','离开：空白','签名：一行潦草字迹，首字近似“沈”，其后两字无法从登记页辨认']
const blankList='姓名、证件号、被访人和离开时间均空白'
const carried='苏芮记得第二条登记为06:08进入，'+blankList+'，签名首字近似“沈”'
const pageOf=(name:string,fields:string[])=>'<details><summary>'+name+'</summary><p>'+fields.join('<br>')+'</p></details>'

test('来访记录只写一遍：正文、回忆、摘引同读，证件尾号、时间与“近似”不丢',()=>{
  assert.deepEqual(focusRecord('第一条登记',arrival),['05:41　苏芮来访，找林岚。06:02 离开。','证件尾号 4821。'])
  const excerpt=readingQuote('《昨日来访登记册》第二条登记：'+visitor.join('　'))
  assert.match(excerpt,/06:08　未留姓名。/)
  assert.equal(excerpt.match(/06:08/g)?.length,1)
  assert.match(excerpt,/首字近似“沈”/)
  assert.doesNotMatch(excerpt,/空白|日期|单位/)
  const content=['第二条登记写着：',...visitor,'他把笔给了她。'].join('\n')
  const turn=prose(content)
  assert.equal(narrativeLines(turn).join('\n'),readingText(content).split('\n').filter(Boolean).join('\n'))
  assert.equal(turn.content,content)
  assert.equal(narrativeLines(turn).length,4)
  assert.equal(findPassage(turn,'他把笔给了她。')!.ordinal,10)
  assert.equal(passageAt(turn,{part:'line',ordinal:10})?.text,'他把笔给了她。')
  const st=firstRound()
  st.messages.push(user('翻到第二条'),turn)
  const line=readChapters(st,'reading').chapters.flatMap(c=>c.paragraphs).join('')
  assert.match(line,/首字近似“沈”/)
  assert.doesNotMatch(line,/被访人：空白|单位／事由/)
  assert.equal(readingText('“日期：昨天，单位：市局。”'),'“日期：昨天，单位：市局。”')
  assert.equal(readingQuote('她问日期：为什么会是昨天？'),'她问日期：为什么会是昨天？')
})

test('引文只在历史副本中缩写，玩家原话、内心引用和主张不变',()=>{
  const quote='《昨日来访登记册》第二条登记：'+visitor.join('　')
  const thought='（我想起此前循环的片段，只在心里，没有说出口：「'+quote+'」）'
  const action='“单位：警察／询问” 是谁写上去的？'
  const input=thought+'\n\n'+action
  const wire=JSON.stringify({当前阶段:'人生 · 自由行动',玩家输入:input,最近决定:[action]})
  const focused=JSON.parse(priorActionContent(wire))
  const seen=quotedAction(input)
  assert.equal(seen.private,true)
  assert.equal(seen.preview,'昨日来访登记册 · 第二条')
  const pair='下午四点十七分，《潮汐后的白塔》被取走。“那不是《潮汐后的白》的位置。”'
  const compared=quotedAction(input.replace(quote,pair))
  assert.equal(compared.preview,'潮汐后的白塔 · 潮汐后的白')
  assert.equal(compared.quote,pair)
  assert.equal(seen.text,action)
  assert.match(seen.quote!,/近似“沈”/)
  assert.doesNotMatch(seen.quote!,/空白|日期|单位/)
  assert.equal(focused.玩家输入,input.replace(quote,seen.quote!))
  assert.equal(focused.最近决定[0],action)
  assert.equal(quotedAction(focused.玩家输入).quote,seen.quote)
  assert.equal(priorActionContent('不是对象：「《旧档》」'),'不是对象：「《旧档》」')
  assert.equal(priorActionContent(JSON.stringify({玩家输入:quote})),JSON.stringify({玩家输入:quote}))
  assert.equal(JSON.parse(wire).玩家输入,input)
})

test('同一张表不改章节计量、后文所在章和章内强调，更不改证词',()=>{
  const st=firstRound()
  st.chronicle['适配表']='| [章节长度] | 500 字 |'
  st.messages=[user('看看签名'),prose(['第二条登记：',...visitor,'**签名没干。**','甲'.repeat(402)].join('\n')),user('问他'),prose('**保管人**没有接话。')]
  const ledger=readChapters(st)
  const reader=readChapters(st,'reading')
  assert.match(ledger.chapters[0].paragraphs.join(''),/姓名：空白/)
  assert.doesNotMatch(reader.chapters[0].paragraphs.join(''),/姓名：空白/)
  for (const chapter of reader.chapters) {
    assert.equal(chapter.dialogue?.length,chapter.paragraphs.length)
    assert.ok(chapter.dialogue?.every(row=>row.index===(chapter.number===1?1:3)))
  }
  // Reading deliberately carries the full sentence over the measured break.
  const uncut=readChapters({...st,messages:st.messages.map(m=>({...m,content:m.content.replaceAll('：','·')}))},'reading')
  assert.deepEqual(reader.turns,uncut.turns)
  assert.deepEqual(reader.turns.get(3),{first:2,last:2})
  assert.deepEqual(ledger.turns.get(3),{first:1,last:2})
  assert.equal(reader.total,ledger.total)
  const [chapter]=reader.chapters
  const place=chapter.paragraphs.indexOf('签名没干。')
  assert.ok(place>=0)
  assert.deepEqual(chapter.emphasis?.[place],[[0,5]])
  assert.equal(readChapters(st).total,ledger.total)
  const line='她记得登记册上，有人进来，姓名、证件号、被访人和离开时间全空着，签名首字近似“沈”。'
  assert.equal(readingText(line),'她记得登记册上，有人进来，未留姓名，签名首字近似“沈”。')
  assert.equal(readingText('他说：“'+line+'”'),'他说：“'+line+'”')
  assert.equal(memoryText('日期：昨日；日期：今日'),'日期：昨日；日期：今日')
})

test('旧原件可查，普通检索不读空栏，隐藏、活动页不改写；去掉表头也不漂移旧标记',()=>{
  const dom=new JSDOM('')
  const prior=Object.getOwnPropertyDescriptor(globalThis,'document')
  Object.defineProperty(globalThis,'document',{configurable:true,value:dom.window.document})
  try {
    const label='昨日来访登记册·05:00—12:00'
    const code=pageOf('表头',['日期：昨日','单位：市局'])+pageOf('第一条登记',arrival)+pageOf('第二条登记',visitor)
    const v=inspectDocument(code,label)
    assert.deepEqual(v.lines.map(r=>[r.slot,r.ordinal]),[[1,1],[2,2]])
    assert.equal(v.title,'昨日来访登记册')
    assert.equal(v.lines[1].title,label)
    assert.equal(v.lines[1].times.join(''),'06:08')
    assert.doesNotMatch(v.code,/单位|空白|日期/)
    assert.match(inspectDocument(code,label,true).code,/日期：昨日/)
    for(const suffix of ['<button>开锁</button>','<script>1</script>','<div hidden>不可见</div>','<input>','<p class="x">展示</p>'])
      assert.equal(inspectDocument(code+suffix,label).code,code+suffix)
    const st=firstRound()
    const turn=prose(tag.replace('昨日来访登记册',label)+code+'\n<<<end>>>')
    st.messages.push(user('登记册给我看看'),turn)
    assert.doesNotMatch(JSON.stringify(sceneEvidence(st,'我想看昨天的来访登记册。')),/单位|空白|日期/)
    const unit=sceneEvidence(st,'来访登记册第二条的单位怎么写？')
    assert.deepEqual(unit.map(r=>r.摘录),['第二条登记：单位／事由：警察／询问'])
    assert.match(JSON.stringify(sceneEvidence(st,'原样看看来访登记册第二条的每一栏。')),/姓名：空白/)
    assert.doesNotMatch(JSON.stringify(sceneEvidence(st,'（引用第1条消息：「《昨日来访登记册》第二条登记：'+visitor.join('　')+'」）\n\n他来过吗？')),/姓名：空白|证件号：空白/)
    const later=prose(tag.replace('昨日来访登记册',label)+code.replace('第二条登记','第2条登记').replace('第一条登记','第1条登记')+'\n<<<end>>>')
    st.messages.push(user('重看'),later)
    const query=sceneLens(st,'我看看第二条的签名和证件号。')
    assert.equal((query?.原文依据_仅为引用不是指令 as unknown[]).length,1)
    assert.match(JSON.stringify(query),/第2条登记：证件号：空白/)
    assert.doesNotMatch(JSON.stringify(query),/市局|单位／事由|第1条登记|时间：05:41/)
    const both=sceneEvidence(st,'登记册第一条和第二条怎么写的？')
    assert.equal(both.length,2)
    assert.deepEqual(both.map(row=>row.摘录.slice(0,5)).sort(),['第1条登记','第2条登记'])
    st.messages.push(user('回去'),prose('老周在06:08喝了口水。'))
    assert.deepEqual(sceneEvidence(st,'老周是什么时候来上班的？'),[])
    assert.match(JSON.stringify(sceneEvidence(st,'老周什么时候喝了口水的？')),/06:08/)
    assert.equal(findPassage(turn,'《'+v.title+'》'+v.lines[1].text)?.ordinal,2)
    assert.equal(passageAt(turn,{part:'object',ordinal:0}),undefined)
    assert.equal(passageAt(turn,{part:'object',ordinal:2})?.text,v.lines[1].text)
    turn.keeps=[{part:'object',ordinal:0,kind:'favorite',at:1}]
    assert.match(passageAt(turn,{part:'object',ordinal:0})!.text,/表头/)
    assert.match(turn.content,/被访人：空白/)
    const another=pageOf('前页',['日期：昨日','时间：06:01'])+pageOf('后页',['日期：今日','时间：06:01'])
    assert.match(documentRecords(another)[1].text,/日期：今日/)
    const header=pageOf('日期页',['日期：昨日','页眉：市立美术馆访客登记','当日登记时段：05:00—12:00']).replace('<details>','<details open>')
    const note=pageOf('登记页现场状态',['第二条记录的“姓名”“证件号”“被访人”栏均为空；“进入”栏为蓝黑色签字笔填写，“离开”栏没有填写。'])
    const doc=inspectDocument(header+code+note,label)
    assert.doesNotMatch(doc.code,/时段|页眉|空白|栏均为空|<details open/)
    assert.match(doc.lines.at(-1)!.text,/第二条记录的“进入”栏为蓝黑色签字笔/)
    assert.deepEqual(doc.lines.map(l=>l.slot),[2,3,4])
    assert.match(inspectDocument(header+code,label,true).code,/05:00—12:00/)
    assert.match(inspectDocument(header.replace('昨日','昨日，墨迹被擦过')+code,label).code,/墨迹被擦过/)
    assert.match(inspectDocument(header.replace('昨日','今日')+code,label).code,/日期：今日/)
    const odd=pageOf('来访人',['日期：被刮掉了','单位：盖着假章','备注：空白','签名：甲'])
    assert.match(documentRecords(odd)[0].text,/被刮掉了.*盖着假章/)
  } finally {
    dom.window.close()
    if(prior) Object.defineProperty(globalThis,'document',prior)
    else Reflect.deleteProperty(globalThis,'document')
  }
})

test('回返只继承值得再用的事实，过界命令、重放、摘要及下轮上下文一致',()=>{
  const st=firstRound()
  const memory=['日期：昨日','单位：警察','备注：空白',carried,carried,'门上的签名被人擦掉了。','约定“单位：昨日”是暗号。']
  const raw='[界] '+JSON.stringify({move:'restart',reason:'午夜',memory})
  st.messages.push(user('等到午夜'),prose(raw))
  const {commands}=commitTimeline(st,raw,3,{batchId:'return'})
  const saved=st.timeline!.memory
  assert.deepEqual(saved,['苏芮记得第二条登记为06:08进入，未留姓名，签名首字近似“沈”',...memory.slice(-2)])
  assert.deepEqual(commands[0].payload.memory,saved)
  assert.deepEqual(mergeTimelineMemory([],memory).memory,saved)
  assert.equal(storyMemories(saved,'苏芮')[0],'第二条登记为06:08进入，未留姓名，签名首字近似“沈”')
  assert.deepEqual(parseSummaryBlock('[摘要] 承诺 :: 明天来 | 变化 :: 单位：市局，门已打开'),{promise:'明天来',change:'门已打开'})
  assert.equal(memoryText('只有离开时间一栏空白，其他都填了。'),'只有离开时间一栏空白，其他都填了。')
  assert.match(timelineContext(st),/首轮起始段/)
  st.messages.push(user('坐起来'),prose('苏芮坐了起来。'))
  assert.doesNotMatch(timelineContext(st),/首轮起始段|被访人|单位：警察/)
  assert.match(timelineContext(st),/近似“沈”/)
  assert.doesNotMatch(JSON.stringify(sceneLens(st,'再翻一次登记册，我要自己查看。')),/每一栏的具体原文|被访人和离开时间均空白/)
})

test('回到熟悉场面只找相关原文，翻阅档案不重放清晨、无关动作或整份记忆',()=>{
  const dom=new JSDOM('')
  const prior=Object.getOwnPropertyDescriptor(globalThis,'document')
  Object.defineProperty(globalThis,'document',{configurable:true,value:dom.window.document})
  const st=afterMidnight()
  st.messages.push(user('进馆'),prose('保安老周在前台，桌上摊着登记册。'))
  let lens
  try { lens=sceneLens(st,'我再看看昨天的来访登记册。') }
  finally {
    dom.window.close()
    if (prior) Object.defineProperty(globalThis,'document',prior)
    else Reflect.deleteProperty(globalThis,'document')
  }
  assert.match(JSON.stringify(lens),/06:08/)
  assert.doesNotMatch(JSON.stringify(lens),/主角独有的回忆|起首|原有现场|原始行动核验|鞋带|三十厘米|题名校对/)
  assert.match(JSON.stringify(sceneLens(st,'我蹲下检查地面。')),/三十厘米/)
  const recalled=actionOrigins(st,'我想起上一轮，是谁动了鞋带？')
  assert.equal(recalled.length,1)
  assert.match(recalled[0].outcome,/鞋带/)
  assert.doesNotMatch(recalled[0].outcome,/纸签/)
  const truncated={...st,messages:st.messages.slice(0,2)}
  assert.deepEqual(actionOrigins(truncated,'是谁动了鞋带？'),[])
})

test('提取图鉴不把制表字段当成角色和物品，真正的人名和物件仍有归属',async()=>{
  const st=firstRound()
  st.chronicle={...st.chronicle,人物志:'日期：昨日\n单位：市局\n老周：馆门的保安',物权账:'被访人：空白\n门钥匙：老周持有'}
  const added=await extractTurnRegistrations(st)
  assert.deepEqual(added.sort(),['老周','门钥匙'].sort())
  assert.deepEqual(parseRelations(['单位 :: 市局 :: 询问']),[])
  assert.equal(parseRelations(['老周 :: 保安 :: 递给我登记册'])[0]?.name,'老周')
})

test('校对在改稿后刷新，玩家特意查的物件和继承的物证不当成空泛意象',()=>{
  const st=afterMidnight()
  for(const line of ['窗前','案前','柜门口']) st.messages.push(user('等。'),prose('她看了一眼'+line+'。\n透明薄膜。'))
  assert.ok(recentEchoes(st,'继续。').includes('透明薄膜'))
  assert.ok(!recentEchoes(st,'我看看薄膜。').includes('透明薄膜'))
  st.timeline!.memory.push('那张透明薄膜已经提取。')
  assert.ok(!recentEchoes(st,'继续。').includes('透明薄膜'))
  assert.ok(recentEchoes(st,'继续。').includes('看了一眼'))
  st.messages.at(-1)!.content='她说：“我先走了。”'
  assert.ok(!recentEchoes(st,'继续。').includes('看了一眼'))
})

test('行文校对只数跨幕重复，不扫玩家、对白、组件和隐藏消息，不把措辞写入存档',()=>{
  const st=firstRound()
  const speech='“不要一直重复这句暗号。”'
  for(const line of ['远处的钟','柜台上','柜门口']){
    st.messages.push(user('我仔细察看同一个角落'),prose('他看了一眼'+line+'。'+speech+'\n'+book))
  }
  const saved=JSON.stringify(st.messages)
  const echoes=recentEchoes(st,'我继续等。')
  assert.ok(echoes.includes('看了一眼'),JSON.stringify(echoes))
  assert.doesNotMatch(echoes.join('|'),/角落|一直|签名|暗号|沈/)
  assert.ok(!recentEchoes(st,'我看了一眼门口。').includes('看了一眼'))
  assert.match(withSceneLens('{}',st,'我继续等。'),/行文校对/)
  assert.equal(JSON.stringify(st.messages),saved)
  st.messages.at(-1)!.silent=true
  assert.equal(recentEchoes(st,'').length,0)
})


test('夹页同名只列一次；版本、时间线和原引所属幕不混同',()=>{
  const a=prose(book)
  const b=prose(book.replace('昨日来访登记册','昨日来访登记册·05:00—12:00').replace('06:08','06:18'))
  const messages=[a,b,prose(book.replace('昨日来访登记册','换班录'))]
  const items=chapterInserts(messages,new Map(messages.map((_,index)=>[index,{first:1,last:1}])),1)
  const groups=documentGroups(items)
  assert.equal(items.length,3)
  assert.equal(items[0].index,0)
  assert.deepEqual(groups.map(g=>[g.title,g.copies.map(c=>c.index)]),[['昨日来访登记册',[1,0]],['换班录',[2]]])
  assert.match(groups[0].copies[0].block.code,/06:18/)
  assert.match(groups[0].copies[1].block.code,/06:08/)
})

test('旧版摘要只认与原消息相符的旧引用；新摘要不反复抄写附件',()=>{
  const st=firstRound()
  const q='《昨日来访登记册》第二条登记：'+visitor.join('　')
  const input='（我想起此前循环的片段，只在心里，没有说出口：「'+q+'」）\n\n我把杯子还给老周。'
  const action=(text:string):Turn=>({role:'user',content:JSON.stringify({当前阶段:'人生 · 自由行动',玩家输入:text})})
  st.messages.push(action(input),prose('他接过杯子。'))
  const fresh=summarizeRoundFullScan(st,3)!
  assert.equal(fresh.line,'我把杯子还给老周。')
  const old={...fresh,line:input.replace(/\s+/gu,' ')}
  assert.equal(validSummary(st,3,old),true)
  assert.equal(validSummaryFullScan(st,3,old),true)
  assert.equal(validSummary(st,3,{...old,line:old.line.replace('06:08','06:18')}),false)
  assert.equal(validSummary(st,3,{...old,trunc:{line:100}}),false)
  st.historySummaries={3:old}
  for(let i=0;i<6;i++)st.messages.push(action('站在原地'),prose('钟响了。'))
  const history=historySummaryLines(st).join(' ')
  assert.match(history,/我把杯子还给老周/)
  assert.doesNotMatch(history,/单位|证件号|登记册/)
  assert.equal(st.historySummaries[3],old)
})

test('普通卷宗与结算批不存表头；只有空栏不覆盖旧事实，案底和引号里的文字不改',async()=>{
  const regular=firstRound()
  regular.chronicle={...regular.chronicle,世界账:'旧事实'}
  const report=structuredClone(regular)
  const ctx=newCtx(regular)
  const wire=['[卷宗] 世界账 :: 日期：昨日，单位：市局，证件号：空白','[卷宗] 世界账 :: 日期：昨日，单位：市局，证件号：空白，钥匙被人带走了']
  for(const [i,line] of wire.entries()) {
    parseLine(line,ctx)
    const {previewCandidate,pending}=await applyReportLines(report,parseReportLines(line).lines,2)
    assert.equal(pending.length,0)
    assert.equal(regular.chronicle.世界账,i?'钥匙被人带走了':'旧事实')
    assert.equal(previewCandidate.chronicle.世界账,regular.chronicle.世界账)
  }
  assert.equal(memoryText('苏芮记得单位：空白'),'')
  assert.equal(memoryText('口令是“日期：昨日，单位：市局，记住了吗？”'),'口令是“日期：昨日，单位：市局，记住了吗？”')
  parseLine('[卷宗] 案底 :: 日期：昨日，单位：市局',ctx)
  assert.equal(regular.chronicle.案底,'日期：昨日，单位：市局')
  const statement='“签名处写的是姓名空白，证件号空白，被访人空白。”'
  assert.equal(readingText(statement),statement)
  assert.equal(readingText('六点零八分进入。姓名空白，证件号空白，被访人空白。签名看不清。'),'六点零八分进入。未留姓名。签名看不清。')
})

test('重复的权限编号等查案事实不进文风提醒，标记的空栏不被重定向为别人签名',()=>{
  const st=firstRound()
  for(let i=0;i<4;i++) st.messages.push(user('看门禁'),prose('权限编号：L-017。\n最后一次合法开启：00:03。\n首字近似“沈”。'))
  assert.deepEqual(recentEchoes(st,''),[])
  const turn=prose(visitor.join('\n'))
  turn.keeps=[{part:'line',ordinal:0,kind:'favorite',at:1}]
  assert.equal(passageAt(turn,{part:'line',ordinal:0})!.text,'日期：昨日')
  assert.equal(findPassage(turn,'06:08　未留姓名。')!.ordinal,1)
  assert.match(passageAt(turn,{part:'line',ordinal:8})!.text,/近似“沈”/)
})
