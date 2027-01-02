// 程序化开局去同质化签（零额外 API 调用、零存储、回放幂等）
// 直接复用 nameGenerator.ts（唯一命名引擎）+ GameState.worldSeed 确定性派生：
// 同一存档重试/回放结果一致，每次新开局自动换一套姓名/配角姓氏/时段/场域/感官。
// 仅在人生首幕（还没有任何正文回复）注入 buildFactAnchor，第 2 幕起零开销。
import type { GameState } from '../types';
import { isXianxia } from '../text/genreMeta';
import { collectUsedNames, generateNames, pickDistinctSurnames } from './nameGenerator';

const TIMES = [
  '天刚蒙蒙亮的卯初',
  '日头斜照的辰末',
  '午后闷热的未时',
  '集市将散的酉初',
  '暮色刚落的戌初',
  '万籁俱寂的子初',
  '寒霜未退的寅末',
  '大雨初歇的巳时',
] as const;

const XIANXIA_SENSORY = [
  '地火室传出的热浪与药鼎微苦气',
  '灵茶刚冲开时散出的清气',
  '朱砂符墨混着灵纸的微凉气息',
  '山间灵雾沾上衣袖的微寒',
  '旧阵盘低鸣与石面微光',
  '玉简贴近眉心时的丝丝凉意',
  '灵矿碎石在日光下泛出的微光',
  '炼器炉余火与铁屑焦气',
] as const;

const MODERN_SENSORY = [
  '刚印出来的热纸油墨味',
  '消毒水混着廉价速溶咖啡味',
  '楼下早餐铺油条和豆浆的热气',
  '空调吹出的干燥灰尘味',
  '雨后沥青路面升起的土腥味',
  '旧纸箱受潮后的闷味',
  '自动贩卖机嗡嗡的低鸣与冷白光',
  '橘子皮刚剥开时的酸甜气',
] as const;

const XIANXIA_VENUES = [
  '宗门外门执事堂前',
  '修仙坊市灵材交易行',
  '地火炼丹室的值房外',
  '灵药圃灵田的验药坪',
  '灵石矿脉外围的验矿亭',
  '藏经阁外廊的换卷长案',
  '坊市修补残阵与法器的摊位',
  '宗门灵兽园外栅的饲喂场',
  '升仙会外围的测灵广场',
  '跨州飞舟泊位的登船台',
  '荒山古修洞府的禁制外',
  '地下拍卖行偏厅的验资桌',
] as const;

const XIANXIA_AGES = [16, 17, 19, 20, 21, 25, 27, 29, 31, 34, 37] as const;

const DETECTIVE_TIMES = [
  '05:18', '07:09', '08:34', '10:45', '13:20', '16:52', '19:25', '22:48',
] as const;

const DETECTIVE_VENUES = [
  '公交总站调度室',
  '市档案馆地下一层',
  '24小时便利店夜班库房',
  '医院急诊留观走廊',
  '老邮局分拣大厅',
  '跨江大桥旧收费亭',
  '中学老实验楼器材室',
  '城中村修车铺卷帘门内',
] as const;

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function pick<T>(arr: readonly T[], seed: string, salt: string): T {
  return arr[fnv1a32(`${seed}|${salt}`) % arr.length];
}

function isFirstLifeTurn(st: GameState): boolean {
  if (st.phase !== 'life') return false;
  const start = (st.timeline?.boundary ?? -1) + 1;
  for (let i = start; i < st.messages.length; i++) {
    if (st.messages[i]?.role === 'assistant') return false;
  }
  return true;
}

function hasCharField(st: GameState, key: string): boolean {
  const v = st.character?.[key];
  return typeof v === 'string' && v.trim().length > 0;
}

