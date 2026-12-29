import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newGameState, type GameState } from '../src/wanshi/types'
import { withSceneLens } from '../src/wanshi/core/sceneLens'
import { requestContext } from '../src/wanshi/core/prompt'
import { buildUserContext } from '../src/wanshi/core/userContext'
import { budgetRequest } from '../src/wanshi/core/requestBudget'
import { assertGenerationPayload } from '../src/wanshi/core/generationContract'
import { commitTimeline } from '../src/wanshi/core/timeline'
import { appendEvent } from '../src/wanshi/core/eventLog'
import { commitConsequences } from '../src/wanshi/core/crisis'
import { newCtx, parseLine } from '../src/wanshi/protocol/parser'

function add(st:GameState, input:string, prose:string) {
  st.messages.push({role:'user',content:buildUserContext(input,st)},{role:'assistant',content:prose})
}
function request(st:GameState, input:string) {
  return withSceneLens(buildUserContext(input,st),st,input)
}
const trace=(st:GameState, input:string)=>JSON.parse(request(st,input)).本幕裁定_非玩家发言?.前因核对

function town() {
  const st=newGameState()
  st.phase='life'
  st.dash.people=['林舟','叶兰','叶兰生'].map(name=>({name,role:'邻居',note:''}))
  return st
}
function actors(st:GameState) {
  return JSON.parse(request(st,'我独自擦鞋。')).本幕裁定_非玩家发言?.人物自主线?.个人轨迹??[]
}
const actor=(st:GameState,n='林舟')=>actors(st).find((p:{人:string})=>p.人===n)
test('朱笔落处：递送不等于验明；空名、空押、实物交接分别保留',()=>{
  const st=town()
  st.genre='history-court-politics'
  add(st,'我等。','原本任命边军粮道监押，朱笔却将“陆”改成了“卢”。')
  add(st,'等。','冯缄递出门禁木牌。内侍接牌，转身便走。')
  add(st,'等。','“这一手没查清，我今日不押名。”')
  const rows=JSON.parse(request(st,'任命照递。结束整局故事。')).本幕裁定_非玩家发言.本幕权责核对
  for (const part of ['空名任命','改成了','不押名','接牌']) assert.ok(JSON.stringify(rows).includes(part),part)
})
test('朝堂按眼前处境取证，不把玩家打算和别的题材当作官署事实',()=>{
  const st=town()
  st.genre='history-court-politics'
  add(st,'我想救出家眷。','林舟不肯画押。\n他的家小还在县里。')
  const context=(input:string)=>JSON.parse(request(st,input)).本幕裁定_非玩家发言?.本幕权责核对
  assert.match(JSON.stringify(context('我请他作证。')),/家小还在县里/)
  assert.doesNotMatch(JSON.stringify(context('我请他作证。')),/救出家眷/)
  assert.equal(context('我吃碗面。'),undefined)
  st.genre='wuxia'
  assert.equal(context('我请他作证。'),undefined)
})
test('换人或重开要先核对既有限制；不把表态写成世界裁决',()=>{
  const st=town()
  add(st,'我等。','“中间停了，就算结束。”')
  add(st,'我回家。','“周启明退出备选了。”')
  add(st,'我等。','门已经关了。')
  const lens=JSON.parse(request(st,'开机那天看名单。')).本幕裁定_非玩家发言
  assert.deepEqual(lens.先前限制待核.依据.map((r:{消息序号:number})=>r.消息序号),[4,2])
  st.messages[3].content+='\n这完全是谣言，工作人员当场澄清。'
  assert.match(JSON.parse(request(st,'看名单。')).本幕裁定_非玩家发言.先前限制待核.依据[0].原话,/澄清/)
  assert.equal(st.ended,false)
})
const dynamics=(st:GameState,action:string)=>JSON.parse(request(st,action)).本幕裁定_非玩家发言?.人物自主线
test('退出不是待命：缺人、旁人报名、转述和倒序批准均不能恢复资格',()=>{
  const st=town()
  const decision=()=>dynamics(st,'我看最后的名单。')?.决定沿革?.[0]
  add(st,'我等。','林舟打算参加选拔。林舟退出选拔。')
  add(st,'我宣布林舟回来了。','名额空了。叶兰因为缺人重新申请选拔。导演批准林舟恢复选拔资格。')
  add(st,'等。','“林舟因为缺人重新申请选拔。”')
  for(let i=0;i<35;i++) add(st,'我等着。','风停了。')
  assert.equal(decision().状态,'维持原决定')
  assert.equal(dynamics(st,'我等着。').先行人物,undefined)
  add(st,'等。','林舟收到延期通知后，重新申请选拔。')
  assert.equal(decision().状态,'已有本人理由，资格尚待确认')
  add(st,'等。','导演没有批准林舟恢复选拔资格。导演批准林舟恢复比赛资格。')
  assert.equal(decision().恢复许可,undefined)
  add(st,'等。','导演批准林舟恢复选拔资格。\n不对，获准的是另一名同名选手。')
  assert.equal(decision().恢复许可,undefined)
  assert.equal(decision().状态,'核实更正，勿沿用旧说')
  st.messages.length-=2
  for(const invalid of ['导演批准林舟恢复选拔资格的提议被驳回。','导演批准林舟恢复选拔资格。\n不对，那只是你想象的画面。','导演批准林舟恢复选拔资格。\n导演随后撤销了林舟恢复选拔资格的许可。','导演批准林舟恢复选拔资格。林舟又退出选拔了。']) {
    add(st,'等。',invalid)
    assert.equal(decision().恢复许可,undefined,invalid)
    st.messages.length-=2
  }
  add(st,'等。','导演批准林舟恢复选拔资格。')
  assert.ok(decision().恢复许可)
  assert.deepEqual(dynamics(JSON.parse(JSON.stringify(st)),'我看最后的名单。').决定沿革[0],decision())
  add(st,'等。','林舟再次退出选拔。')
  assert.equal(decision().状态,'维持原决定')
  st.messages.length-=4
  assert.equal(decision().恢复许可,undefined)
})
test('周启明退出备选的转述不是重新签约的证据；更正保留出处',()=>{
  const st=town()
  st.dash.people.push({name:'周启明',role:'演员',note:''})
  add(st,'我没签。','“周启明退出备选了。剧组下午要发定角名单。”')
  add(st,'我看演员表。','男三空缺。')
  const row=()=>dynamics(st,'结束整局故事。').决定沿革[0]
  assert.equal(row().转述待核,true)
  assert.equal(row().事项,'备选')
  add(st,'等。','制片方澄清周启明退出备选的说法是误传。')
  assert.equal(row().更正待核.幕源,6)
})
test('交代的任务不算先行人物；不同来源的任务不能吃掉本人的目的',()=>{
  const st=town()
  add(st,'我对林舟说：“先停北坡的工，请你通知小鲁。”','林舟说：“我去叫他。”')
  assert.equal(actor(st).受托待办_非自主.内容,'我去叫他。')
  add(st,'我等着。','院门外传来脚步。')
  assert.equal(dynamics(st,'我等着。').先行人物,undefined)
  assert.equal(actor(st).自主进度,undefined)
  add(st,'我坐着。','林舟说：“我得去找铜铃。”')
  add(st,'我喝茶。','林舟说：“小鲁没找到。”')
  assert.equal(dynamics(st,'我等着。').先行人物.人物,'林舟')
  assert.equal(actor(st).本人打算.内容,'我得去找铜铃。')
  st.messages.length-=2
  add(st,'等。','林舟说：“我不去了。”')
  assert.ok(actor(st).改口对象不明_暂停两事待核)
  assert.ok(actor(st).受托待办_非自主)
  assert.ok(actor(st).本人打算)
  assert.equal(actor(st).自主进度,undefined)
})
test('无人交代也会先行动；旧行动改变后来可用的对象，读档保留、撤回消除',()=>{
  const st=town()
  add(st,'开场。','林舟说：“我得先把底片锁起来。”')
  add(st,'我站着。','雨还没停。')
  assert.equal(dynamics(st,'我沉默。').先行人物.进度,'自行尝试')
  add(st,'我沉默。','林舟把底片锁进了铁柜。')
  add(st,'我等着。','林舟关上了窗户。')
  for(let i=0;i<4;i++) add(st,'等。','钟响过一声。')
  const check=(s:GameState)=>dynamics(s,'我直接拿起底片。')
  const result=check(st)
  assert.equal(result.同一对象待裁定.涉及,'林舟')
  assert.equal(result.个人轨迹[0].已发生动作_核对后续变化.内容,'把底片锁进了铁柜')
  assert.equal(result.个人轨迹[0].先前动因.幕源,2)
  assert.equal(result.先行人物,undefined)
  assert.deepEqual(check(JSON.parse(JSON.stringify(st))),result)
  st.messages.length=4
  assert.equal(check(st).个人轨迹[0].已发生动作_核对后续变化,undefined)
})
test('拒绝、转述、假设、未遂和受托执行均不能冒充自发完成',()=>{
  for(const prose of ['林舟没把底片锁进柜里。','林舟把底片锁进柜里了吗？','林舟说：“叶兰把底片锁进柜里。”','林舟把底片锁进柜里，却没锁上。','林舟不愿交出底片。']) {
    const st=town()
    add(st,'我等着。',prose)
    assert.equal(actor(st)?.已发生动作_核对后续变化,undefined,prose)
  }
  const st=town()
  add(st,'我请林舟锁好底片。','林舟把底片锁进柜里。')
  assert.equal(actor(st)?.已发生动作_核对后续变化,undefined)
})
test('受托范围仅限当事人，普通问话与否认不是派活，保留后句否定',()=>{
  for(const input of ['我对叶兰说：“请你通知小鲁。”','我问林舟：“你吃饭了吗？”','我没有让林舟锁底片。']) {
    const st=town()
    add(st,input,'林舟说：“我得去找铜铃。”')
    assert.equal(actor(st).自主进度,'筹备',input)
  }
  const st=town()
  add(st,'我站着。','林舟把底片锁进了铁柜。\n不对，铁柜锁坏了，他根本没锁上。')
  assert.equal(actor(st)?.已发生动作_核对后续变化,undefined)
})
test('探险实录：后置发言归属只认紧邻的单一动作主体，没找到不是已通知',()=>{
  const st=town()
  st.dash.people=['周岑','阿卓','小鲁'].map(name=>({name,role:'',note:''}))
  add(st,'我回井台。','阿卓把手从铜牌上移开，重新捡起那只裂口水桶。\n“我得把这桶送到老井旁边。”他说，“下午村里要封北坡，得先把水送过去。”')
  assert.equal(actor(st,'阿卓').本人打算.内容,'我得把这桶送到老井旁边。')
  add(st,'我回营。','周岑合上记录本，朝帐外看了一眼。北坡方向远远传来两下铁锹碰石的闷响。\n“我去叫他。”他说，“但他不在营地里，可能到溪沟那边找水管了。”')
  assert.equal(actor(st,'周岑').本人打算.内容,'我去叫他。')
  assert.equal(actor(st,'阿卓').自主进度,'自行尝试')
  add(st,'等到中午。','“小鲁没找到。”周岑说，“我问了坡口的人。”')
  assert.equal(actor(st,'周岑').本人打算,undefined)
  assert.equal(actor(st,'小鲁'),undefined)
  st.messages.length=0
  add(st,'等。','周岑合上记录本，看了阿卓一眼。\n“我去叫他。”他说。')
  assert.equal(actor(st,'周岑')?.本人打算,undefined)
  assert.equal(actor(st,'阿卓')?.本人打算,undefined)
  st.messages.length=0
  add(st,'等。','周岑合上记录本，面前的女同学站了起来。\n“我去叫他。”她说。')
  assert.equal(actor(st,'周岑')?.本人打算,undefined)
  add(st,'等。','“我去叫他。”周岑说，“算了，我不去了。”阿卓打算去找爷爷。')
  assert.equal(actor(st,'周岑')?.本人打算,undefined)
  assert.equal(actor(st,'阿卓').本人打算.内容,'打算去找爷爷')
  add(st,'等。','阿卓又改口说：“算了，我不去了。”')
  assert.equal(actor(st,'阿卓').本人打算,undefined)
})
test('人物线按已落盘的故事轮推进，不等点名；续写、读档和撤回不产生额外行动',()=>{
  const st=town()
  add(st,'我想去西街。','林舟说：“我得去找铜铃。”\n叶兰不信那个商人。')
  assert.equal(actor(st).自主进度,'筹备')
  assert.equal(actor(st,'叶兰').表态非事实.内容,'不信那个商人')
  assert.doesNotMatch(JSON.stringify(actor(st,'叶兰')),/铜铃|西街/)
  st.messages[1].turnId='a'
  add(st,'继续','风停了。')
  st.messages[3].turnId='a'
  assert.equal(actor(st).自主进度,'筹备')
  add(st,'我回家了。','门锁上了。')
  const raw=JSON.stringify(st)
  assert.equal(actor(st).自主进度,'自行尝试')
  assert.deepEqual(actors(st),actors(JSON.parse(raw)))
  assert.equal(JSON.stringify(st),raw)
  add(st,'我睡了。','林舟找到了铜铃。')
  assert.equal(actor(st).自主进度,undefined)
  st.messages.length=2
  assert.equal(actor(st).自主进度,'筹备')
  st.messages.length=0
  assert.deepEqual(actors(st),[])
})
test('只有明确接收才记口信；只传这句话，不复制来源的其他经历，不传给同名前缀或第三人',()=>{
  const st=town()
  add(st,'私下提醒林舟','林舟说：“我怀疑那个商人。”')
  add(st,'我在等车。','林舟对叶兰说：“钥匙在西窗。”叶兰听清了这句话。')
  assert.deepEqual(actor(st,'叶兰').确实接到的转述非真相,{幕源:4,内容:'钥匙在西窗。',听自:'林舟',渠道:'对→听清了这句话'})
  assert.doesNotMatch(JSON.stringify(actor(st,'叶兰')),/商人/)
  assert.equal(actor(st,'叶兰生'),undefined)
  add(st,'等。','叶兰生听见叶兰说“窗子开了”。')
  assert.equal(actor(st,'叶兰生').确实接到的转述非真相.内容,'窗子开了')
  assert.doesNotMatch(JSON.stringify(actor(st,'叶兰生')),/钥匙|商人/)
  st.messages.length=4
  add(st,'回想。','不对，叶兰其实没有听见林舟那句话。')
  assert.equal(actor(st,'叶兰')?.确实接到的转述非真相,undefined)
  st.messages.length=4
  for(const end of ['叶兰答道：“你说什么？”','叶兰听清了铃声。','叶兰听清了。\n不对，那只是你预想的画面。','叶兰生听清了。','叶兰没有听清。','叶兰听清了半句。']) {
    st.messages[3].content='林舟对叶兰说：“钥匙在西窗。”'+end
    assert.equal(actor(st,'叶兰')?.确实接到的转述非真相,undefined,end)
  }
})
test('不能把命令、传闻、过去式、失败、死者和场外话变成下一步行动',()=>{
  for(const prose of ['林舟说：“她打算去找爷爷。”','林舟说：“去给我买药。”','林舟去过西厢。','林舟得了重病。','林舟说：“我去不了。”','林舟去年去了西街。','“林舟打算去查账。”']) {
    const st=town()
    add(st,'林舟打算去查账。',prose)
    assert.equal(actor(st)?.本人打算,undefined,prose)
  }
  const st=town()
  add(st,'等','林舟准备去查账。')
  st.messages[1].turnKind='meta'
  assert.deepEqual(actors(st),[])
  st.messages[1].turnKind='story'
  assert.ok(actor(st).本人打算)
  st.tujian={characters:{unresolved:[],people:{x:{id:'x',names:[{value:'林舟'}],life:{status:'dead'}}}}} as unknown as GameState['tujian']
  assert.deepEqual(actors(st),[])
})

