import type { MechanismId } from '../text/mechanisms'

type Heading = { id:string; label:string; aliases:readonly string[] }
// The cover uses the very same interpretation as the writer, without importing
// any world rules, setting templates, or LLM clients into the first screen.
const keywords:Record<string,string[]> = {
  刑侦:['刑警','警方','真凶','凶手','侦破','探长','重案组','刑事案件','连环案','追凶','警探','被害人','警局','刑警队','刑事','破案','查案','探案','侦探','命案','失踪案','悬案','失窃案','凶案','谋杀案'],
  仙侠:['修仙','修真','剑仙','仙门','飞升','炼气'], 武侠:['侠客','大侠','剑客'],
  商战创业:['创业','经商','开店','开一家','开家','开了家','开了间','开个店','做生意','创办','经营一家','店主','进货','卖货','餐馆老板','创业者','融资','大老板'],
  校园成长:['校园','高中生','大学生','高考','转校生','高三','新学期','大一新生','毕业班'], 末世求生:['末日','丧尸','废土','末世'],
  末世重建:['重建文明','灾后重建'], 娱乐圈:['演员','影帝','明星','女团','拍电影','歌手'],
  都市异能:['超能力','异能者'], 历史正剧:['古代','大唐','大明','大宋','古人'],
  朝堂权谋:['皇帝','宫斗','权臣','丞相','皇子'], 网游:['虚拟游戏','全息游戏'],
  现代言情:['恋爱','霸总','爱情','言情'], 古代言情:['王妃','古言','和亲'], 青春恋爱:['校园恋爱','初恋','暗恋'],
  婚恋家庭:['婚姻','结婚','离婚'], 谍战:['卧底','间谍','特工'], 电竞:['职业选手','职业战队'],
  法医:['尸检','验尸','解剖室','死亡时间'], 规则怪谈:['怪谈规则','诡异守则','生存守则','异常规则'], 灵异怪谈:['撞鬼','鬼怪','捉鬼','闹鬼'],
  探险寻宝:['探险','考古','寻宝','宝藏'], 社会派悬疑:['悬疑','推理'], 心理悬疑:['失忆','心理医生'],
}
// A scene often has no genre word at all. These are situations, not
// alternative story seeds: map to the existing catalogue, never rewrite the line.
const situations:[string,RegExp][]=[
  ['刑侦',/(?:法医|警察|警方|警局|案件|报案|凶手|嫌疑人|失踪|密室|死者).{0,14}(?:查|追踪|尸|凶|线索|谜|案|遇害|下落)|(?:追查|侦查|侦破|调查|追踪|查明|查清).{0,14}(?:真相|死因|案|谋杀|失踪|嫌疑人)/],
  ['规则怪谈',/(?:纸条|墙上|门上|电梯|告示|手册|学校|公寓|酒店|宿舍|守则).{0,18}(?:规则|禁止|不许|千万不要|绝不能)/],
  ['都市异能',/(?:只有我|我能|我可以|我突然|每个人|全世界|整座城).{0,16}(?:读心|暂停|看见|听见|消失|停止|预知|倒流|隐身|瞬移|穿墙|动弹|回溯|预测未来)|(?:读心术|预知未来|瞬间移动|暂停时间|时间静止|能听到.{0,6}心声)/],
  ['末世求生',/(?:最后一个|只剩我|只剩下我).{0,9}(?:人类|幸存者|活人|活着|活下去)|(?:世界|地球|城市|人类).{0,6}(?:毁灭|荒芜|沦陷|覆灭)/],
  ['商战创业',/(?:开|经营|继承|盘下|接手|接下|打理|守着).{0,9}(?:店|咖啡馆|茶馆|面馆|酒馆|公司|客栈|书屋|工厂)/],
  ['武侠',/(?:仗剑|镖局|押镖|刀客|武林|剑谱|习武|行侠)/],
  ['仙侠',/(?:渡劫|灵根|御剑|筑基|修炼成仙|宗门弟子|踏上仙途)/],
  ['校园成长',/(?:入学|开学|大学|小学|初中|高中|新生|重读|转学|复读|上学|考试|期末|毕业).{0,9}(?:校园|同学|学校|班|年级|考|天|日|课堂|宿舍|典礼)|(?:重返|回到|来到|考上|转到|刚进|走进|醒在).{0,8}(?:大学|小学|高中|初中|课堂|教室|学校)/],
  ['古代言情',/(?:赐婚|替嫁|退婚|王爷|和离|侯府)/],
  ['历史正剧',/(?:回到|来到|穿越|醒在|身处|生在|活在|重回).{0,7}(?:[唐宋元明清汉晋秦隋]朝|大秦|三国|战国|春秋|民国|古代)/],
  ['心理悬疑',/(?:我|自己).{0,10}(?:丢失记忆|失去记忆|忘了自己|没有记忆|不记得自己)|(?:另一个我|另一个自己|寄给自己的信)/],
  ['社会派悬疑',/(?:未解之谜|谜团|失踪|人间蒸发|离奇死亡|一桩旧事|不在场证明|一封匿名信|神秘来信)/],
  ['灵异怪谈',/(?:已故|去世|死去).{0,12}(?:电话|消息|回来|敲门|站在|回家)|(?:阴阳眼|冥婚|荒宅|鬼魂|幽灵|凶宅)/],
  ['现代言情',/(?:喜欢的人|谈一场|重逢|心动|前任|相亲|分手|表白|爱上)/],
]
const mechanisms: [MechanismId,string][] = [['time-loop','时间循环'],['infinite','无限流'],['transmigration','快穿'],['time-travel','穿越'],['rebirth','重生'],['system','系统'],['harem','后宫']]
const loop = /(?:这|那|同一|每|前一)一?(?:天|日|夜|晚|小时|个清晨).{0,12}(?:重演|重启|重置|一遍又一遍|反复开始|回到原点)|每[次天回].{0,10}(?:醒来|睁眼|午夜|零点|钟响).{0,12}(?:回到|重来|重置|重复|还是|同一)|(?:一觉醒来|醒来后|睁开眼).{0,10}(?:又是|又回到|仍是|还是昨天|还是同一)|(?:反复|不断|每次|总是).{0,6}(?:回到|经历|重过).{0,6}(?:清晨|早上|那天|同一)|时间(轮回|回溯|回环|重置|倒流|回返)|死后.{0,8}(回到|重来)|(?:困[在进]?|重复|重过|重来|重回|回到|反复|循环|被困于).{0,6}(?:同一天|同一个早晨|同一晚|这一天|今天|昨天)|(?:这一天|同一天|每天|每次|每当).{0,16}(?:循环|重置|重来|重新开始|又回到|都会回到|就回到|重复)/
const negative = /(?:不想|不要|别|并非|不是|不带|不玩|取消|拒绝|不需要|没有|不加|无)(?:再|要|当|做|是|成为|玩|写|来|加入|成为一名|演|个|有|的|一名|一个){0,3}$/
const positive = (text:string,term:string) => {
  let pos = text.indexOf(term)
  while(pos>=0) {
    if (!negative.test(text.slice(Math.max(pos-12,0),pos))) return true
    pos=text.indexOf(term,pos+term.length)
  }
  return false
}
export function premise<T extends Heading>(text:string, headings:readonly T[],fixed='') {
  const line=text.trim()
  let genre = fixed ? headings.find(g=>g.id===fixed) : undefined
  if (!fixed && line) {
    let score=0
    for (const g of headings) {
      for(const term of [g.label,...g.aliases,...(keywords[g.label]||[])]) {
        if (term.length<2 || !positive(line,term)) continue
        // Prefer an explicit subject to a background word ("刑侦，重返校园").
        const prefix=line.slice(0,line.indexOf(term))
        const role=/(?:我是|我叫[^，。]+，是|我想当|我想做|当上|我想成为|我要当|扮演|身为|作为|主角是)(?:个|一名|一个|一位|位|名|的)?[男女]?$/.test(prefix)
        const label=term===g.label
        const weight=term.length+Number(label)*2+Number(line.startsWith(term))*(label?8:3)+Number(role)*6
        if (weight>score){genre=g;score=weight}
      }
    }
  }
  if(!fixed && !genre && line) {
    const situation=situations.find(([,pattern])=>{
      const match=line.match(pattern)
      return match && positive(line,match[0])
    })
    if (situation) genre=headings.find(g=>g.label===situation[0])
  }
  const repeatedDay = line.match(loop)
  const mode = mechanisms.find(([id,label])=>positive(line,label) &&
    (id!=='system'|| /系统流|带着系统|获得.{0,4}系统|觉醒.{0,4}系统|绑定.{0,4}系统|(?:^|[＋+，,、/\s])系统(?:[，,、。\s]|$)/.test(line))) ??
    (repeatedDay && positive(line,repeatedDay[0]) && !/(?:不想|不要|不是|没有|拒绝).{0,4}(?:循环|同一天|重演|重来)/.test(line) ? mechanisms[0] : undefined)
  // A time loop can be the whole premise. Use the catalogue's memory
  // mystery only when no explicit setting or role was supplied.
  if (!fixed && !genre && mode?.[0]==='time-loop' && !/不要.{0,4}悬疑/.test(line))
    genre=headings.find(g=>g.label==='心理悬疑')
  return {genre, mechanism:mode?.[0], mechanismLabel:mode?.[1]}
}

