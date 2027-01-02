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
    summary: '丹药助破关，不保证筑基。取得难易看当地药材、丹方、炉火和流通渠道。' },
  { id: 'basic-manual', name: '基础功法', aliases: [], phase: 'life', priority: 60,
    summary: '炼气以功法层数论深浅；同阶功法也有灵根适配之别，持有功法不等于掌握。' },
  { id: 'sect-enrollment', name: '开山收徒', aliases: ['升仙大会'], phase: 'life', priority: 70,
    summary: '各地收徒的时节与规矩不同。测过资质、获准入门和正式拜师分别成立。' },
  { id: 'sect-contribution', name: '宗门贡献点', aliases: ['贡献点'], withAny: ['宗门', '外门', '内门'], phase: 'life', priority: 60,
    summary: '若有此制，授业、劳务、缴获等可记贡献。能换何物取决于门规和存量。' },
  { id: 'city-market', name: '大城坊市', aliases: [], phase: 'life', priority: 55,
    summary: '禁制、商盟和拍卖行各有来历。能见到什么货，取决于当地物产与商路。' },
  { id: 'spirit-cave', name: '灵脉洞府', aliases: [], phase: 'life', priority: 50,
    summary: '区分所有权、租用权与借住。灵脉走向、聚灵阵和禁制会影响身价。' },
  { id: 'alchemist', name: '炼丹师', aliases: [], withAny: ['丹方', '炉火'], phase: 'life', priority: 45,
    summary: '炼丹师地位尊崇，丹方与炉火皆是传承。' },
] as const;