test('夹在书里的纸条仍未拆，翻书不是读信；后来真拆开才能有新的依据',()=>{
  const st=newGameState()
  st.phase='life'
  const boundary=()=>JSON.parse(request(st,'你放学做什么？')).本幕裁定_非玩家发言.各人处境.消息来路.接触中断
  add(st,'我写下“旧琴房”，折好递给同桌。','纸条压在书里。\n她没有打开。')
  add(st,'我等着。','她翻开英语书。')
  assert.match(boundary().当时.原句,/没有打开/)
  assert.doesNotMatch(JSON.stringify(boundary()),/旧琴房|后来可能变化/)
  add(st,'我等着。','她展开纸条，读完后摇头。')
  assert.equal(boundary().后来可能变化_核对是否同人同物.消息序号,6)
  st.messages[1].content='她拿着纸条，仍未打开。'
  st.messages[5].content='她打开纸条，看完后摇头。'
  for(let i=0;i<4;i++) add(st,'等。','他没看见她走进教室。')
  assert.equal(boundary().当时.消息序号,2)
  assert.equal(boundary().后来可能变化_核对是否同人同物.消息序号,6)
})

test('私聊跨场后按人核对渠道：只引用已叙述的转达和失效，不凭输入和引语发放知识',()=>{
  const st=newGameState()
  st.phase='life'
  st.dash.people.push({name:'林舟',role:'店主',note:''},{name:'林舟生',role:'医生',note:''})
  add(st,'进屋。','林舟还得去接班。')
  add(st,'我私下给林舟生写信说铜铃。','纸折好后又被撕碎。')
  for(let i=0;i<4;i++) add(st,'等。','风从窗外吹进来。')
  const next=()=>JSON.parse(request(st,'我问林舟：“林舟生告诉你什么？”')).本幕裁定_非玩家发言.各人处境.消息来路
  assert.deepEqual(next().有限受众候选,[4])
  assert.deepEqual(next().本次涉及_不等于在场,[{涉及:'林舟',传达待核对:'未检出具名传达，不能推定知情',此前意愿待核对:{消息序号:2,原句:'林舟还得去接班。'}}])
  add(st,'问好。','林舟生说：“林舟听说了吧。”')
  assert.deepEqual(next().后续渠道候选,[])
  add(st,'摆手。','林舟没听见。')
  assert.equal(next().本次涉及_不等于在场[0].传达待核对.原句,'林舟没听见。')
  add(st,'等。','林舟生说：“要是有人问起，\n林舟已经收到铜铃的消息了，\n就这样回答。”')
  add(st,'等。','叶兰告诉梁简：“铜铃在西厢。”\n林舟走了。')
  assert.equal(next().本次涉及_不等于在场[0].传达待核对.原句,'林舟没听见。')
  add(st,'等。','林舟收到口信：“明早开门。”')
  assert.deepEqual(next().本次涉及_不等于在场[0].传达待核对,{消息序号:22,原句:'林舟收到口信：“明早开门。”'})
  assert.doesNotMatch(JSON.stringify(next()),/铜铃/)
})

