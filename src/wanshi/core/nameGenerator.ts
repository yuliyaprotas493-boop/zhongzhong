// 通用高质量起名引擎（仙侠做深、全题材可扩展）
// 纯本地、零 API 成本、支持存档内自动去重、反拗口/反烂俗字过滤。
// 两头复用：
//   1. openingDiversity.ts 开局零延迟确定性调用（传 worldSeed，回放幂等）
//   2. toolRegistry.ts 的 gen_name 工具（模型在剧情中遇到重要新人物/宗门/地名/功法/法宝/丹药/铺号时自主调用）
import type { GameState } from '../types';
import { peekTujian } from './tujian';

export const NAME_KINDS = ['人物', '道号', '宗门', '地点', '功法', '法宝', '丹药', '坊市'] as const;
export type NameKind = (typeof NAME_KINDS)[number];

export const NAME_STYLES = ['清雅', '冷峻', '世家', '散修', '市井', '魔道', '现代'] as const;
export type NameStyle = (typeof NAME_STYLES)[number];

export type NameGender = '男' | '女' | '不限';

export interface NameGenOptions {
  kind: NameKind;
  style?: NameStyle;
  gender?: NameGender;
  count?: number;
  /** 可选：锁定姓氏（用于同族/家族人物命名） */
  surname?: string;
  /** 可选：锁定辈分字（如南氏「承」字辈 → 南承德/南承业） */
  generationChar?: string;
  /** 传入后结果完全确定（用于开局回放幂等）；不传则带实时盐值每次不同 */
  seed?: string;
  /** 排除已用名或已用前缀 */
  exclude?: Iterable<string>;
}

// —— 姓氏库（扩容至公安部户政统计前 100 大姓口径；默认池暂避 顾/沈/陆/苏/林 五大网文高频姓） ——
const COMMON_SURNAMES = [
  '王', '李', '张', '刘', '陈', '杨', '黄', '赵', '周', '吴',
  '徐', '孙', '马', '朱', '胡', '郭', '何', '高', '罗', '郑',
  '梁', '谢', '宋', '唐', '许', '邓', '韩', '冯', '曹', '彭',
  '曾', '肖', '田', '董', '潘', '袁', '蔡', '蒋', '余', '于',
  '杜', '叶', '程', '魏', '吕', '丁', '任', '卢', '姚', '钟',
  '姜', '崔', '谭', '汪', '范', '金', '石', '廖', '贾', '夏',
  '韦', '傅', '方', '白', '邹', '孟', '熊', '秦', '邱', '江',
  '尹', '薛', '闫', '段', '雷', '侯', '龙', '史', '陶', '黎',
  '贺', '毛', '郝', '龚', '邵', '万', '钱', '严', '武', '戴',
  '莫', '孔', '赖', '向', '汤', '裴', '纪', '阮', '乔',
] as const;

const CLAN_SURNAMES = [
  '裴', '崔', '卢', '谢', '郑', '王', '温', '韦', '杜', '薛',
  '颜', '褚', '贺', '祁', '段', '虞', '甄', '闻',
  '窦', '于', '邓', '房', '淳于', '赫连', '尔朱', '豆卢',
  '公孙', '令狐', '宇文', '长孙', '澹台', '尉迟', '申屠', '司徒',
] as const;

const MARKET_SURNAMES = [
  '老陈', '老赵', '老马', '老孙', '胡', '朱', '曹', '彭', '吕', '吴',
  '刘', '黄', '徐', '张', '高', '杨', '钱', '孙', '郑', '冯',
] as const;

const DARK_SURNAMES = [
  '厉', '殷', '屠', '阴', '曲', '司', '晁', '霍',
  '仇', '莫', '荆', '狄', '戚', '聂', '巫', '庞', '樊', '焦',
] as const;

