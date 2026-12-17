import assert from 'node:assert/strict'
const mem=new Map()
globalThis.localStorage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,String(v)),removeItem:k=>mem.delete(k)}
const {Engine}=await import('../src/wanshi/core/engine.ts')
const {getApis,setBudgetMode}=await import('../src/wanshi/core/storage.ts')
const {newGameState}=await import('../src/wanshi/types.ts')
const {egiProtocolFor,egiSlimProtocolFor,EGI_RELATION_KNOWLEDGE,renderEgiSignatures,SLIM_SUPPLY_TYPES}=await import('../src/wanshi/text/egiProtocol.ts')
const {EXPRESSION_AUTHORITY,EXPRESSION_COMPOSITION}=await import('../src/wanshi/text/expressionIntent.ts')
const { setOpenOutputOverride, activeStateLimits } = await import('../src/wanshi/core/openOutputConfig.ts')
const {measureText}=await import('../src/wanshi/core/requestBudget.ts')
const {commitEgiDiagnostics,egiModelScope}=await import('../src/wanshi/core/experiment/egiSupply.ts')
const main='先选择方案，再根据选项切换不同栏位。同源显示读数、明细和图表；过程允许本地反复试算，最后再确认，别替我行动。'
const literature='静静写这一晚，只有长篇正文。不做交互，也不要展示界面。'
const out='风穿过窗格，衣袖上的水终于落尽了。'
const {SCENE_LIMITS}=await import('../src/wanshi/genui/schema/scene.ts')
const creation=out+'\n```wanshi-ui\n'+JSON.stringify({schema:'wanshi-composition',version:1,state:{故乡:''},
 root:{type:'Column',children:[
  {type:'Radio',props:{label:'故乡',name:'故乡',options:[{value:'河口',label:'河口'},{value:'丘陵',label:'丘陵'}]},bind:{value:{state:'故乡'}}},
  {type:'Button',props:{label:'落笔',action:{type:'submitIntent',value:'落笔定命'}}}
 ]}})+'\n```'
