// First-screen genre identity only: id/label/category/aliases/fields/currencies.
// Full rules/openings/tradeoffs stay in genres.ts and load with the picker or
// the send path. tests/genre-meta.mjs asserts this projection never drifts
// from the canonical catalogue.
import type { GenreCategory } from './catalog/entry';

export type GenreId = string;
export interface GenreMeta {
  id: string; label: string; category: GenreCategory;
  aliases: readonly string[]; fields: readonly string[]; currencies: readonly string[];
}
export const GENRE_META: readonly GenreMeta[] = [{"id":"xianxia","label":"仙侠","category":"东方幻想","aliases":["修仙","修真"],"fields":["姓名","年龄","性别","灵根","出身","内在性格","外在性格"],"currencies":["下品灵石","中品灵石","上品灵石"]},{"id":"east-rule-horror","label":"规则怪谈","category":"恐怖怪谈","aliases":["规则异闻","守则惊悚"],"fields":["姓名","守则版本"],"currencies":["工牌余额","交班券"]},{"id":"modern-romance","label":"现代言情","category":"情感关系","aliases":["都市言情","成年恋爱"],"fields":["姓名","相识缘由","相处边界"],"currencies":[]},{"id":"historical-romance","label":"古代言情","category":"情感关系","aliases":["古风言情","古代恋情"],"fields":["姓名","往来名目","性别"],"currencies":[]},{"id":"youth-romance","label":"青春恋爱","category":"情感关系","aliases":["青涩初恋","同窗心事"],"fields":["姓名","共同活动","升学去向"],"currencies":[]},{"id":"apocalypse-survival","label":"末世求生","category":"灾难冒险","aliases":["废土求生","生存","末日"],"fields":["姓名","应急专长","已有同伴"],"currencies":[]},{"id":"criminal-investigation","label":"刑侦","category":"悬疑犯罪","aliases":["刑事调查","警务推理"],"fields":["姓名","调查优先项"],"currencies":[]},{"id":"east-city-abilities","label":"都市异能","category":"东方幻想","aliases":["现代异能","城市超常"],"fields":["姓名","感应记录"],"currencies":["积分券","通行证"]},{"id":"east-haunted-tales","label":"灵异怪谈","category":"恐怖怪谈","aliases":["幽灵传闻","亡者异闻"],"fields":["姓名","录音原件","档案申请"],"currencies":["寄存费","旧档编号"]},{"id":"post-apocalyptic-rebuilding","label":"末世重建","category":"灾难冒险","aliases":["废土重建","灾后重建","文明复原"],"fields":["姓名","能修复的设施","重建后想保留的旧制度"],"currencies":[]},{"id":"history-court-politics","label":"朝堂权谋","category":"历史古代","aliases":["朝局博弈","官场权术"],"fields":["姓名","证人名籍","账册封存"],"currencies":["候议钱","誊录纸"]},{"id":"entertainment","label":"娱乐圈","category":"现代现实","aliases":["演艺行业","片场职场"],"fields":["姓名","公开边界"],"currencies":["元"]},{"id":"marriage","label":"婚恋家庭","category":"情感关系","aliases":["伴侣生活","婚姻日常"],"fields":["姓名","伴侣阶段","共同责任"],"currencies":["元"]},{"id":"business","label":"商战创业","category":"现代现实","aliases":["创业经营","商业博弈"],"fields":["姓名","融资底线"],"currencies":["元"]},{"id":"history-court-drama","label":"历史正剧","category":"历史古代","aliases":["朝代正剧","官场纪事"],"fields":["姓名","仓簿封签","临时仓牌"],"currencies":["官票","仓粮券"]},{"id":"wuxia","label":"武侠","category":"东方幻想","aliases":["江湖","武林"],"fields":["姓名","性别","年龄"],"currencies":["文钱","银两"]},{"id":"campus","label":"校园成长","category":"现代现实","aliases":["学生成长","社团生活"],"fields":["姓名","学期目标"],"currencies":[]},{"id":"espionage","label":"谍战","category":"悬疑犯罪","aliases":["情报风云","战时谍影"],"fields":["姓名","保全对象"],"currencies":[]},{"id":"social-mystery","label":"社会派悬疑","category":"悬疑犯罪","aliases":["社会推理","现实悬疑"],"fields":["姓名","公开责任"],"currencies":[]},{"id":"psychological-mystery","label":"心理悬疑","category":"悬疑犯罪","aliases":["心理推理","记忆悬疑"],"fields":["姓名","往事关联","核对边界"],"currencies":[]},{"id":"forensics","label":"法医","category":"悬疑犯罪","aliases":["法医学鉴定","法医推理"],"fields":["姓名","受托问题"],"currencies":[]},{"id":"online-game","label":"网游","category":"游戏竞技","aliases":["多人网游","虚拟公会"],"fields":["姓名","生活专精"],"currencies":["港券"]},{"id":"esports","label":"电竞","category":"游戏竞技","aliases":["电子竞技","职业联赛"],"fields":["姓名","报名席位"],"currencies":[]},{"id":"treasure-expedition","label":"探险寻宝","category":"灾难冒险","aliases":["探险考察","遗迹寻宝","宝藏冒险"],"fields":["姓名","擅长辨认的线索","要寻找的失落之物"],"currencies":[]}];
const byId = new Map(GENRE_META.map(g => [g.id, g]));
export function findGenreMeta(id?: unknown): GenreMeta | undefined {
  if (id === undefined || id === 'xianxia') return byId.get('xianxia');
  return typeof id === 'string' ? byId.get(id) : undefined;
}
export function getGenreMeta(id?: unknown): GenreMeta {
  return findGenreMeta(id) ?? byId.get('xianxia')!;
}
export function isXianxia(id?: unknown): boolean {
  return id === undefined || id === 'xianxia';
}