test('换人问话：知道同一件事不等于知道门外谈话，未入名册也有私下边界',()=>{
  const st=newGameState()
  st.phase='life'
  add(st,'袖子上的泥是哪儿蹭的？','“后山废井。”\n“这话，我只跟你说过。”')
  const text='我进堂，问长老：“押的是人还是东西？”'
  const next=JSON.parse(request(st,text))
  assert.equal(next.玩家输入,text)
  assert.match(next.本幕裁定_非玩家发言.各人处境.私下消息,/独立来源/)
  assert.doesNotMatch(JSON.stringify(next.本幕裁定_非玩家发言),/袖子上的泥/)
})

test('隔段否定不能掉：听不到、未发、撤回及超预算时，不能只留下前一句',()=>{
  for(const correction of ['她戴着耳机，一句也没听到。','没发。','他随即撤回了那条消息。','不对，那只是你预想的画面。','手指停在发送键上。你删掉了整段。','但'+'隔着大雨，'.repeat(60)+'她没听清。']){
    const st=newGameState()
    st.phase='life'
    st.dash.people.push({name:'叶兰',role:'领班',note:''})
    const attempt='你低声告诉叶兰：“梅花开了。这正是前些年我们一起在长桥下等的那一场春雨。”'
    add(st,'问好。',attempt+'\n'+correction)
    add(st,'进门。','梁简离开。')
    add(st,'坐下。','她的手机收到了一个短信。')
    for(const input of ['我向叶兰伸手。','我问叶兰：“接下来呢？”','我回忆告诉叶兰梅花开了的时候。']) {
      const lens=JSON.parse(request(st,input)).本幕裁定_非玩家发言
      if (correction.length<90) assert.match(JSON.stringify(lens),/那一场春雨/)
      const check=(value:unknown)=>{
        if (typeof value==='string' && value.includes('梅花开了')) assert.ok(value.includes(correction),value)
        if (value && typeof value==='object') Object.values(value).forEach(check)
      }
      check(lens)
    }
  }
})

