import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newGameState } from '../src/wanshi/types'
import { requestContext, booksFor } from '../src/wanshi/core/prompt'
import { ABLATION_DEFAULT } from '../src/wanshi/core/ablation'
import { selectLifeContractView } from '../src/wanshi/text/fallbackPrompt'
import { validateCreationAnswers } from '../src/wanshi/core/creationValidation'
import { getGenre, GENRE_ORDER } from '../src/wanshi/text/genres'
import { mortalAnswers, openingIdentity, mortalCreationCard, spiritRoots } from '../src/wanshi/genui/mortalCreation'
import { collectCreationComposition, validateCreationFieldValues } from '../src/wanshi/genui/creationContract'
import { creationRequestContract } from '../src/wanshi/core/creationRequestContract'
import { execTool } from '../src/wanshi/core/tools'
import { buildPulseContext, buildPulseContextFullScan } from '../src/wanshi/core/pulse'
import { listUnitNames } from '../src/wanshi/core/sectionSplitter'

const game = 'xianxia'
const profile = {姓名:'叶禾',性别:'女'}
test('仙侠首幕与恢复卡提供七项，保留自定出身和已确认的旧字段', () => {
  const fields = ['姓名','年龄','性别','灵根','出身','内在性格','外在性格']
  const panel = mortalCreationCard()
  assert.deepEqual(Object.keys(panel.state!),fields)
  assert.equal(collectCreationComposition(panel,panel.state!,game).ok,true)
  assert(creationRequestContract({genre:game}).genui.includes(JSON.stringify(panel)))
  const answer = mortalAnswers(openingIdentity({出身:'海边长大'},profile,true),profile)
  assert.deepEqual({...validateCreationFieldValues(game,answer).answers},{...profile,出身:'海边长大'})
  assert.equal(validateCreationAnswers(answer,getGenre(game)).identity,undefined)
  const old={field:'出身',value:'世家旁系'}
  assert.equal(validateCreationAnswers(profile,getGenre(game),old).identity,old)
  assert.equal(validateCreationAnswers(answer,getGenre(game),old).identity,undefined)
  assert(validateCreationFieldValues(game,{约定:'春分回家'}).ok)
  for(const 灵根 of spiritRoots)assert(collectCreationComposition(panel,{...panel.state,灵根},game).ok,灵根)
  for(const 年龄 of ['201','0','-3','十二三'])assert(!validateCreationFieldValues(game,{年龄}).ok)
  for(const genre of GENRE_ORDER.filter(id=>id!==game)){
    assert.deepEqual(openingIdentity({出身:'海边长大'},profile,false),profile)
    assert(!creationRequestContract({genre}).creation.includes('出身可自由写'))
  }
})

test('开局、续写、重试与无工具请求遵守同一套人物和授权规则，两种结算各用自己的格式',()=>{
  for(const settlement of [false,true])for(const full of [false,true])for(const mode of ['opening','normal','retry','minimal']){
    const ablation={...ABLATION_DEFAULT,settlement}
    const opening=mode==='opening'
    const state=newGameState(game)
    state.phase='life'
    state.character={...profile,出身:'旧窑场长大'}
    const input=opening?'仙侠':'我不去坊市，也不想炼丹。只想陪娘吃饭。'
    if(!opening) state.messages.push({role:'assistant',content:'雨停了。'})
    const c=requestContext(state,full,'A',input,'',[],undefined,undefined,undefined,undefined,'off',ablation,input,null,null,undefined,false,undefined,opening)
    const body=selectLifeContractView(c.required.contract,ablation,{
      cultivation:true,phase:'life',useTools:!full,opening,retry:mode==='retry',minimal:mode==='minimal',
      mind:false,airp:c.airpSignalHit,strategy:c.strategySignalHit,txSignal:c.txSignalHit,
    })
    const text=[body,c.required.genreRules,c.required.genui,c.required.contractFinal].join('\n')
    assert.match(text,/原创修仙世界/)
    assert.match(text,/消息发出不等于读过/)
    assert.match(text,/900–1500/)
    assert.doesNotMatch(text,/新目标、期限、代价三者齐备|市井｜|草木｜|迟早必须选择|获胜但须有代价|初始机缘|本卷钩子本卷还/)
    assert.equal(text.includes('首幕以创角进度'),opening)
    if(opening)assert(text.includes(settlement?'用名籍|键|值':'用 [角色] 键 :: 值'))
    assert.equal(text.includes('v2 结算传输层'),settlement)
  }
})

test('世界手册整章、分层和别名读取都隔离旧书地域与专属剧情',()=>{
  const st=newGameState(game)
  const logic=booksFor(game).read_world_logic
  assert.equal(Object.keys(logic).length,16)
  assert.equal(listUnitNames(logic.术语表,3).length,11)
  assert.equal(listUnitNames(logic.术语表,4).length,54)
  const read=(term:string)=>execTool(st,'read_world_logic',{section:'术语表',term})
  assert.match(read('升仙丸'),/当地药材/)
  assert(!read('筑基丹').includes('#### 灵石'))
  assert.match(read('炼气期'),/十三层/)
  const books=booksFor(game)
  assert.doesNotMatch(JSON.stringify([logic,books.read_story,books.read_plot]),/越国|黄枫谷|升仙大会是唯一|核原著|韩立|天赋给少量差异候选|出身由程序随机抽/)
})

test('日常满十二轮也不触发强制差事，快速与完整脉搏一致',()=>{
  const st=newGameState(game)
  st.phase='life'
  for(let i=1;i<=30;i++){
    st.messages.push({role:i%2?'user':'assistant',content:'吃茶。'})
    const pulse=buildPulseContext(st)
    assert.equal(pulse,buildPulseContextFullScan(st))
    assert.equal(!!pulse,i>=24)
    assert.doesNotMatch(pulse,/引爆|三者齐备/)
  }
})
