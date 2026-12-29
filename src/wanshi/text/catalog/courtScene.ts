// Genre-specific levers. They select previous observations, never authorize
// a transfer or invent an office. Each row may have a different audience.
const pressures=[
  {when:/奏|呈|递|上书|面圣|廷议|弹劾|朝会|进宫|请旨|上殿|批红|诏|御前/,
   find:/门禁|腰牌|宫门|印信|封驳|留中|扣下|递进|退回|奉旨|经手|尚未呈|御前|通政|当值/,
   check:'谁能把这句话送进去，谁能压下？交给中间人不等于上达，批示不等于已经照办。'},
  {when:/作证|证人|口供|署名|落名|押名|验封|签|画押|联名|翻供|出面|招认|指认|对质|供词|认罪|认账/,
   find:/不敢|不肯|不愿|拒绝|撤回|灭口|家眷|家小|牵连|担保|保人|连坐|署名|押名|落名|私下|画押|作证/,
   check:'私下肯讲和当众具名之间，谁会遭殃？看承担风险的人有没有得到可信的新保障，承诺保护不是人已安全。'},
  {when:/调兵|放粮|开仓|拨|赈|军饷|出城|封城|押送|启程|查封|调卷|查账|封存/,
   find:/兵符|库钥|关防|勘合|封条|原册|钥匙|印绶|封存|出城|时辰|落锁|押运|缺粮|粮仓/,
   check:'权力落到最后一个经手人手里才算数。按已有的凭据、人手、距离和时辰处理，别为拦人临时发明手续。'},
  {when:/任命|辞|去职|罢免|复职|举荐|举用|上任|回京|起复|领命|接任|推举|人选|结局|结束整局/,
   find:/辞官|辞呈|请辞|告老|丁忧|革职|停职|罢免|撤职|不受|不就|回避|拒绝|保举|举荐|起复|复职|准奏|驳回/,
   check:'举荐、本人愿受、任命下达是不同的事。前人离位不使旧人自动起复，结局不必填满每个空缺。'}
]

export function courtScene(genre:unknown,action:string,scenes:readonly {index:number;lines:string[]}[]) {
  if (genre!=='history-court-politics' && genre!=='history-court-drama') return
  const selected=pressures.filter(p=>p.when.test(action))
  // Keep conditions attached to the speaker's own refusal. Agreement to
  // forward a document must not also clear the obligation to attest it.
  const recent=scenes.slice(0,3).flatMap(s=>s.lines).join('\n')
  const related=selected.length>0 || /簿|底本|拓纸|册|印泥|内侍|文书|朱笔|执笔|门禁|腰牌|木牌|令牌|兵符|钥匙|印信|等候|候着/.test(action)
  if (!related) return
  if (/押名|落名|具结|画押/.test(recent) && !selected.includes(pressures[1])) selected.push(pressures[1])
  const succession=/任命|改字|底本|清本|监押|授官|就任|结局|结束整局/.test(action)
  const material=scenes.find(s=>s.lines.some(l=>/改字|改姓|易名|冒名|涂改|篡改|改成了?[“「]|名字.{0,10}空/.test(l)))
  if (succession && material && scenes.some(s=>s.lines.some(l=>/任命|授官|上任|就任|任职|任免/.test(l)))) {
    selected.unshift({when:/.*/,find:/改字|改姓|易名|冒名|涂改|篡改|改成了?[“「]|名字.{0,10}空/,
      check:'先辨空的是经手栏、改字人署押，还是受任人姓名。前两项未明不必然妨碍查清人选。受任人仍有歧义时只能暂缓，或由有权者明令依哪份无歧义的底本、用哪个名字。不能让空名任命生效。用最终能不能领印、上任来收束，不拿感想代替处置。'})
  }
  if (/木牌|腰牌|令牌|兵符|印信|钥匙/.test(recent)) {
    selected.push({when:/.*/,find:/木牌|腰牌|令牌|兵符|印信|钥匙|接牌|还牌|交回|归还/,
      check:'按先后核对同一物件最后一次交接。已经接走的东西，交回前原主手里没有；同幕递出后也一样。不得补造第二件来填漏洞。'})
  }
  if (!selected.length) return
  const seen=new Set<string>()
  return selected.slice(0,4).map(p=>{
    const rows:{消息序号:number;原文:string}[]=[]
    for (const {index,lines} of scenes) {
      const at=lines.findLastIndex(l=>p.find.test(l))
      if (at<0) continue
      const excerpt=lines.slice(Math.max(0,at-1),at+2).join('\n')
      if (excerpt.length>210 || seen.has(excerpt)) continue
      seen.add(excerpt)
      rows.push({消息序号:index+1,原文:excerpt})
      if (rows.length===2) break
    }
    return {处境:p.check,旁证非共有知识:rows.reverse()}
  })
}
