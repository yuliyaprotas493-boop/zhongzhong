import { OPENING_CARDS } from './openingPool';
import { type Genre, GENRE_CATEGORIES } from './catalog/entry';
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

export type GenreId = string;

const original = {
  xianxia: {
    id: 'xianxia', label: '仙侠', category: '东方幻想', aliases: ['修仙', '修真'],
    fields: ['灵根', '天赋', '姓名', '性别', '年龄', '容貌特征'],
    useCreation: '灵根与出身影响师承、资源和人情。\n\n**创角补充：**出身：由程序随机抽定（宗门嫡传 / 世家旁系 / 散修 / 凡俗入道），决定初始资源与仇家；灵根：单属性稀有 / 多属性驳杂 / 变异属性，决定学习速度与可学功法；天赋：悟性 / 根骨 / 神识 / 气运，任选一强一弱', decision: '决定为修行机缘付出什么。',
    currencies: ['下品灵石', '中品灵石', '上品灵石'],
    tradeoff: '修仙：修行机缘与眼前的恩义撞在一起时，想清楚你愿欠下哪一笔因果。',
    openings: OPENING_CARDS,
    rules: '仙侠世界有境界（引气→化神）、灵根灵石、寿元上限与飞升传说；宗门、坊市、世家是背景，修仙规则约束能力与资源，但不预设角色必以修炼或治理为主线。人物可为亲情、友情、恩怨、求生、师承、情感、信念或世俗责任行动，这些也能推动长篇；不要求每章获得修为、资源或能力进展。修行进入剧情时遵守境界、功法、条件、耗时、消耗与风险，允许受阻、无进展或暂缓；突破与代价依本局因果，不套固定失去、背叛、断念或顿悟流程。机缘有来路、条件、时限与代价，人物选择会改变关系和处境。\n\n**世界骨架：**地理：宗门山门 / 修仙坊市 / 秘境 / 凡俗城池 / 海外仙岛；势力：正道宗门 / 魔道 / 散修盟 / 妖族 / 世家 / 皇朝供奉；力量：引气-练气-筑基-金丹-元婴-化神，灵根分天/地/玄/黄/伪，属性不限五行；经济：灵石通用，丹药/法宝/功法/材料可换灵石；时间：闭关以月年计，秘境有开放期，寿元是硬上限\n\n**后台状态锚（按需维护）：**仅记会影响后续选择的境界/寿元、实际拥有与消耗、功法边界、重要关系承诺及机缘代价；不作每轮清单，不在正文解释账目。\n\n**货币锚点：**1下品灵石=凡人一月口粮；1张低阶符=3-5灵石；1枚筑基丹=300-800灵石，需宗门贡献或拍卖；闭关一月耗10-30灵石；短途传送一次=5-20灵石\n\n**事件种子：**秘境令牌只有一块，两方都要，你拿什么换；师父偏心给师兄丹药，你争还是让；救下的散修是仇家旧识，救还是灭口；坊市有人卖假功法，买还是揭穿\n\n**势力原型：**宗门长老：目标护宗 / 底线不卖弟子 / 资源功法与丹药 / 怕失去声望；散修盟主：目标换资源 / 底线不沾血债 / 资源情报与黑市 / 怕被宗门收编；妖族首领：目标保族地 / 底线不交血脉 / 资源妖丹与灵矿 / 怕内部分裂；世家家主：目标保家族 / 底线不交家传功法 / 资源灵石与人脉 / 怕断后\n\n**人物原型：**守山弟子：想要出头 / 藏着旧伤 / 代价是替人背锅；坊市掌柜：想要安稳 / 藏着旧账本 / 代价是被追债；散修老者：想要收徒 / 藏着仇家名 / 代价是暴露行踪；外门杂役：想要入内门 / 藏着变异灵根 / 代价是被当药人\n\n**冲突升级：**日常：口角 / 抢摊位 / 丹药纠纷；利益：秘境名额 / 灵脉归属 / 功法真假；生死：灭门 / 夺舍 / 血债讨还，升级需有见证人与代价，不可跳级\n\n**类型硬手法：**\n\n**仙侠：**仙法体系明确来源、层级、修习条件、消耗与边界；斗法呈现境界差、流派特点和实际动作。修真界的利益与权力生态可以成为冲突来源，但非默认主线。道心从人物真实选择中显现，不是口号；守道与突破的代价按具体因果决定，不强制苦难、背叛、断念或走火入魔。打斗写招式、空间、兵器优劣与破绽，不靠“毁天灭地”堆词；新意自然生长。\n\n**凡人修仙传五法（修仙原词）：**大境界报数范例：飞升把握以前两成多，得了机缘再多两成多，合计约一半。（规则见导演合同账本五法；十项与突破链只在合同里写一遍，这里只留报数范例。）',
  },
  wuxia: {
    id: 'wuxia', label: '武侠', category: '东方幻想', aliases: ['江湖', '武林'],
    fields: ['已有身手', '姓名', '性别', '年龄', '容貌特征'],
    useCreation: '已有身手决定可行的动作，出身决定谁认得主角。\n\n**创角补充：**出身：由程序随机抽定（门派 / 世家 / 散人 / 镖局），决定谁认得你；已有身手：内功 / 招式 / 兵器，决定你能做什么；姓名：本名 / 绰号，决定江湖如何叫你', decision: '选择用身手解决眼前困难，还是用人情取得长远的机会。',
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

**追踪台账：**身手：内功+招式+兵器+伤势；人情：谁欠谁+因何欠+谁担保；声望：见证人+传话版本；伤病：何伤+何时+需何药+需多久；门派：师承+戒律+可调动的人

**货币锚点：**1两银=一家三口半月口粮；1匹马=20-50两；1把好刀=10-100两；疗伤药一帖=1-3两；押镖一趟=10-50两，看路程

**事件种子：**门派要你押镖，镖里有违禁品，押还是拒；仇家找上门，打还是谈；朋友要你担保，保还是不保；比武赢了要得罪人，输了要丢名声

**势力原型：**门派：目标保传承 / 底线不交秘籍 / 资源弟子与秘籍 / 怕被灭门；世家：目标保家族 / 底线不交家传武功 / 资源田产与人脉 / 怕被仇家灭门；帮会：目标保地盘 / 底线不交保护费 / 资源码头与商铺 / 怕被官府剿；朝廷：目标维稳 / 底线不许江湖做大 / 资源官兵与悬赏 / 怕江湖失控

**人物原型：**掌门弟子：想要接班 / 藏着偷学外门武功 / 代价是被逐；镖师：想要保镖 / 藏着私藏镖银 / 代价是被追杀；酒楼掌柜：想要安稳 / 藏着江湖消息 / 代价是被灭口；仇家：想要报仇 / 藏着旧伤 / 代价是同归于尽

**冲突升级：**日常：比武口角 / 酒楼纠纷；利益：秘籍 / 镖银 / 地盘；生死：灭门 / 废武功 / 血债，升级需有伤病与体力做推手

**类型硬手法：**

**武侠：**武学体系明确来源、层级、修习条件、消耗、相生相克；打斗打出流派特点。江湖是一套真实利益与权力生态：谁立规矩、谁靠规矩收租、谁被规矩压得喘不过气、谁在暗中掀桌。侠义是行动动机，不是口号；行侠必须付惨痛现实代价，在道义与生计 / 私情间做撕裂取舍。打斗写招式连贯、空间腾挪、兵器长短优劣、落空后的破绽，不靠形容词堆“毁天灭地”。武功精进必经失去、背叛、断念或走火入魔的真实关隘。旧题材写出新立意。`,
  },
} satisfies Record<string, Genre>;

// 选材页顺序：按题材文字内容.md 的顺序（2026-12-02 绽定 36 题材版，2026-12-05 v1.3.115 砍东方玄幻后剩 35，v1.3.116 预设开关拆掉、穿越/重生/系统改成平铺题材后 38，v1.3.117 世界和玩法分开选、无限流/快穿/时间循环/穿越/重生/系统从题材里剥离后剩 32 个世界，后宫也是玩法、从题材里剥离后剩 31 个世界，合并脚本生成）。
const GENRE_ORDER: readonly string[] = ['xianxia', 'east-rule-horror', 'history-farming', 'modern-romance', 'historical-romance', 'youth-romance', 'apocalypse-survival', 'criminal-investigation', 'east-city-abilities', 'history-imagined-dynasty', 'east-haunted-tales', 'east-folklore', 'post-apocalyptic-rebuilding', 'history-court-politics', 'entertainment', 'marriage', 'business', 'history-court-drama', 'wuxia', 'east-myth', 'campus', 'espionage', 'social-mystery', 'psychological-mystery', 'history-military', 'history-commerce', 'history-household-drama', 'forensics', 'online-game', 'esports', 'treasure-expedition'];
const catalog: readonly Genre[] = [...Object.values(original), ...first, ...east, ...history, ...modern, ...relations, ...mystery, ...fantasy, ...future, ...adventure, ...structures].sort((a, b) => GENRE_ORDER.indexOf(a.id) - GENRE_ORDER.indexOf(b.id));
export const GENRES: Readonly<Record<string, Genre>> = Object.fromEntries(catalog.map(genre => [genre.id, genre]));

export function findGenre(id?: unknown): Genre | undefined {
  if (id === undefined || id === 'xianxia') return original.xianxia;
  return typeof id === 'string' && Object.hasOwn(GENRES, id) ? GENRES[id] : undefined;
}

export function getGenre(id?: unknown): Genre {
  const genre = findGenre(id);
  if (genre) return genre;
  // 未知题材 id（比如已删的东方玄幻旧存档）落回仙侠，别拿空规则跑。
  return original.xianxia;
}

export function isXianxia(id?: unknown): boolean {
  return id === undefined || id === 'xianxia';
}

export function genreGroups(search: string) {
  const term = search.normalize('NFKC').trim().toLowerCase();
  const matches = (genre: Genre) => [genre.label, ...genre.aliases].some(word => word.toLowerCase().includes(term));
  return GENRE_CATEGORIES.map(label => ({ label, genres: catalog.filter(genre => genre.category === label && matches(genre)) }))
    .filter(group => group.genres.length);
}