export function identityIn(line:string) {
  const name=line.match(/(?:我叫|我名叫|我的名字(?:是|叫)|(?:^|[，,、；;。\s])(?:姓名[：:]?|名字(?:是|叫)|名叫)|叫我|主角(?:名)?叫|请叫我)\s*[「“"']?([\p{Script=Han}]{2,4}?|[a-zA-Z]{2,20})(?=[」”"'，。！？、,：:；;\s]|$|是(?:一名|个|一个|位|男|女)|今年|性别|想当|想做|被困|[男女]，)/u)?.[1]
    ?? line.match(/(?:^|[，,、。\s])(?:我是)?([\p{Script=Han}]{2,4})[，,、\s]+[男女](?=警|刑警|侦探|法医|学生|性|[，,、。\s]|$)/u)?.[1]
  const gender=line.match(/(?:性别[：:]?\s*|(?:我是|我当|我想当|我想做|我想成为|主角是|扮演|(?:^|[，,、；;。\s])(?:是|做|当|作为|成为))(?:一名|个|一个|位|一位)?|^|[，,、\s])([男女])(?=性|生|孩|警|刑警|侦探|法医|学生|主角?|子|[，,。、\s]|$)/u)?.[1]
  return {name: name && !/^(?:随便|随机|男生|女生|刑警|侦探|我是|主角|叫什么|姓名|名字|时间循环|随便起|随便取|你决定|给我起|你来取|随机生成|无所谓)$/.test(name) ? name : undefined,gender}
}