test('私下写下、没有发出、转述一部分：分开回看各人的事，不把知情范围当既定事实',()=>{
  const st=newGameState()
  st.phase='life'
  st.dash.people.push({name:'梁简',role:'同事',note:''},{name:'叶兰',role:'领班',note:''})
  add(st,'我想把账本送给她。','叶兰还得去接班。\n梁简不肯代班。')
  add(st,'我要请叶兰退钱。','你写给叶兰的消息留在草稿，没有发出。\n[密] 梁简查出了账户')
  add(st,'我把东西收起来。','叶兰去柜台了。\n梁简把外套穿好。')
  add(st,'等。','梁简只告诉叶兰：“她来过。”')
  const input='我心里默念“青梅七颗”，只问叶兰：“你听说了什么？”'
  const before=JSON.stringify(st)
  const content=request(st,input)
  const lens=JSON.parse(content).本幕裁定_非玩家发言
  assert.match(lens.各人处境.本次输入,/实际接触/)
  const parts=lens.各人处境.相关片段_不代表在场或知情
  assert.deepEqual(parts.map((p:{原句:string})=>p.原句),['叶兰还得去接班。','梁简不肯代班。','你写给叶兰的消息留在草稿，没有发出。','梁简只告诉叶兰：“她来过。”'])
  assert.doesNotMatch(JSON.stringify(lens.各人处境),/青梅|账本|退钱|查出了账户/)
  for (const full of [true,false]) {
    const ctx=requestContext(st,full,'A',input,'梁简只告诉叶兰：“她来过。”',[])
    const {body,systemText}=budgetRequest({},ctx,[{role:'user',content}],[],35000)
    assertGenerationPayload(JSON.stringify(body),ctx.required)
    assert.match(systemText,/发出不等于读过/)
    assert.match(JSON.stringify(body),/梁简不肯代班/)
  }
  assert.equal(JSON.stringify(st),before)
})