// —— 人物名用字（去 AI 矫情“清川/疏桐/听澜”风，改取汉唐碑铭与世间常人的骨感常见字） ——
const CHARS = {
  清雅: {
    m1: ['敬', '仲', '伯', '季', '道', '延', '正', '修', '守', '从', '志', '定', '广', '成', '文', '章', '济', '和', '通', '达'],
    m2: ['方', '直', '诚', '良', '厚', '明', '恒', '慎', '安', '平', '宁', '泰', '信', '度', '节', '松', '柏', '竹', '石', '舟'],
    f1: ['采', '寄', '素', '宛', '嘉', '昭', '语', '秋', '初', '令', '以', '若', '静', '端', '敏', '淑', '惠', '温', '芳', '思'],
    f2: ['宁', '衡', '薇', '枝', '弦', '意', '禾', '微', '音', '仪', '梨', '荷', '吟', '照', '兰', '竹', '梅', '棠', '芸', '安'],
  },
  冷峻: {
    m1: ['寂', '锋', '砚', '执', '断', '朔', '孤', '砺', '肃', '敛', '铮', '岳', '川', '铁', '霜', '北', '折', '峻', '慎', '劲'],
    m2: ['刃', '山', '白', '鸣', '陵', '石', '骨', '锋', '野', '默', '折', '归', '行', '策', '戈', '昭', '寂', '岩', '节', '度'],
    f1: ['霜', '疏', '静', '青', '照', '朔', '孤', '素', '斩', '微', '敛', '执', '白', '肃', '峻', '端', '凝', '直', '慎', '朗'],
    f2: ['刃', '弦', '锋', '音', '羽', '镜', '衣', '照', '归', '灯', '衡', '霜', '岚', '寂', '棠', '策', '戈', '石', '梅', '松'],
  },
  世家: {
    m1: ['承', '敬', '宗', '伯', '仲', '叔', '景', '元', '绍', '允', '秉', '延', '廷', '世', '修', '守', '令', '德', '文', '端'],
    m2: ['礼', '业', '泽', '明', '远', '平', '厚', '拙', '廉', '璋', '衡', '端', '恒', '诚', '正', '修', '安', '宽', '恭', '信'],
    f1: ['令', '文', '静', '婉', '端', '明', '昭', '敏', '淑', '嘉', '惠', '温', '清', '素', '芳', '知', '思', '敬', '安', '承'],
    f2: ['仪', '华', '柔', '宁', '容', '兰', '芸', '竹', '徽', '瑜', '静', '璋', '琴', '棋', '书', '画', '澜', '和', '安', '昭'],
  },
  散修: {
    m1: ['铁', '石', '木', '阿', '小', '大', '老', '独', '野', '草', '山', '水', '河', '灰', '黑', '矮', '瘦', '哑', '东', '西', '南', '北'],
    m2: ['柱', '根', '生', '顺', '平', '贵', '旺', '福', '宝', '成', '全', '来', '去', '归', '途', '客', '樵', '渔', '匠', '栓', '保', '刚', '军', '强', '辉', '峰'],
    f1: ['春', '夏', '秋', '冬', '青', '红', '巧', '秀', '兰', '菊', '梅', '杏', '穗', '禾', '麦', '豆', '阿', '小', '细', '素', '玉', '桂'],
    f2: ['娘', '姑', '妹', '姐', '花', '叶', '枝', '果', '芸', '荷', '英', '芬', '琴', '珠', '玉', '莲', '凤', '燕', '雀', '喜', '芳', '珍', '梅', '霞'],
  },
  市井: {
    m1: ['铁', '铜', '金', '银', '胖', '瘦', '拐', '歪', '瞎', '独', '大', '二', '三', '四', '五', '六', '七', '八', '九', '老'],
    m2: ['锤', '秤', '算', '勺', '牙', '嘴', '耳', '眼', '腿', '手', '头', '哥', '叔', '伯', '郎', '财', '发', '贵', '旺', '福'],
    f1: ['金', '银', '玉', '巧', '俏', '辣', '爽', '胖', '瘦', '大', '二', '三', '四', '红', '翠', '花', '桂', '春', '夏', '秋'],
    f2: ['嫂', '婶', '婆', '娘', '姑', '姐', '妹', '花', '香', '秀', '凤', '霞', '燕', '芳', '娟', '梅', '珍', '珠', '宝', '铃'],
  },
  魔道: {
    m1: ['幽', '冥', '赤', '玄', '骨', '血', '蚀', '厉', '蛊', '煞', '枯', '残', '无', '逆', '噬', '荒', '寂', '夜', '铁', '黑'],
    m2: ['狱', '鸦', '瞳', '烛', '灯', '骨', '煞', '枭', '魂', '影', '契', '刃', '符', '幡', '灰', '霜', '尘', '狼', '豹', '毒'],
    f1: ['幽', '冥', '赤', '绯', '夜', '玄', '蛊', '毒', '蚀', '荒', '残', '冷', '厉', '煞', '枯', '妖', '黑', '赤', '青', '铁'],
    f2: ['瞳', '鸦', '灯', '丝', '铃', '蛾', '蝶', '蛇', '骨', '影', '纱', '香', '酒', '契', '霜', '魄', '魂', '尘', '针', '刺'],
  },
  现代: {
    m1: ['致', '向', '思', '清', '方', '予', '景', '书', '行', '亦', '闻', '安', '叙', '明', '承', '知', '恒', '晨', '越', '子'],
    m2: ['远', '明', '齐', '和', '舟', '安', '辰', '宁', '健', '然', '溪', '澜', '白', '澈', '泽', '微', '毅', '曦', '川', '昂'],
    f1: ['知', '嘉', '思', '清', '予', '书', '亦', '闻', '安', '舒', '明', '语', '晨', '若', '以', '可', '沛', '诗', '雨', '欣'],
    f2: ['夏', '宁', '齐', '和', '安', '悦', '然', '溪', '澜', '窈', '澈', '桐', '曦', '薇', '晴', '昕', '涵', '雅', '雯', '妍'],
  },
} as const;

