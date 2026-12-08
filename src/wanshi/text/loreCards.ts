import type { GameState } from '../types';

export const AUCTION_HOUSE_LORE = '【auction-house】大城拍卖行：大商盟开设；鉴定掌眼、渠道、安全带来溢价；大主顾按身家、修为入贵宾室，不与散客同堂。';

export type LoreCard = Readonly<{
  id: string;
  name: string;
  aliases: readonly string[];
  summary: string;
  phase: GameState['phase'];
  opening?: string;
  withAny?: readonly string[];
  priority: number;
}>;

export const LORE_CARDS: readonly LoreCard[] = [
  { id: 'foundation-pill', name: '筑基丹', aliases: [], phase: 'life', priority: 90,
    summary: '大宗门垄断炼制。基础功法练至七层以上再服用，方有望筑基，不保证突破。' },
  { id: 'basic-manual', name: '基础功法', aliases: [], phase: 'life', priority: 60,
    summary: '炼气以功法层数论深浅；同阶功法也有灵根适配之别，持有功法不等于掌握。' },
  { id: 'sect-enrollment', name: '升仙大会', aliases: [], phase: 'life', priority: 70,
    summary: '大宗门每隔数年开山门收徒，升仙大会上当场测验灵根资质。' },
  { id: 'sect-contribution', name: '宗门贡献点', aliases: ['贡献点'], withAny: ['宗门', '外门', '内门'], phase: 'life', priority: 60,
    summary: '任务、缴获、授业可换宗门贡献，贡献可换丹药、功法与灵地。' },
  { id: 'city-market', name: '大城坊市', aliases: [], phase: 'life', priority: 55,
    summary: '大城坊市禁制森严，有拍卖行与商盟总号，流通高阶宝物。' },
  { id: 'spirit-cave', name: '灵脉洞府', aliases: [], phase: 'life', priority: 50,
    summary: '洞府产权归宗门或势力，修士只有使用权；位置越高，灵气越足，租价越高。' },
  { id: 'alchemist', name: '炼丹师', aliases: [], withAny: ['丹方', '炉火'], phase: 'life', priority: 45,
    summary: '炼丹师地位尊崇，丹方与炉火皆是传承。' },
] as const;