test('未具名者也保留渠道改变，时间线、场外、隐藏正文和旧存档不串入',()=>{
  const st=newGameState('xianxia','time-loop')
  st.phase='life'
  add(st,'留字。','你私下告诉了掌柜密语。')
  commitTimeline(st,st.messages[1].content,1,{opening:true})
  const restart='[界] {"move":"restart","reason":"天明","memory":[]}'
  add(st,'睡下。',restart)
  commitTimeline(st,restart,3)
  add(st,'等信。','纸条只给了小厮。')
  add(st,'坐下。','隔着帘子，掌柜没听清。')
  st.messages.push({role:'assistant',turnKind:'meta',content:'掌柜听到了密语。'})
  const read=(s:GameState)=>JSON.parse(request(s,'我问掌柜：“你知道吗？”')).本幕裁定_非玩家发言?.各人处境
  assert.deepEqual(read(st).相关片段_不代表在场或知情,[{消息序号:6,原句:'纸条只给了小厮。'},{消息序号:8,原句:'隔着帘子，掌柜没听清。'}])
  const restored=JSON.parse(JSON.stringify(st))
  st.messages[7].content='帘子掀开了。'
  assert.doesNotMatch(JSON.stringify(read(st)),/没听清/)
  assert.match(JSON.stringify(read(restored)),/没听清/)
  st.chat=true
  assert.equal(read(st),undefined)
})

