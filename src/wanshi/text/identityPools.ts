// 身份池（v1.3.114）：身份不再让玩家选，改成程序随机抽。
// 每个池子是一题材的身份字段名 + 抽取选项；没有身份字段的题材不在这里，
// 程序不抽，创角表单里也没有身份这一项。
// 铁律（v1.3.133）：身份只跟世界走，玩法不给身份。玩法只定故事按什么结构
// 推进，不给具体身份、制度、名词——后宫玩法以前带入宫身份池（嫔/宫女/
// 太监/侍卫），修仙世界抽到宫女，模型两头对不上、创角轮想一万字也写不出
// 正文；玩法身份池已删，身份一律按世界抽。
// 剪池子的规矩只有一条：这个身份能不能推动本类型剧情——有没有资源、关系、
// 冲突、债，能不能接进本类型核心矛盾。不能的就删（仙侠的坊市人家就是这么删的：
// 凡人市井身份，跟修仙剧情接不上；凡俗入道留着，凡人入道本身就是修仙经典开局）。
// 一个身份在某个题材没用，在另一个题材可能有用（工匠在末世重建里有用，
// 在修仙里没用），所以按题材判，不是一刀切。
export interface IdentityPool {
  /** 身份字段名，用世界给的原名（出身 / 家户身份 / 聚落身份……） */
  field: string;
  /** 抽取选项（已按“能不能推动本类型剧情”剪过） */
  options: readonly string[];
}

export const IDENTITY_POOLS: Readonly<Record<string, IdentityPool>> = {
  // 仙侠：坊市人家已剪（凡人市井身份，跟修仙剧情接不上）；凡俗入道留着。
  xianxia: { field: '出身', options: ['宗门嫡传', '世家旁系', '散修', '凡俗入道'] },
  wuxia: { field: '出身', options: ['门派', '世家', '散人', '镖局'] },
  'historical-romance': { field: '家户身份', options: ['嫡', '庶', '旁支', '外来'] },
  'history-farming': { field: '出身', options: ['本村', '外来', '逃荒'] },
  'post-apocalyptic-rebuilding': { field: '聚落身份', options: ['管理', '工匠', '农户', '外来'] },
  'treasure-expedition': { field: '考察身份', options: ['领队', '学者', '向导', '赞助'] },
  'online-game': { field: '公会身份', options: ['会长', '保管员', '会员', '散人'] },
  'social-mystery': { field: '调查身份', options: ['记者', '警察', '律师', '普通人'] },
  espionage: { field: '战时职务', options: ['情报员', '电台员', '联络员', '掩护'] },
  entertainment: { field: '演艺岗位', options: ['演员', '歌手', '主持', '练习生'] },
  campus: { field: '校园职务', options: ['班委', '社团', '课代表', '普通'] },
  esports: { field: '赛场职责', options: ['队长', '选手', '分析师', '替补'] },
  'criminal-investigation': { field: '办案分工', options: ['刑侦', '技侦', '法医', '内勤'] },
  forensics: { field: '鉴定岗位', options: ['法医', '助手', '技术员'] },
  business: { field: '创始分工', options: ['技术', '市场', '运营', '财务'] },
  'east-city-abilities': { field: '物业门禁', options: ['业主', '租客', '访客'] },
  'east-rule-horror': { field: '门禁点名', options: ['值班', '访客', '留宿'] },
};

export function getIdentityPool(genreId: string | undefined): IdentityPool | undefined {
  if (!genreId) return undefined;
  return IDENTITY_POOLS[genreId];
}
