import { mortalWorld } from './worlds/mortal';
import { WORLD_WORD_TABLES } from './worldTables';
import { type Genre, groupGenreEntries } from './catalog/entry';
import { east } from './catalog/east';
import { history } from './catalog/history';
import { modern } from './catalog/modern';
import { relations } from './catalog/relations';
import { mystery } from './catalog/mystery';
import { fantasy } from './catalog/fantasy';
import { future } from './catalog/future';
import { adventure } from './catalog/adventure';
import { structures } from './catalog/structures';
import { first } from './catalog/first';

export { GENRE_CATEGORIES, type Genre, type GenreCategory } from './catalog/entry';

export type { GenreId } from './genreMeta';
export { isXianxia } from './genreMeta';

const original = {
  xianxia: mortalWorld,
  wuxia: {
    id: 'wuxia', label: '武侠', category: '东方幻想', aliases: ['江湖', '武林'],
    fields: ['姓名', '性别', '年龄'],
    useCreation: '身手决定可行动作，出身决定谁认得你。', decision: '选择用身手解决眼前困难，还是用人情取得长远的机会。',
    currencies: ['文钱', '银两'],
    tradeoff: '江湖（没有修仙）：想赢一场、保住一条命，还是让一个人此后肯替你说话？',
    openings: [
      { name: '药铺落闩', text: '你带着师门最后一份错招手稿来换止痛药。掌柜曾被师门赶走，只肯当面验稿；抄手隔门喊出师兄的名字，手里还攥着求救的血布。药铺马上落闩，掌柜不能让抄手进门。先写清你急需这剂药、抄手为何来找你，以及掌柜避谁。谁都不必答应交易。' },
      { name: '擂台前的供词', text: '赢下今日的擂台能让你以本名回师门。唯一愿为师父作证的修伞人认出了你的起手式，托你趁点名之前带他去公所。他不肯登台，因为保人还在台主手里；再唱一次名就算弃擂。先让敲锣、修伞人收摊和师门席上的空位同时入戏。' },
    
      { name: '镖里有违禁品', text: '镖里有违禁品，押了要被官府查，不押要赔违约金。该还的债：押与不押，都要担责。' },
      { name: '仇家', text: '仇家找上门，打赢了要结更深的仇，打输了要丢命。该还的债：打与谈，都要付出代价。' },
      { name: '担保', text: '朋友要你担保，保了他跑了算你的，不保朋友要翻脸。该还的债：保与不保，都要欠人情。' },
      { name: '比武', text: '比武赢了要得罪对方门派，输了要丢自家门派名声。该还的债：赢与输，都要付出代价。' },],
    rules: `这是有身体极限的江湖。本局的力量只有武功：内功、招式、兵器、轻功，练到头也只是凡人身体的极限，钱只认文钱银两。武学出自授艺、实练和改招，声望依靠具体见证和传话。定下本局身手尺度后保持一致，伤势、地形、体力和人数可压过名声与技艺。伤重会拖累下一场，休养需要时间和照料。一场胜负不能自动赢得证言、亲近或师门承认。江湖人情记清谁欠谁、因何欠、谁肯担保。用银钱、药材、信物或口头约定交易。

**世界骨架：**地理：江湖 / 门派 / 镖局 / 酒楼 / 客栈 / 边关；势力：门派 / 世家 / 帮会 / 朝廷 / 散人；力量：内功+招式+兵器+轻功，身体有极限，伤重会拖累下一场；经济：文钱/银两为货币，药材/兵器/马匹可交易；时间：按江湖大会/比武/押镖走，伤病需时间休养

**后台状态锚（按需维护，不在正文报账）：**身手：内功+招式+兵器+伤势；人情：谁欠谁+因何欠+谁担保；声望：见证人+传话版本；伤病：何伤+何时+需何药+需多久；门派：师承+戒律+可调动的人

**货币锚点：**1两银=一家三口半月口粮；1匹马=20-50两；1把好刀=10-100两；疗伤药一帖=1-3两；押镖一趟=10-50两，看路程

**事件种子：**门派要你押镖，镖里有违禁品，押还是拒；仇家找上门，打还是谈；朋友要你担保，保还是不保；比武赢了要得罪人，输了要丢名声

**势力原型：**门派：目标保传承 / 底线不交秘籍 / 资源弟子与秘籍 / 怕被灭门；世家：目标保家族 / 底线不交家传武功 / 资源田产与人脉 / 怕被仇家灭门；帮会：目标保地盘 / 底线不交保护费 / 资源码头与商铺 / 怕被官府剿；朝廷：目标维稳 / 底线不许江湖做大 / 资源官兵与悬赏 / 怕江湖失控

**人物原型：**掌门弟子：想要接班 / 藏着偷学外门武功 / 代价是被逐；镖师：想要保镖 / 藏着私藏镖银 / 代价是被追杀；酒楼掌柜：想要安稳 / 藏着江湖消息 / 代价是被灭口；仇家：想要报仇 / 藏着旧伤 / 代价是同归于尽

**冲突升级：**日常：比武口角 / 酒楼纠纷；利益：秘籍 / 镖银 / 地盘；生死：灭门 / 废武功 / 血债，升级需有伤病与体力做推手

**叙事焦点：**略过枯燥赶路与静卧养伤，把镜头放在刀光交锋、酒馆试探、江湖道义与反败为胜的痛快时刻。

**类型硬手法：**

**武侠：**武学体系明确来源、层级、修习条件、消耗、相生相克；打斗打出流派特点。江湖是一套真实利益与权力生态：谁立规矩、谁靠规矩收租、谁被规矩压得喘不过气、谁在暗中掀桌。侠义是行动动机，不是口号；行侠必须付惨痛现实代价，在道义与生计 / 私情间做撕裂取舍。打斗写招式连贯、空间腾挪、兵器长短优劣、落空后的破绽，不靠形容词堆“毁天灭地”。武功精进必经失去、背叛、断念或走火入魔的真实关隘。旧题材写出新立意。`,
  },
} satisfies Record<string, Genre>;