// —— 非人物类构词组件 ——
const SECT_A = ['青', '白', '苍', '玄', '赤', '寒', '暮', '云', '石', '松', '竹', '铁', '鹤', '鹭', '雁', '归', '栖', '悬', '听', '问', '漱', '折', '断', '孤'];
const SECT_B = ['岩', '崖', '岳', '壑', '谷', '溪', '津', '渡', '坪', '台', '岚', '霜', '烟', '雨', '火', '炉', '剑', '钟', '鼎', '符', '灯', '药', '竹', '松'];
const SECT_C = ['宗', '门', '派', '阁', '谷', '院', '观', '坛', '楼', '斋', '社', '盟', '帮', '会', '堂', '府', '庄', '坞'];

const PLACE_A = ['青', '赤', '黑', '白', '灰', '黄', '冷', '旱', '湿', '旧', '老', '荒', '野', '长', '短', '横', '斜', '双', '三', '七', '百', '断', '碎', '沉'];
const PLACE_B = ['芦', '柳', '榆', '桑', '杉', '松', '竹', '枫', '苇', '石', '岩', '泥', '沙', '礁', '铁', '铜', '盐', '茶', '药', '窑', '炭', '灰', '雾', '风'];
const PLACE_C = ['渡', '津', '湾', '港', '集', '坊', '镇', '村', '坪', '坳', '坡', '岭', '口', '关', '巷', '街', '桥', '驿', '台', '洞', '潭', '泽', '沟', '墟'];

const MANUAL_A = ['吐纳', '引气', '蕴灵', '归元', '潜影', '敛息', '养神', '养魂', '淬骨', '淬体', '观澜', '听风', '借影', '踏雪', '问心', '抱朴', '太阴', '纯阳', '周天', '御剑', '藏锋', '分水', '折柳', '惊蛰', '霜降', '晦明', '无相'];
const MANUAL_B = ['诀', '经', '录', '篇', '法', '图', '章', '书', '论', '策', '引', '歌', '赋', '谱', '卷', '典'];