const n=()=>{}
const full=egiProtocolFor('life'), slim=egiSlimProtocolFor()
const rows = (s,name) => new RegExp('^'+name+'[+(]', 'm').test(s)
const count=(s,p)=>s.split(p).length-1
for(const [name,budget,user,options] of [
 ['normal','50k',main,{}],['small','35k',main,{}],['small-tool','35k',main,{tools:true}],['small-shrink','35k',main,{shrink:true}],
 ['strict-switch','35k',main,{strict:true}],['restored-switch','35k',main,{}],['fit-2k','35k',main+'背景说明：'.repeat(400),{}],['fit-3.5k','35k',main+'背景说明：'.repeat(700),{}],['fit-4.5k','35k',main+'背景说明：'.repeat(900),{}],['tight-1','35k',main+'背景说明：'.repeat(1800),{}],
 ['tight-2','35k',main+'背景说明：'.repeat(2800),{}],['tight-3','35k',main+'背景说明：'.repeat(4500),{}],
 ['small-window','35k',main,{contextWindow:16000}],['literary','35k',literature,{}],
 ['explicit-recovery','35k',main,{recovery:true}],['explicit-recovery-diagnostic','35k',main,{recovery:true,diagnostics:true}],
 ['character-static','35k','准备开始创角，请先给我表单。',{character:true}],
 ['character-16k','35k','准备开始创角，请先给我表单。',{character:true,contextWindow:16000}],
 ['diagnostic-16k','35k',main,{recovery:true,diagnostics:true,contextWindow:16000}],
]) {
 mem.clear();setOpenOutputOverride(options.strict ? false : null);setBudgetMode(budget)
 const conf={id:'ep-'+name,name:'fixture',url:'https://egigate.invalid/v1',key:'fixture',enabled:true,model:'fixture',models:[{id:'fixture',enabled:true,toolUse:options.tools===true,...(options.contextWindow?{contextWindow:options.contextWindow}:{})}]}
 Object.assign(getApis(),{items:[conf],activeId:conf.id})
 const st=newGameState(options.character?'xianxia':'social-mystery');st.phase=options.character?'character':'life'
 if(!options.character){st.character={姓名:'古雨'};st.messages=[{role:'assistant',protocol:2,content:'想知道两个方案的实际差异。'}]}
 const raw=options.character?creation:out
 if(options.diagnostics)commitEgiDiagnostics(name,'fixture-previous','life',['fixture invalid binding'],undefined,egiModelScope(conf.id,conf.model))
 const packets=[], errors=[], done=[], metrics=[]
 globalThis.fetch=async(url,options)=>{
   assert.equal(url,conf.url+'/chat/completions')
   const body=JSON.parse(options.body)
   packets.push(body)
   return new Response('data: '+JSON.stringify({choices:[{index:0,delta:{content:raw},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n')
 }
 const e=new Engine({onThinkToken:n,onDelta:n,onStatus:n,onThinking:n,onClearThinking:n,onPhase:n,onNotice:n,
  onError:s=>errors.push(s),onMetrics:x=>metrics.push(x),
  onDone(value,accepted,_index,save){done.push([value===raw,accepted]);if(accepted)save?.()}})
 await e.send(st,user,{slotId:name,logicalId:Symbol(),allowRetry:true,explicitRecovery:options.recovery,...(options.shrink?{promptShrink:{enabled:true}}:{})})
 const packet=packets[0], text=packet?.messages[0].content??''
 const refused=['fit-4.5k','tight-1','tight-2','tight-3','small-window','diagnostic-16k'].includes(name)
 const systemMeasure=measureText(text)
 console.log(JSON.stringify({name,counts:packets.length,chars:packet?measureText(packet).chars:null,systemChars:systemMeasure.chars,systemTokens:systemMeasure.estimatedTokens,
   full:!!text.includes(full),slim:!!text.includes(slim),hasHandles:text.includes('handles:s[]'),
   hasBrush:text.includes('brush="左键,上键,右键,下键"'),hasWipe:text.includes('wipe="参名,左图标签,右图标签"'),hasLens:text.includes('lens=true 点近看'),hasSpots:text.includes('spots（≤'),hasTrace:text.includes('trace,N,x(u),y(u),color'),hasNoise:text.includes('noise(seed;x)'),hasContrastHint:text.includes('浅底深主线或深底浅线'),hasSceneStep:text.includes('step=秒（'),hasSceneSignals:text.includes('signals:s[]'),hasSceneInk:/(?:,ink:b[,)]|ink=true 按需开标注)/.test(text),hasGridExplore:text.includes('explore:b'),rows:Object.fromEntries(['Radio','Select','Input','DataGrid','FChart','Scene','Button','Value'].map(x=>[x,rows(text,x)])),
   compCount:count(text,EXPRESSION_COMPOSITION),authCount:count(text,EXPRESSION_AUTHORITY),creativeCount:count(text,EGI_RELATION_KNOWLEDGE),sceneStaticCount:count(text,'Scene 静态绘图'),sceneGuideCount:count(text,'Scene：'),
   hasHostShape:text.includes('# 宿主数据形状'),addendum:text.match(/另有\d+段次要资料未列/)?.[0]??null,
   occurrences:packet?.messages.filter(m=>m.role==='user'&&String(m.content).includes(user)).length,body:packet?.max_tokens,
   feedback:text.includes('fixture invalid binding'),declaredSubmit:text.match(/submitIntent 可带 set（单项或数组，最多 (\d+) 项）/)?.[1],actualSubmit:activeStateLimits().maxSubmitIntentSetItems,declaredRooms:text.match(/每房≤(\d+)键/)?.[1],actualRooms:activeStateLimits().maxKeysPerRoom,done,errors}))
 if(packet)assert.equal(packet.messages.filter(m=>m.role==='user'&&String(m.content).includes(user)).length,1)
 assert.ok(packets.length<=1,name)
 if(process.env.REFERENCE==='1')continue
 assert.equal(packets.length,refused?0:1,name)
 if(refused){
   assert.ok(!done[0]?.[1]);assert.ok(errors.length>0)
   if(options.contextWindow){
     assert.equal(errors.length,1,name)
     assert.match(errors[0],/模型窗口 16000 token，预留 4000 token 给回复，输入上限 12000 token/,name)
   }
   continue
 }
 assert.deepEqual(done,[[true,true]],name)
 assert.deepEqual(errors,[],name)
 // Near the same 35k boundary, keep the prior optional selections rather than silently stripping more.
 if(name==='fit-2k'){
   assert.ok(text.includes('# 宿主数据形状'),name)
   assert.equal(text.match(/另有\d+段次要资料未列/)?.[0],'另有1段次要资料未列',name)
 }
 if(name==='fit-3.5k'){
   assert.ok(!text.includes('# 宿主数据形状'),name)
   assert.doesNotMatch(text,/另有\d+段次要资料未列/,name)
 }
 assert.equal(count(text,EXPRESSION_AUTHORITY),1,name)
 const fullLife=!options.character&&!options.diagnostics
 assert.equal(count(text,'能力签名仅是参考'),options.character||fullLife?1:0,name)
 assert.equal(count(text,'表达创作参考（非世界事实'),fullLife?1:0,name)
 const scene=text.match(/^Scene[^\n]*$/m)?.[0]??''
 if(options.character||options.diagnostics){
   assert.doesNotMatch(text,/step=秒（/,name)
   assert.ok(scene,name)
   assert.doesNotMatch(scene,/handles:|signals:|ink:|params:|tracks:|input1:/,name)
   assert.doesNotMatch(text,/ink=true 按需开标注/,name)
   assert.doesNotMatch(text,/lens=b|lens:b|lens=true|spots:s\[\]|spots（|wipe:s|wipe="|brush:s|brush="/,name)
   assert.doesNotMatch(text,/trace,N,|:trace,|noise\(seed;x\)|求值节点|浅底深主线/,name)
   assert.doesNotMatch(text,/handles[:（]|signals[:（]|横参名\|纵参名\|点名|计时\|\$scene_time/,name)
 }else{
   assert.ok(scene.includes('handles:s[],signals:s[],ink:b,lens:b,spots:s[],wipe:s,brush:s,tracks:s[]'),name)
   for(const hint of [
     `handles（≤${SCENE_LIMITS.handles}）：横参名|纵参名|点名`,
     '右/下为正','有可动范围','不用 tracks/inputN','按步长改参，只在图内，不提交',
     `step=秒（${SCENE_LIMITS.timeStepMin}..时长，正十进制≤3位小数）`,
     '手动前后步，图与读数同钟；不提交',
     `signals（≤${SCENE_LIMITS.signals}）：["计时|$scene_time","位置|x"]`,
     '同房 state 独占数值键（显式初值0、无写者）',
     '同帧 $scene_time/$scene_progress（clock=on）、params 名或 let 名',
     '同房只读：Metric.value、DataGrid 公式、无 value 绑定的 FChart 单点、纯 Text.when',
     '不控制按钮、不赋值输入或写回 Scene，不入存档、模型请求或确认',
     'ink=true 按需开标注，点标注后才画，收起留痕',
     '可撤回、清空，有复原键时也清，刷新清',
     '只供查看，不入确认、存档或模型请求',
     `trace,N,x(u),y(u),color：N为2..${SCENE_LIMITS.traceSamples}整数，$u 在单线从0到1含首尾`,
     'repeat:$n:trace,64,公式,公式,p1,w=0.3 中 $i 是外层编号',
     `整图 trace≤${SCENE_LIMITS.traceFrameSamples}点且≤${SCENE_LIMITS.traceFrameOps}求值节点`,
     '坏点或超额拒整条，未超预算的其他线与普通图元照画',
     'noise(seed;x) 用固定整数种，随x平滑可复现，值在[0,1)，不是随机API',
     '浅底深主线或深底浅线，勿叠近明度色；读数不重复',
     'lens=true 点近看后才启用：单指移、双指中点缩放',
     '方向键移、+/-缩放；双击或 0 复位，关则归全',
     '仅改视野，与画笔互斥',
     `spots（≤${SCENE_LIMITS.spots}）：["参数,值,x,y,标签"]`,
     '同图一可编辑局部 params，禁 inputN/时钟/轨道/已占拖柄键',
     `用十进制；值为唯一格点；x=0..${SCENE_LIMITS.canvasWidth}、y=0..${SCENE_LIMITS.canvasHeight}，坐标对不重，标签1..${SCENE_LIMITS.spotLabelMax}字符、可读唯一且无英文逗号`,
     '任一无效整组隐藏，原滑杆可用',
     '图点、文字同效；近看或画笔时不抢图点击',
     '改参可经 signals 联动 Text.when 等，不入确认或模型请求',
     'wipe="参名,左图标签,右图标签"',
     'objects 恰两并列顶层 group…end，各为完整有形图；同原点/时间/变量',
     `标签 trim 后各1..${SCENE_LIMITS.wipeLabelMax}码点，含可读字/数/符、无逗号；NFKC 后不分大小写去重`,
     '独占局部 params 0..100，步长整分100、初值落格',
     '值为左幅占比（0全右、100全左）',
     '横拖分界或滑杆/键盘；可由 signals 同源展示',
     '画笔/近看不移分界',
     'wipe/brush 固定原画布不裁边；禁 inputN/时钟/轨道/拖柄/图点',
     '仅本地；无效不启，不入确认、存档或模型请求',
     'brush="左键,上键,右键,下键"',
     `四个互异局部普通 params，左右0..${SCENE_LIMITS.canvasWidth}、上下0..${SCENE_LIMITS.canvasHeight}、步长1`,
     '整数初值左<右、上<下，不用 wipe 键',
     '主动点框选才拖，反向也行；与标注/近看互斥',
     '取消仅弃未完成，键盘用原滑杆，复原回初值',
     '四参驱动图，signals 联动读数/表值/条件文字',
   ]) assert.ok(text.includes(hint),name+': '+hint)
 }
 if(options.character){
   assert.ok(text.includes(egiProtocolFor('character')),name)
   assert.ok(!text.includes(full)&&!text.includes(slim),name)
   assert.doesNotMatch(text,/^DataGrid\(|explore=true|filterBy 为 columns/m,name)
   assert.ok(measureText(packet).chars<=35000,name)
   continue
 }
 assert.ok(text.includes('纯正文同样完整'),name)
 assert.ok(text.includes(options.diagnostics?slim:options.strict?egiProtocolFor('life'):full),name)
 for(const type of ['Radio','Select','DataGrid','FChart','Scene','Button'])assert.ok(rows(text,type),name+': '+type)
 assert.equal(rows(text,'Value'),false,name)
 const grid=text.match(/^DataGrid\([^\n]*$/m)?.[0]??''
 assert.match(grid,/columns\*:Column\[\],rows\*:DataRow\[\],dense:b,caption:s,source:s,view:\{table\|list\},explore:b,orderBy:s,descending:b,filterBy:s/,name)
 for (const hint of [
   'view=table/list（默认 table）','explore=true 开本地搜索、换视图、点列排序、展开行',
   'orderBy 取可见列键，descending=true 降序','filterBy 为 columns 内一布尔列键（可逐行用公式）',
   '只保留 true，该列隐藏且须另有可见列','仅表内，不写 state、不提交'
 ]) assert.ok(text.includes(hint),name+': '+hint)
 const chart=text.match(/^FChart[^\n]*$/m)?.[0]??''
 assert.ok(chart.includes('value~:s')&&chart.includes('disabled:b'),name)
 if(options.diagnostics){
   const bare=value=>value.split(' — ')[0]
   const ordinaryRows=renderEgiSignatures(new Set(SLIM_SUPPLY_TYPES),true).split('\n').map(bare)
   const recoveryRows=ordinaryRows.map(row=>bare(text.split('\n').find(line=>line.startsWith(row))??''))
   assert.deepEqual(recoveryRows,ordinaryRows,'recovery may shorten descriptions, not any registered signature')
 }
 for(const fragment of [
   'when={"op":"eq","args":[{"ref":"方案"},{"literal":"甲"}]}',
   'FChart 的 values 单点、DataGrid 的 rows 单元格',
   '{"type":"updateLocalState","set":[{"key":"累计","expression":{"op":"add",',
   '统一读点击前快照、全成才写','不能改控件输入键或「行动」',
   '可见 Metric.bind.value.state 直接显示',
   'FChart.props.kind="network"','bind={"value":{"state":"观察对象"}}','观察键独立、初值空串','逐一唯一'
 ]) assert.ok(text.includes(fragment),name+': '+fragment)
 const actual=activeStateLimits()
 assert.equal(Number(text.match(/每房≤(\d+)键/)?.[1]),actual.maxKeysPerRoom,name)
 assert.equal(Number(text.match(/每围栏≤(\d+)键/)?.[1]),actual.maxKeysPerFence,name)
 assert.equal(Number(text.match(/submitIntent 可带 set（单项或数组，最多 (\d+) 项）/)?.[1]),actual.maxSubmitIntentSetItems,name)
 const {COMPOSITION_LIMITS}=await import('../src/wanshi/genui/schema/composition.ts')
 assert.ok(text.includes('表列≤'+COMPOSITION_LIMITS.maxColumns+'、行≤'+COMPOSITION_LIMITS.maxRows),name)
 if(!options.diagnostics) {
   assert.equal(Number(text.match(/初始房状态序列化≤(\d+)字节/)?.[1]),actual.maxInitialBytes,name)
   assert.ok(text.includes('props.objects 字符串（≤'+COMPOSITION_LIMITS.maxOptions+'）'),name)
 }
 assert.ok(measureText(packet).chars<=(budget==='35k'?35000:50000),name)
}
console.log(JSON.stringify({fullChars:full.length, fullEstimatedTokens:measureText(full).estimatedTokens,slimChars:slim.length,
  sceneCounts:['Scene 静态绘图','Scene：'].map(s=>count(full,s))}))