// 选材页顺序：按题材文字内容.md 的顺序（2026-12-02 绽定 36 题材版，2026-12-05 v1.3.115 砍东方玄幻后剩 35，v1.3.116 预设开关拆掉、穿越/重生/系统改成平铺题材后 38，v1.3.117 世界和玩法分开选、无限流/快穿/时间循环/穿越/重生/系统从题材里剥离后剩 32 个世界，后宫也是玩法、从题材里剥离后剩 25 个世界，合并脚本生成；2026-12-08 绽令删 6 世界（古代种田、历史军事、古代经商、宅斗家族、民俗志怪、神话传说），剩 25 个）；2026-12-08 绽令删架空王朝（后宫玩法留着），剩 24 个世界。
export const GENRE_ORDER: readonly string[] = ['xianxia', 'east-rule-horror', 'modern-romance', 'historical-romance', 'youth-romance', 'apocalypse-survival', 'criminal-investigation', 'east-city-abilities', 'east-haunted-tales', 'post-apocalyptic-rebuilding', 'history-court-politics', 'entertainment', 'marriage', 'business', 'history-court-drama', 'wuxia', 'campus', 'espionage', 'social-mystery', 'psychological-mystery', 'forensics', 'online-game', 'esports', 'treasure-expedition'];
const catalogBase: readonly Genre[] = [...Object.values(original), ...first, ...east, ...history, ...modern, ...relations, ...mystery, ...fantasy, ...future, ...adventure, ...structures].sort((a, b) => GENRE_ORDER.indexOf(a.id) - GENRE_ORDER.indexOf(b.id));
// MIND-08：24 世界词表单点合并（数据在 text/worldTables.ts，引擎只认注入、
// 默认空表）。逐 catalog 文件挂表要改 9 文件+entry() 助手签名，单点合并耦合最小。
const catalog: readonly Genre[] = catalogBase.map(genre => {
  const tables = WORLD_WORD_TABLES[genre.id];
  return tables ? { ...genre, synonymGroups: tables.synonymGroups, antonymPairs: tables.antonymPairs } : genre;
});
export const GENRES: Readonly<Record<string, Genre>> = Object.fromEntries(catalog.map(genre => [genre.id, genre]));

export function findGenre(id?: unknown): Genre | undefined {
  if (id === undefined || id === 'xianxia') return GENRES.xianxia;
  return typeof id === 'string' && Object.hasOwn(GENRES, id) ? GENRES[id] : undefined;
}

export function getGenre(id?: unknown): Genre {
  const genre = findGenre(id);
  if (genre) return genre;
  // 未知题材 id（比如已删的东方玄幻旧存档）落回仙侠，别拿空规则跑。
  return GENRES.xianxia;
}


export function genreGroups(search: string) {
  return groupGenreEntries(catalog, search);
}