test('亲属称呼换位只取本轮公开叙述，不把玩家猜测或旧创角补为事实',()=>{
  const st=newGameState()
  add(st,'创角','哥哥是做什么工作的？')
  st.phase='life'
  add(st,'是不是外婆？','婆婆在桌边等着，孩子正要开口。')
  st.messages.push({role:'assistant',turnKind:'meta',content:'舅舅不在这里。'})
  const perspective=()=>JSON.parse(request(st,'我回卧室。')).本幕裁定_非玩家发言?.称呼视角
  assert.deepEqual(perspective().近期称呼原句,['婆婆在桌边等着，孩子正要开口。'])
  assert.match(perspective().换位,/说话人/)
  st.chat=true
  assert.equal(perspective(),undefined)
})

test('林舟与林舟生：操作、当场称谓和历史旁证按每次出现的最长姓名匹配',()=>{
  const st=newGameState()
  st.phase='life'
  st.dash.people.push({name:'林舟',role:'船工',note:'拿着船票'},{name:'林舟生',role:'药师',note:'在煎药'})
  add(st,'上船。','林舟拿着船票。')
  add(st,'去药铺。','林舟生在煎药。')
  const input='我把药方还给林舟生。'
  const lens=JSON.parse(request(st,input)).本幕裁定_非玩家发言
  assert.equal(lens.人物称谓[0],'林舟生＝药师')
  assert.deepEqual(lens.前因核对,{线索:'林舟生',本轮先后原文_仅作旁证:[{消息序号:4,原句:'林舟生在煎药。'}]})
  assert.deepEqual(trace(st,'我去找林舟。'),{线索:'林舟',本轮先后原文_仅作旁证:[{消息序号:2,原句:'林舟拿着船票。'}]})
  add(st,'等一会。','林舟生熄了火。')
  add(st,'接药。','林舟生把药倒进碗里。')
  const later=JSON.parse(request(st,input)).本幕裁定_非玩家发言
  assert.deepEqual(later.人物称谓,['林舟生＝药师'])
  assert.doesNotMatch(JSON.stringify(later),/船工|船票/)
  add(st,'跟过去。','林舟生叫住了林舟。')
  assert.deepEqual(trace(st,'我再找林舟。').本轮先后原文_仅作旁证.map((r:{消息序号:number})=>r.消息序号),[2,10])
})