const DAO_A = ['守拙', '栖云', '听岚', '抱朴', '知止', '归愚', '望山', '栖松', '问渠', '听泉', '饮露', '负暄', '藏舟', '牧石', '寄月', '枕流', '漱石', '守一', '明心', '观复', '含章', '养真'];
const DAO_B = ['子', '道人', '真人', '散人', '居士', '上人', '先生', '老祖', '道姑', '仙子'];

const ARTIFACT_A = ['青铜', '玄铁', '乌木', '古玉', '白骨', '赤铜', '寒石', '沉香', '竹篾', '兽皮', '锈', '残', '旧', '无字', '裂纹', '双鱼', '六角', '缺耳'];
const ARTIFACT_B = ['定风', '锁魂', '镇雾', '引路', '藏锋', '吞灰', '避水', '分波', '测潮', '照影', '敛光', '压胜', '传音', '护脉', '纳气', '破禁', '御风', '镇岳'];
const ARTIFACT_C = ['飞剑', '令牌', '古印', '宝镜', '铜钟', '古鼎', '小炉', '幡旗', '阵盘', '玉简', '木匣', '算筹', '魂灯', '骨针', '铁尺', '铜铃', '古爵', '玉壶', '定风螺'];

const PILL_A = ['凝气', '培元', '引灵', '辟谷', '固元', '回气', '固本', '清心', '避瘴', '养脉', '凝神', '破障', '化瘀', '生肌', '驱寒', '定魂', '洗髓', '续命', '通窍', '净秽', '聚灵', '散毒', '换骨', '延寿', '回春', '护脉', '解厄'];
const PILL_B = ['丸', '散', '丹', '膏', '饮', '汤', '露', '珠', '饼', '粉'];

// 取自《十二经脉》《破解〈易隐〉》《六爻精义》《刘氏脉诀》《汉代度量衡》之古典意象词素
const ACUPOINTS = [
  '中府', '少商', '商阳', '迎香', '承泣', '厉兑', '隐白', '极泉',
  '少冲', '少泽', '听宫', '睛明', '至阴', '涌泉', '俞府', '天池',
  '中冲', '关冲', '期门', '大敦', '窍阴', '丝竹空',
] as const;

const MERIDIAN_PREFIX = ['太阴', '少阴', '厥阴', '太阳', '少阳', '阳明'] as const;
const YIXUE_CORE = ['河图', '洛书', '三才', '六合', '皇极', '经世', '发微', '纳甲', '世应', '太极'] as const;
const PULSE_MOD = ['弦紧', '沉缓', '微涩', '浮数', '收引', '条达', '幽敛', '温煦'] as const;
const CLASSICAL_MAT = ['霹雳枣木', '司农铜', '青铜', '赤铜', '玄铁', '古玉', '香木', '玉牙', '白骨', '寒石'] as const;
const CLASSICAL_VESSEL = ['丸', '权', '钟', '盘', '镜', '匣', '鼎', '炉', '筹', '尺', '印', '符', '针', '铃', '牌', '壶', '灯', '碑', '铭', '爵'] as const;

// 取自宋淳熙龙舒郡斋刻本《金石录》（卷一至二影印本）之山川、馆观、年号与人名风骨
const JINSHILU_PLACES = [
  '桐柏', '临漳', '宜阳', '安定', '广汉', '堵阳', '金乡', '谷州',
  '润州', '定州', '凤翔', '麟游', '华岳', '中岳', '西岳',
] as const;
const JINSHILU_HALLS = ['金庭', '瑶光', '龙藏', '兴福', '兴国', '慈恩', '万年', '浮图'] as const;
const JINSHILU_ERAS = ['延熹', '永康', '建宁', '太延', '兴光', '太和', '景明', '开皇', '永徽', '显庆'] as const;

// 取自《增删卜易亲读》（野鹤老人）：六神、卦局机枢、吉神星煞
const ZENGSHAN_TERMS = [
  '游魂', '归魂', '反吟', '伏吟', '暗动', '飞伏', '独发', '元神',
  '进神', '退神', '旬空', '月破', '纳甲', '世应', '克处逢生', '绝处逢生',
] as const;
const ZENGSHAN_STARS = ['青龙', '朱雀', '勾陈', '腾蛇', '白虎', '玄武', '驿马', '天喜', '禄神'] as const;