/** 生成人生首幕的轻量正向随机签；非首幕返回空串（零额外 token）。 */
export function buildOpeningDiversityHint(st: GameState): string {
  if (!isFirstLifeTurn(st)) return '';
  const seed = (st.worldSeed && st.worldSeed.trim())
    || `${st.genre ?? 'default'}|${st.identityDraw ?? ''}|${st.messages.length}`;
  const xianxia = isXianxia(st.genre);
  const detectiveLike = /detective|crime|mystery|loop|刑侦|循环|推理/i.test(String(st.genre ?? ''));
  const used = collectUsedNames(st);
  const heroGender = st.character?.['性别'] === '女' ? '女' : st.character?.['性别'] === '男' ? '男' : '不限';
  const npcSurnames = pickDistinctSurnames(3, `${seed}|npc-sn`, used);
  const parts: string[] = [];

  if (!hasCharField(st, '姓名')) {
    const [heroName] = generateNames({
      kind: '人物',
      style: xianxia ? '清雅' : '现代',
      gender: heroGender,
      count: 1,
      seed: `${seed}|hero`,
      exclude: used,
    });
    if (heroName) parts.push(`主角参考名「${heroName}」`);
  }
  parts.push(`配角优先用姓氏「${npcSurnames.join('、')}」`);

  if (xianxia) {
    if (!hasCharField(st, '年龄')) parts.push(`参考年龄 ${pick(XIANXIA_AGES, seed, 'age')} 岁`);
    parts.push(`切入时段「${pick(TIMES, seed, 'time')}」`);
    parts.push(`切入场域「${pick(XIANXIA_VENUES, seed, 'venue')}」`);
    parts.push(`氛围感官「${pick(XIANXIA_SENSORY, seed, 'sense')}」`);
  } else if (detectiveLike) {
    parts.push(`起手时刻「${pick(DETECTIVE_TIMES, seed, 'd-time')}」`);
    parts.push(`起手地点「${pick(DETECTIVE_VENUES, seed, 'd-venue')}」`);
    parts.push(`氛围感官「${pick(MODERN_SENSORY, seed, 'd-sense')}」`);
  } else {
    parts.push(`切入时段「${pick(TIMES, seed, 'time')}」`);
    parts.push(`氛围感官「${pick(xianxia ? XIANXIA_SENSORY : MODERN_SENSORY, seed, 'sense')}」`);
  }

  return `本局开局随机签（程序生成，玩家已填项一律以玩家为准）：${parts.join('｜')}。`;
}

/** 每轮预摇的轻量备用名签池（0 毫秒、0 工具往返；已用名自动轮换剔除）。
 *  日常起新名直接从中择取；仅在锁姓/锁辈分字/特殊风格时才调用 gen_name。 */
export function buildNameReserveHint(st: GameState): string {
  if (st.phase !== 'life') return '';
  const turn = st.messages.length;
  const seed = `${st.worldSeed?.trim() || st.genre || 'default'}|reserve|t${turn}`;
  const xianxia = isXianxia(st.genre);
  const used = collectUsedNames(st);
  const people = generateNames({
    kind: '人物',
    style: xianxia ? '清雅' : '现代',
    count: 4,
    seed: `${seed}|p`,
    exclude: used,
  });
  if (!xianxia) {
    return people.length
      ? `备用新名（0延迟直接取用；锁姓/换风格再调 gen_name）：人物 ${people.join('、')}。`
      : '';
  }
  const sects = generateNames({ kind: '宗门', count: 2, seed: `${seed}|s`, exclude: used });
  const places = generateNames({ kind: '地点', count: 2, seed: `${seed}|pl`, exclude: used });
  const manuals = generateNames({ kind: '功法', count: 1, seed: `${seed}|m`, exclude: used });
  const artifacts = generateNames({ kind: '法宝', count: 1, seed: `${seed}|a`, exclude: used });
  const pills = generateNames({ kind: '丹药', count: 1, seed: `${seed}|d`, exclude: used });
  const dao = generateNames({ kind: '道号', count: 2, seed: `${seed}|dao`, exclude: used });
  const shops = generateNames({ kind: '坊市', count: 1, seed: `${seed}|sh`, exclude: used });
  const parts = [
    people.length ? `人物 ${people.join('、')}` : '',
    dao.length ? `道号 ${dao.join('、')}` : '',
    sects.length ? `宗门 ${sects.join('、')}` : '',
    places.length ? `地名 ${places.join('、')}` : '',
    manuals.length ? `功法 ${manuals.join('、')}` : '',
    artifacts.length ? `法宝 ${artifacts.join('、')}` : '',
    pills.length ? `丹药 ${pills.join('、')}` : '',
    shops.length ? `坊市 ${shops.join('、')}` : '',
  ].filter(Boolean);
  return parts.length
    ? `备用新名（本地已去重，0延迟直接择取；需锁姓/锁辈分字/魔道或市井等特殊风格再调 gen_name）：${parts.join('｜')}。`
    : '';
}