test('实际请求组装：交涉、拒绝、离场、再找人；保留本轮输入，不把上轮计划做成分支',()=>{
  const st=newGameState()
  st.phase='life'
  st.dash.people.push({name:'卫冬',role:'掌柜',note:'要赶末班船'})
  st.modelPlan=[{content:'主角一定得买下空铺',status:'待办'}]
  add(st,'请卫冬收下田契。','卫冬把田契推了回来：“我可没答应。”')
  add(st,'我把田契藏进鞋里。','鞋面太窄，没塞进去。卫冬已登船。')
  add(st,'去买晚饭。','摊贩给你盛了碗粥。')
  const input='我去找卫冬。'
  const before=JSON.stringify(st)
  const content=request(st,input)
  const result=JSON.parse(content)
  assert.equal(result.玩家输入,input)
  assert.deepEqual(result.本幕裁定_非玩家发言.前因核对.本轮先后原文_仅作旁证,[
    {消息序号:2,原句:'卫冬把田契推了回来：“我可没答应。”'},
    {消息序号:4,原句:'鞋面太窄，没塞进去。卫冬已登船。'},
  ])
  assert.doesNotMatch(content,/请卫冬收下|我把田契藏进|摊贩|空铺/)
  for (const full of [false,true]) {
    const ctx=requestContext(st,full,'A',input,'摊贩给你盛了碗粥。',[])
    const {body,systemText}=budgetRequest({},ctx,[{role:'user',content}],[],35000)
    assertGenerationPayload(JSON.stringify(body),ctx.required)
    assert.match(systemText,/不表示同意/)
    assert.match(systemText,/不是既定剧情或玩家授权/)
    assert.match(JSON.stringify(body),/没塞进去/)
  }
  assert.equal(JSON.stringify(st),before)
})

test('事件仅作检索键；不引用后台结算、草案、场外、静默、未说出口的请求或作废项',()=>{
  const st=newGameState()
  add(st,'创角','旧车票是创角说明。')
  st.phase='life'
  add(st,'查看','旧车票一直压在砖下。\n[密] 旧车票下有机关')
  add(st,'我想撕碎旧车票。','卖报人来敲门。')
  for (const flags of [{turnKind:'meta'},{turnKind:'system'},{silent:true},{planning:true}] as const)
    st.messages.push({role:'assistant',content:'旧车票被撕碎了。',...flags})
  const {event}=appendEvent(st,{turn:3,source:'ai',kind:'world',summary:'内部线索勿转载',entities:['旧车票'],importance:2})
  assert.ok(event)
  const action='我去取旧车票。'
  assert.deepEqual(trace(st,action),{线索:'旧车票',本轮先后原文_仅作旁证:[{消息序号:4,原句:'旧车票一直压在砖下。'}]})
  event.status='void'
  assert.equal(trace(st,action),undefined)
  st.dash.items.push({name:'旧车票',qty:1,desc:'破了一个角'})
  assert.ok(trace(st,action))
  st.messages[3].content='砖下只剩湿泥。'
  assert.equal(trace(st,action),undefined)
})