// 取自《神相水镜亲读》（范骧著）：六曜、骨法、宫堂、纹形（已替换为易认常见字）
const SHENXIANG_STARS = ['太白', '岁星', '辰星', '镇星', '紫气', '计都', '太阳', '太阴'] as const;
const SHENXIANG_BONES = ['伏犀', '玉枕', '龙角', '印绶', '金城', '连珠', '双龙', '七星', '三才', '玉楼'] as const;
const SHENXIANG_HALLS = ['福堂', '武库', '明堂', '天仓', '地阁', '金马', '玉堂', '学堂', '灵苗'] as const;
const SHENXIANG_PATTERNS = ['玉柱', '玉塔', '回罗', '五井', '悬针', '天平', '九成', '隐纹'] as const;
const SHENXIANG_COLORS = ['绛红', '凝脂', '重明', '初柳', '晚霞', '丹青', '琉璃', '碧玉', '漆黑'] as const;

// 取自《梅花易数卷二亲读》（邵康节）：灵应、观物、器象、草木
const MEIHUA_CONCEPTS = ['灵台', '三要', '十应', '洞玄', '观梅', '心易', '坐端', '克期', '玄妙', '重山', '重泽', '清光'] as const;
const MEIHUA_FLORA = ['芝兰', '松柏', '椿槐', '藤萝', '奇花', '灵草', '佳果'] as const;
const MEIHUA_OBJECTS = ['钟磬', '铃镜', '酒樽', '舟楫', '弓矢', '铁甲', '兵戈', '笔砚', '升斗', '锁钥'] as const;

const SHOP_A = ['济世', '永安', '同兴', '恒泰', '德聚', '顺昌', '瑞丰', '祥和', '聚宝', '万源', '长明', '青灯', '听雨', '枕石', '问月', '归舟', '老槐', '古渡', '百草', '千工', '藏风', '聚灵', '栖鹤', '问药'];
const SHOP_B = ['丹房', '符行', '炼器坊', '灵材行', '百宝阁', '奇珍阁', '藏书楼', '药铺', '茶肆', '酒楼', '客栈', '船行', '典当行', '传音铺', '洞府牙行', '盐行'];

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function makeRng(seed: string) {
  let step = 0;
  return {
    next(salt = ''): number {
      return fnv1a32(`${seed}|${step++}|${salt}`);
    },
    pick<T>(arr: readonly T[], salt = ''): T {
      return arr[this.next(salt) % arr.length];
    },
    chance(percent: number, salt = ''): boolean {
      return (this.next(salt) % 100) < percent;
    },
  };
}

/** 从存档提取已用名集合（人物/图鉴/主角名），避免同档撞名。 */
export function collectUsedNames(st?: GameState): Set<string> {
  const used = new Set<string>();
  if (!st) return used;
  const hero = st.character?.['姓名'];
  if (typeof hero === 'string' && hero.trim()) used.add(hero.trim());
  for (const p of st.dash?.people ?? []) {
    if (p.name?.trim()) used.add(p.name.trim());
  }
  try {
    const book = peekTujian(st);
    for (const entry of Object.values(book.entries ?? {})) {
      if (entry.name?.trim()) used.add(entry.name.trim());
      for (const a of entry.aliases ?? []) {
        if (a?.trim()) used.add(a.trim());
      }
    }
  } catch {
    // 图鉴未初始化时静默跳过
  }
  return used;
}

function buildOneName(
  kind: NameKind,
  style: NameStyle,
  gender: NameGender,
  rng: ReturnType<typeof makeRng>,
  lockedSurname?: string,
  generationChar?: string,
): string {
  if (kind === '人物') {
    const isFemale = gender === '女' ? true : gender === '男' ? false : rng.chance(45, 'g');
    const surnamePool =
      style === '世家' ? CLAN_SURNAMES
        : style === '市井' ? MARKET_SURNAMES
          : style === '魔道' ? DARK_SURNAMES
            : COMMON_SURNAMES;
    const surname = lockedSurname?.trim() || rng.pick(surnamePool, 'sn');
    const bank = CHARS[style];
    const p1 = isFemale ? bank.f1 : bank.m1;
    const p2 = isFemale ? bank.f2 : bank.m2;
    const gen = generationChar?.trim().slice(0, 1);
    if (gen) {
      let c2 = rng.pick(p2, 'gen2');
      if (c2 === gen || surname.includes(c2)) c2 = rng.pick(p2, 'gen2b');
      return `${surname}${gen}${c2}`;
    }
    // 市井「老X」直接搭配绰号字
    if (surname.startsWith('老') && surname.length === 2) {
      return `${surname}${rng.pick(p2, 'gn2')}`;
    }
    const useSingle = style !== '现代' && !surname.startsWith('老') && surname.length === 1 && rng.chance(28, 'single');
    if (useSingle) return `${surname}${rng.pick(p2, 's1')}`;
    const c1 = rng.pick(p1, 'c1');
    let c2 = rng.pick(p2, 'c2');
    if (c2 === c1 || surname.includes(c1) || surname.includes(c2)) {
      c2 = rng.pick(p2, 'c2b');
    }
    return `${surname}${c1}${c2}`;
  }
  if (kind === '道号') {
    const roll = rng.next('dmode0') % 100;
    const prefix = roll < 52
      ? rng.pick(DAO_A, 'da0')
      : roll < 78
        ? rng.pick(SHENXIANG_STARS, 'das')
        : rng.pick(MEIHUA_CONCEPTS, 'dam');
    const suffixPool = gender === '女'
      ? (['道姑', '仙子', '真人', '居士', '散人'] as const)
      : gender === '男'
        ? (['子', '道人', '真人', '散人', '居士', '上人', '先生', '老祖'] as const)
        : DAO_B;
    return `${prefix}${rng.pick(suffixPool, 'db0')}`;
  }
  if (kind === '宗门') {
    const roll = rng.next('smode') % 100;
    if (roll < 26) return `${rng.pick(SECT_A, 'sa')}${rng.pick(SECT_B, 'sb')}${rng.pick(SECT_C, 'sc')}`;
    if (roll < 42) return `${rng.pick(ACUPOINTS, 'sap')}${rng.pick(SECT_C, 'sc4')}`;
    if (roll < 58) return `${rng.pick(JINSHILU_HALLS, 'sjh')}${rng.pick(['馆', '观', '寺', '阁', '堂', '院'], 'sjhc')}`;
    if (roll < 74) return `${rng.pick(SHENXIANG_HALLS, 'ssh')}${rng.pick(['宗', '院', '阁', '府', '宫'], 'sshc')}`;
    if (roll < 88) return `${rng.pick(MEIHUA_CONCEPTS, 'smc')}${rng.pick(['宗', '观', '斋', '院', '阁'], 'smcc')}`;
    return `${rng.pick(YIXUE_CORE, 'syx')}${rng.pick(SECT_C, 'sc3')}`;
  }
  if (kind === '地点') {
    const roll = rng.next('pmode') % 100;
    if (roll < 30) return `${rng.pick(PLACE_A, 'pa')}${rng.pick(PLACE_B, 'pb')}${rng.pick(PLACE_C, 'pc')}`;
    if (roll < 46) return `${rng.pick(PLACE_B, 'pb2')}${rng.pick(PLACE_C, 'pc2')}`;
    if (roll < 64) return `${rng.pick(JINSHILU_PLACES, 'sjp')}${rng.pick(['关', '渡', '驿', '台', '坪', '山', '镇', '谷'], 'sjpc')}`;
    if (roll < 82) return `${rng.pick(SHENXIANG_BONES, 'ssb')}${rng.pick(['山', '峰', '崖', '陵', '坡', '谷', '台'], 'ssbc')}`;
    return `${rng.pick(ACUPOINTS, 'pap')}${rng.pick(['渡', '谷', '潭', '关', '台', '坪', '墟', '坊'], 'pac')}`;
  }
  if (kind === '功法') {
    const roll = rng.next('mmode') % 100;
    if (roll < 20) return `《${rng.pick(MANUAL_A, 'ma')}${rng.pick(MANUAL_B, 'mb')}》`;
    if (roll < 36) return `《${rng.pick(MERIDIAN_PREFIX, 'mmp')}${rng.pick(MANUAL_A, 'ma2')}${rng.pick(MANUAL_B, 'mb2')}》`;
    if (roll < 52) return `《${rng.pick(ZENGSHAN_TERMS, 'mzs')}${rng.pick(MANUAL_B, 'mzb')}》`;
    if (roll < 68) return `《${rng.pick(MEIHUA_CONCEPTS, 'mmh')}${rng.pick(MANUAL_B, 'mmhb')}》`;
    if (roll < 84) return `《${rng.pick(JINSHILU_HALLS, 'mjh')}${rng.pick(['铭', '碑', '经', '录', '篇', '卷'], 'mjhb')}》`;
    const nums = ['三', '五', '七', '九', '十二'] as const;
    return `《${rng.pick(PULSE_MOD, 'mpulse')}${rng.pick(nums, 'mnum')}转${rng.pick(MANUAL_B, 'mb3')}》`;
  }
  if (kind === '法宝') {
    const roll = rng.next('amode') % 100;
    if (roll < 20) return `${rng.pick(ARTIFACT_A, 'aa')}${rng.pick(ARTIFACT_C, 'ac')}`;
    if (roll < 38) return `${rng.pick(ARTIFACT_B, 'ab')}${rng.pick(ARTIFACT_C, 'ac2')}`;
    if (roll < 54) return `${rng.pick(CLASSICAL_MAT, 'acm')}${rng.pick(CLASSICAL_VESSEL, 'acv')}`;
    if (roll < 70) return `${rng.pick(SHENXIANG_STARS, 'ass')}${rng.pick(CLASSICAL_VESSEL, 'assv')}`;
    if (roll < 84) return `${rng.pick(JINSHILU_ERAS, 'aje')}${rng.pick(['铜', '石', '玉', '铁', '古'], 'ajem')}${rng.pick(CLASSICAL_VESSEL, 'ajev')}`;
    if (roll < 92) return `${rng.pick(ZENGSHAN_STARS, 'azs')}${rng.pick(MEIHUA_OBJECTS, 'amo')}`;
    return `${rng.pick(SHENXIANG_PATTERNS, 'asp')}${rng.pick(CLASSICAL_VESSEL, 'aspv')}`;
  }
  if (kind === '丹药') {
    const roll = rng.next('dmode') % 100;
    if (roll < 42) return `${rng.pick(PILL_A, 'da')}${rng.pick(PILL_B, 'db')}`;
    if (roll < 72) return `${rng.pick(MEIHUA_FLORA, 'dmf')}${rng.pick(PILL_B, 'dmfb')}`;
    return `${rng.pick(SHENXIANG_COLORS, 'dsc')}${rng.pick(PILL_A, 'dsca')}${rng.pick(PILL_B, 'dscb')}`;
  }
  // 坊市
  return `${rng.pick(SHOP_A, 'sha')}${rng.pick(SHOP_B, 'shb')}`;
}