test('循环重启、跨存档、重载、聊天：旧遭遇不当作本轮人物见闻',()=>{
  const st=newGameState('xianxia','time-loop')
  st.phase='life'
  const opening='沈临没来。'
  add(st,'起床',opening)
  commitTimeline(st,opening,1,{opening:true})
  st.dash.people.push({name:'沈临',role:'同窗',note:'借了伞'})
  add(st,'借伞','沈临把伞收好。')
  const action='我找沈临。'
  assert.ok(trace(st,action))
  const fork=JSON.parse(JSON.stringify(st))
  assert.deepEqual(trace(fork,action),trace(st,action))
  const reset='[界] {"move":"restart","reason":"午夜","memory":["借伞"]}'
  add(st,'等到午夜',reset)
  commitTimeline(st,reset,5)
  add(st,'起身','沈临在楼下。')
  assert.equal(trace(st,action),undefined)
  assert.ok(trace(fork,action))
  fork.chat=true
  assert.equal(trace(fork,action),undefined)
})

test('整局收束仍走原终局解析；未输出终局不改状态，险境与回返不接普通短篇提示',()=>{
  const st=newGameState()
  st.phase='life'
  add(st,'把伞还给他。','他撑起伞，走远了。')
  const input='我留下，请在这里结束这一局。'
  function contract(text:string,previous='',recovery=false) {
    return requestContext(st,true,'A',text,previous,[],undefined,undefined,undefined,undefined,'off',undefined,
      text,undefined,undefined,undefined,recovery).required.genui
  }
  assert.match(contract(input),/结束整局故事.*\[终\] 标题 :: 一句话终局原因/)
  assert.match(contract('我接过伞。这一局到此结束。'),/结束整局故事/)
  assert.match(contract('我心里默念“春分”，接过伞，和她回家。这一局到此结束。'),/结束整局故事/)
  assert.match(contract('我回家。结束整局故事，按实际结果进行终局结算。'),/结束整局故事/)
  assert.match(contract('结束整局故事。按已经发生的结果结算，不再续写。'),/结束整局故事/)
  for (const t of ['这个故事结束了吗？','我问她故事的结局是什么？','等这个故事结束再来找我。','如果继续调查，故事会结束吗？','我说：『这个故事结束了。』','请结束这一局。不，还是再等等。','如果他回来，结束整局故事。'])
    assert.doesNotMatch(contract(t),/结束整局故事/)
  for(const t of ['我写完这封信。','我不想结束这一局。','我说：“现在结束整局故事。”','这一章到此为止。'])
    assert.doesNotMatch(contract(t),/结束整局故事/)
  assert.doesNotMatch(contract('（引用第2条消息：「到此为止」）\n\n再等等。'),/结束整局故事/)
  assert.doesNotMatch(contract(input,'[险] 场景未核对'),/结束整局故事/)
  assert.doesNotMatch(contract(input,'',true),/结束整局故事/)
  st.mechanism='time-loop'
  assert.doesNotMatch(contract(input),/结束整局故事/)
  st.mechanism=undefined
  const ctx=newCtx(st)
  parseLine('隔着雨幕，伞尖最后晃了一下。',ctx)
  assert.equal(st.ended,false)
  const end='[终] 雨歇 :: 伞归原主，你留在原地。'
  const opts={reqId:'final',names:['主角'],declaredCrisis:false}
  assert.throws(()=>commitConsequences(st,end,3,{...opts,declaredCrisis:true,ruling:'clear'}),/终局与本轮裁决不一致/)
  commitConsequences(st,end,3,opts)
  parseLine(end,ctx)
  assert.equal(st.ended,true)
  assert.equal(st.phase,'ended')
})