/** 通用 AI 惯性烂俗名黑名单（只放在本地代码里静默拦截，0 token、不污染模型注意力） */
const AI_CLICHE_NAMES = new Set<string>([
  '季清川', '陈言安', '林晚', '陆沉', '沈清辞', '顾言', '萧景琰', '沈墨辞', '顾晏渊', '苏晚清', '陆清晏', '林墨渊',
  '顾明川', '沈青芜', '周砚秋', '周建国', '陈凡', '韩立', '林轩', '陆尘', '叶辰', '楚风',
  '顾寒', '白夜', '苏阳', '莫凡', '洛清雪', '柳如烟', '苏清寒', '夏之桃', '姬如雪', '叶灵儿',
  '慕容清', '林清晚', '江晚吟', '陆景琛', '霍沉舟', '顾霆深', '傅司寒', '傅斯年', '顾夜白',
  '薄靳言', '顾之洲', '谢清晏', '温以宁', '沈知意',
  '沐宸', '浩宇', '茗泽', '奕辰', '宇轩', '若汐', '梓涵', '一诺', '依诺', '欣怡', '语桐',
  '青云宗', '青云门', '青云剑派', '青云观', '玄天宗', '玄天剑宗', '玄天魔宗',
  '凌云宗', '凌云剑宗', '凌云阁', '凌云殿', '紫霄宗', '九霄宗', '落云宗',
  '虚天殿', '万妖谷', '坠魔谷',
  '《青云诀》', '《玄天经》', '《玄天诀》', '《凌云诀》', '《无极功》', '《太上忘情录》',
]);

// 人物名中【出现 1 次即直接淘汰】的 AI 滥用字
const AI_BANNED_SINGLE_PERSON_CHAR = /[渊墨辞晏辰轩汐烬璃魅殇傲邪鬼烟澜岚晚清沉凛寒凌]/;
// 人物名中【同时出现 >= 2 个即淘汰】的软绵绵糖水字（如「陈言安」「温以宁」「谢安然」）
const AI_SOFT_PERSON_CHARS = /[言安宁然舒予亦若以语念初浅微知怀听栖疏桐川池舟泽衡韵瑶薇枝弦意禾音仪梨荷吟照]/g;
const AI_CLICHE_WORLD_RE = /(青云|玄天|凌云|紫霄|九霄|落云|太上忘情)/;

function isAiCliche(name: string, kind: NameKind): boolean {
  if (AI_CLICHE_NAMES.has(name)) return true;
  const plain = name.replace(/[《》]/g, '');
  if (kind === '人物') {
    if (AI_BANNED_SINGLE_PERSON_CHAR.test(plain)) return true;
    const hits = plain.match(AI_SOFT_PERSON_CHARS);
    if (hits && hits.length >= 2) return true;
  } else if (AI_CLICHE_WORLD_RE.test(plain)) {
    return true;
  }
  return false;
}

/** 生成一批不重复、不与当前存档撞名、零 AI 烂俗名的高质量中文名。 */
export function generateNames(opts: NameGenOptions): string[] {
  const kind = opts.kind;
  const style: NameStyle = opts.style ?? '清雅';
  const gender: NameGender = opts.gender ?? '不限';
  const count = Math.max(1, Math.min(8, Math.floor(opts.count ?? 3)));
  const seed = opts.seed ?? `live:${Date.now()}:${Math.random().toString(36).slice(2, 9)}`;
  const rng = makeRng(seed);
  const blocked = new Set<string>(opts.exclude ?? []);
  const out: string[] = [];

  for (let attempt = 0; out.length < count && attempt < count * 24; attempt++) {
    const name = buildOneName(kind, style, gender, rng, opts.surname, opts.generationChar);
    if (!name || blocked.has(name) || out.includes(name)) continue;
    // 防相邻重字（如「青青」）
    if (/(.)\1/.test(name.replace(/[《》]/g, ''))) continue;
    // 本地零 token 拦截全网 AI 高频惯性名
    if (isAiCliche(name, kind)) continue;
    out.push(name);
  }
  return out;
}

/** 抽若干个不重复的单字姓氏（供开局签建议配角姓氏使用）。 */
export function pickDistinctSurnames(count: number, seed: string, exclude: Iterable<string> = []): string[] {
  const rng = makeRng(seed);
  const blocked = new Set<string>(exclude);
  const out: string[] = [];
  for (let attempt = 0; out.length < count && attempt < count * 16; attempt++) {
    const s = rng.pick(COMMON_SURNAMES, `ds${attempt}`);
    if (blocked.has(s) || out.includes(s)) continue;
    out.push(s);
  }
  return out;
}
