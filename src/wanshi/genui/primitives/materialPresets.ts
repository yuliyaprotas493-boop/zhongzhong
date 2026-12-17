// C 类材质预设池：10 族 160 具名预设（金属20/玉石矿物25/木材15/织物20/皮革10/
// 陶瓷15/石材建筑20/纸张10/透明10/幻想15），扩自 work/material-resources-20261211.md 清点。
// 参数口径逐行 basis 标注：measured=实测出处（金属 F0 表 Filament/RTR、宝石学折射率表、
// 丝素 RI、透明 IOR）；industry=行业 PBR 校准带（粗糙度/陶织石纸等）；derived=锚真实近亲推演
// （幻想全族、东方窑口色、铜绿等）；pending=待测（青铜/白铜/锡/锌 F0、寿山/田黄/鸡血/岫玉 RI、
// 黄花梨色卡、大漆、冰 IOR 原始出处）——pending 的 color 只是渲染近似，不冒充实测值，测到再填。
// 干净金属基础色=F0 实测（金 #ffd891/银 #f7f4e8/铜 #f7bc9e/黄铜 #f9e596/铁 #c4c6c6 等）；
// 旧/锈/氧化走 wear 与状态层预设（氧化铁锈/铜绿/铸铁），不写进基础色。织锦 metal=0（金属线是
// 局部，靠 sheen）。trans 是观感透光参数非实测；ior 有实测才填，无出处留空不编。
// pbrTier：wood/textile/leather/stone 共 65 种纹理决定观感，可配 CC0 PBR 贴图懒加载
// （materialPbr.ts，默认关、按需拉取、绝不整包下发）；其余 95 种纯参数零贴图。
// 模型只写 refId（如 metal.bronze），程序呈现可见近似；不冒充鉴定结论，不泄露成分/稀有度/真假。
// 显式 color/rough 覆盖预设（世界物理颜色优先）；未知 refId 不猜材质，只作标识文本呈现。
// 旧 60 个 refId 全部保留（存档/历史组合兼容）；古铜→metal.bronze（现青铜）、锻铁→铸铁走别名。
export type MaterialBasis = 'measured' | 'industry' | 'derived' | 'pending';
export interface MaterialPreset {
  refId: string; family: string; label: string; color: string;
  metal: number; rough: number; texture: number; trans: number; sheen: number; emit: number;
  /** 实测折射率；无出处不填（undefined），不编数值。 */
  ior?: number;
  basis: MaterialBasis;
  /** 各向异性 0..1（拉丝钢/丝绸/木纹方向感），观感参数。 */
  aniso: number;
  /** parametric=纯参数零贴图；texture=可配 CC0 PBR 贴图懒加载（默认关）。 */
  pbrTier: 'parametric' | 'texture';
}
export const MATERIAL_FAMILIES: Readonly<Record<string, string>> = {"metal": "金属", "mineral": "玉石矿物", "wood": "木材", "textile": "织物", "leather": "皮革", "ceramic": "陶瓷", "stone": "石材建筑", "paper": "纸张", "transparent": "透明物质", "fantasy": "幻想材质"};
const BASIS: Readonly<Record<string, MaterialBasis>> = { m: 'measured', i: 'industry', d: 'derived', p: 'pending' };
const TEXTURE_FAMILIES = new Set(['wood', 'textile', 'leather', 'stone']);
// 行格式：[refId, family, label, color, metal, rough, texture, trans, sheen, emit, ior(0=无), basis(m/i/d/p), aniso]
const ROWS: readonly (readonly [string,string,string,string,number,number,number,number,number,number,number,string,number])[] = [
  ["metal.gold", "metal", "黄金", "#ffd891", 1, 0.19, 0, 0, 0, 0, 0, "m", 0],
  ["metal.silver", "metal", "白银", "#f7f4e8", 1, 0.18, 0, 0, 0, 0, 0, "m", 0],
  ["metal.copper", "metal", "赤铜", "#f7bc9e", 1, 0.22, 1, 0, 0, 0, 0, "m", 0],
  ["metal.brass", "metal", "黄铜", "#f9e596", 1, 0.23, 1, 0, 0, 0, 0, "m", 0],
  ["metal.bronze", "metal", "青铜", "#c9974f", 1, 0.32, 1, 0, 0, 0, 0, "p", 0],
  ["metal.cupronickel", "metal", "白铜", "#cfc8b8", 1, 0.3, 1, 0, 0, 0, 0, "p", 0],
  ["metal.iron", "metal", "铁", "#c4c6c6", 1, 0.38, 1, 0, 0, 0, 0, "m", 0],
  ["metal.steel", "metal", "拉丝钢", "#abb4b8", 1, 0.28, 2, 0, 0, 0, 0, "i", 0.8],
  ["metal.polished-steel", "metal", "抛光钢", "#c9ccce", 1, 0.12, 0, 0, 0, 0, 0, "i", 0.3],
  ["metal.cast-iron", "metal", "铸铁", "#55504c", 0.6, 0.62, 1, 0, 0, 0, 0, "i", 0],
  ["metal.aluminum", "metal", "铝", "#e8eaea", 1, 0.25, 1, 0, 0, 0, 0, "m", 0],
  ["metal.titanium", "metal", "钛", "#c1baaf", 1, 0.3, 1, 0, 0, 0, 0, "m", 0.2],
  ["metal.platinum", "metal", "铂", "#d3cec6", 1, 0.16, 0, 0, 0, 0, 0, "m", 0],
  ["metal.lead", "metal", "铅", "#d0cfd2", 1, 0.45, 1, 0, 0, 0, 0, "m", 0],
  ["metal.tin", "metal", "锡", "#d8d8d4", 1, 0.32, 1, 0, 0, 0, 0, "p", 0],
  ["metal.zinc", "metal", "锌", "#b9c0c2", 1, 0.4, 1, 0, 0, 0, 0, "p", 0],
  ["metal.nickel", "metal", "镍", "#d4cdc0", 1, 0.24, 1, 0, 0, 0, 0, "m", 0],
  ["metal.chrome", "metal", "铬", "#c4c5c4", 1, 0.08, 0, 0, 0, 0, 0, "m", 0],
  ["metal.rust", "metal", "氧化铁锈", "#8a4b2d", 0, 0.92, 10, 0, 0, 0, 0, "i", 0],
  ["metal.verdigris", "metal", "铜绿", "#4f9a86", 0, 0.85, 10, 0, 0, 0, 0, "d", 0],
  ["mineral.jade", "mineral", "青玉", "#5c9979", 0, 0.21, 3, 0.23, 0, 0, 1.61, "d", 0],
  ["mineral.white-jade", "mineral", "白玉", "#e4dcc4", 0, 0.22, 3, 0.19, 0, 0, 1.61, "d", 0],
  ["mineral.jadeite", "mineral", "翡翠", "#2e8b6e", 0, 0.16, 3, 0.18, 0, 0, 1.66, "m", 0],
  ["mineral.nephrite", "mineral", "和田玉", "#d8d2b8", 0, 0.2, 3, 0.2, 0, 0, 1.61, "m", 0],
  ["mineral.obsidian", "mineral", "黑曜石", "#34303c", 0, 0.13, 3, 0, 0, 0, 1.5, "m", 0],
  ["mineral.agate", "mineral", "玛瑙", "#b66e4c", 0, 0.18, 4, 0.13, 0, 0, 1.537, "m", 0],
  ["mineral.quartz", "mineral", "石英", "#d9d8d5", 0, 0.13, 3, 0.38, 0, 0, 1.549, "m", 0],
  ["mineral.amethyst", "mineral", "紫水晶", "#8a6bb8", 0, 0.14, 3, 0.35, 0, 0, 1.549, "m", 0],
  ["mineral.chalcedony", "mineral", "玉髓", "#c9b8a6", 0, 0.2, 3, 0.3, 0, 0, 1.535, "m", 0],
  ["mineral.turquoise", "mineral", "绿松石", "#4aa8a2", 0, 0.36, 4, 0, 0, 0, 1.63, "m", 0],
  ["mineral.lapis", "mineral", "青金石", "#27408b", 0, 0.28, 4, 0, 0, 0, 1.5, "m", 0],
  ["mineral.malachite", "mineral", "孔雀石", "#2f7d5c", 0, 0.3, 4, 0, 0, 0, 0, "d", 0],
  ["mineral.pearl", "mineral", "珍珠", "#efe9dc", 0, 0.24, 3, 0.08, 0.6, 0, 1.61, "m", 0],
  ["mineral.coral", "mineral", "珊瑚", "#c65a4a", 0, 0.34, 4, 0, 0, 0, 1.565, "m", 0],
  ["mineral.diamond", "mineral", "钻石", "#eef2f2", 0, 0.05, 0, 0.55, 0, 0, 2.417, "m", 0],
  ["mineral.ruby", "mineral", "红宝石", "#a31632", 0, 0.1, 3, 0.3, 0, 0, 1.765, "m", 0],
  ["mineral.sapphire", "mineral", "蓝宝石", "#1f3f8f", 0, 0.1, 3, 0.3, 0, 0, 1.765, "m", 0],
  ["mineral.emerald", "mineral", "祖母绿", "#1e7d55", 0, 0.14, 3, 0.28, 0, 0, 1.589, "m", 0],
  ["mineral.garnet", "mineral", "石榴石", "#7d1f2d", 0, 0.16, 3, 0.22, 0, 0, 1.765, "m", 0],
  ["mineral.moonstone", "mineral", "月光石", "#dfe3e8", 0, 0.18, 3, 0.25, 0.4, 0, 1.522, "m", 0],
  ["mineral.opal", "mineral", "欧泊", "#e8e0d4", 0, 0.2, 4, 0.3, 0.5, 0, 1.42, "m", 0],
  ["mineral.shoushan", "mineral", "寿山石", "#cbb894", 0, 0.42, 4, 0.05, 0, 0, 0, "p", 0],
  ["mineral.tianhuang", "mineral", "田黄", "#d9a84e", 0, 0.38, 4, 0.1, 0, 0, 0, "p", 0],
  ["mineral.chicken-blood", "mineral", "鸡血石", "#8f2f28", 0, 0.36, 4, 0, 0, 0, 0, "p", 0],
  ["mineral.xiuyu", "mineral", "岫玉", "#7fa88a", 0, 0.24, 3, 0.2, 0, 0, 0, "p", 0],
  ["wood.rosewood", "wood", "紫檀", "#743d39", 0, 0.39, 5, 0, 0, 0, 0, "d", 0.3],
  ["wood.huanghuali", "wood", "黄花梨", "#a5713f", 0, 0.42, 5, 0, 0, 0, 0, "p", 0.3],
  ["wood.hongmu", "wood", "红木", "#7a3b2e", 0, 0.44, 5, 0, 0, 0, 0, "d", 0.3],
  ["wood.nanmu", "wood", "楠木", "#b08d57", 0, 0.5, 5, 0, 0, 0, 0, "d", 0.3],
  ["wood.camphor", "wood", "樟木", "#b58a5e", 0, 0.55, 5, 0, 0, 0, 0, "i", 0.3],
  ["wood.pine", "wood", "松木", "#c3a071", 0, 0.53, 5, 0, 0, 0, 0, "i", 0.3],
  ["wood.fir", "wood", "杉木", "#c8a878", 0, 0.58, 5, 0, 0, 0, 0, "i", 0.3],
  ["wood.cypress", "wood", "柏木", "#a87f52", 0, 0.52, 5, 0, 0, 0, 0, "i", 0.3],
  ["wood.oak", "wood", "橡木", "#b99662", 0, 0.48, 5, 0, 0, 0, 0, "i", 0.3],
  ["wood.walnut", "wood", "胡桃木", "#805336", 0, 0.39, 5, 0, 0, 0, 0, "i", 0.3],
  ["wood.ebony", "wood", "乌木", "#45372d", 0, 0.34, 5, 0, 0, 0, 0, "d", 0.3],
  ["wood.bamboo", "wood", "竹材", "#aeb078", 0, 0.45, 5, 0, 0, 0, 0, "i", 0.4],
  ["wood.rattan", "wood", "藤", "#c2a06b", 0, 0.6, 5, 0, 0, 0, 0, "i", 0.4],
  ["wood.cork", "wood", "软木", "#c49a68", 0, 0.85, 10, 0, 0, 0, 0, "i", 0],
  ["wood.bark", "wood", "树皮", "#5d4632", 0, 0.95, 10, 0, 0, 0, 0, "i", 0],
  ["textile.silk", "textile", "丝绸", "#a85a72", 0, 0.28, 6, 0, 0.85, 0, 1.54, "m", 0.7],
  ["textile.brocade", "textile", "织锦", "#9b583f", 0, 0.42, 8, 0, 0.75, 0, 0, "i", 0.5],
  ["textile.satin", "textile", "缎", "#b8c4ce", 0, 0.3, 6, 0, 0.9, 0, 0, "i", 0.7],
  ["textile.jinduan", "textile", "锦缎", "#a34a56", 0, 0.36, 8, 0, 0.85, 0, 0, "i", 0.6],
  ["textile.ling", "textile", "绫", "#c9b8a0", 0, 0.44, 6, 0, 0.6, 0, 0, "i", 0.5],
  ["textile.luo", "textile", "罗", "#d3c6ae", 0, 0.52, 6, 0.15, 0.5, 0, 0, "i", 0.5],
  ["textile.sha", "textile", "纱", "#e3dccb", 0, 0.6, 6, 0.35, 0.4, 0, 0, "i", 0.4],
  ["textile.linen", "textile", "亚麻", "#b7a88c", 0, 0.86, 6, 0, 0.25, 0, 0, "i", 0.2],
  ["textile.ramie", "textile", "苎麻", "#c4b694", 0, 0.88, 6, 0, 0.2, 0, 0, "i", 0.2],
  ["textile.cotton", "textile", "棉布", "#d6d0bd", 0, 0.79, 6, 0, 0.22, 0, 0, "i", 0],
  ["textile.coarse", "textile", "粗布", "#a99a80", 0, 0.92, 6, 0, 0.1, 0, 0, "i", 0],
  ["textile.wool", "textile", "羊毛", "#82756f", 0, 0.91, 7, 0, 0.75, 0, 0, "i", 0],
  ["textile.felt", "textile", "毡", "#8d7d6b", 0, 0.94, 7, 0, 0.5, 0, 0, "i", 0],
  ["textile.velvet", "textile", "绒布", "#65446c", 0, 0.61, 7, 0, 1, 0, 0, "i", 0.3],
  ["textile.embroidery", "textile", "刺绣面", "#b06a5a", 0, 0.55, 8, 0, 0.6, 0, 0, "d", 0.3],
  ["textile.xiabu", "textile", "夏布", "#cbbc9c", 0, 0.84, 6, 0.08, 0.25, 0, 0, "i", 0.2],
  ["textile.gebu", "textile", "葛布", "#b3a37f", 0, 0.87, 6, 0, 0.2, 0, 0, "d", 0.2],
  ["textile.fur", "textile", "皮毛", "#7d5f45", 0, 0.9, 7, 0, 0.8, 0, 0, "d", 0.4],
  ["textile.coir", "textile", "蓑衣草编", "#9a8a5c", 0, 0.93, 6, 0, 0.15, 0, 0, "d", 0.3],
  ["textile.canvas", "textile", "帆布", "#c9bfa4", 0, 0.85, 6, 0, 0.15, 0, 0, "i", 0],
  ["leather.tan", "leather", "熟牛皮", "#a57246", 0, 0.59, 7, 0, 0, 0, 0, "i", 0],
  ["leather.black", "leather", "黑皮革", "#3f3a35", 0, 0.38, 7, 0, 0, 0, 0, "i", 0],
  ["leather.suede", "leather", "麂皮", "#b39674", 0, 0.91, 7, 0, 0.35, 0, 0, "i", 0],
  ["leather.red", "leather", "染红皮革", "#824444", 0, 0.48, 7, 0, 0, 0, 0, "i", 0],
  ["leather.rawhide", "leather", "生皮", "#c0a887", 0, 0.83, 7, 0, 0, 0, 0, "i", 0],
  ["leather.goatskin", "leather", "羊皮", "#c7ad84", 0, 0.66, 7, 0, 0, 0, 0, "i", 0],
  ["leather.deerskin", "leather", "鹿皮", "#bb9868", 0, 0.72, 7, 0, 0.15, 0, 0, "i", 0],
  ["leather.fishskin", "leather", "鱼皮", "#8fa3a0", 0, 0.5, 8, 0, 0.3, 0, 0, "d", 0],
  ["leather.lacquered", "leather", "漆皮", "#2e2a28", 0, 0.16, 9, 0, 0, 0, 0, "i", 0],
  ["leather.worn", "leather", "旧皮革", "#685044", 0, 0.68, 7, 0, 0, 0, 0, "i", 0],
  ["ceramic.celadon", "ceramic", "青瓷", "#93b2a1", 0, 0.12, 9, 0, 0, 0, 0, "i", 0],
  ["ceramic.white", "ceramic", "白瓷", "#e9e4d7", 0, 0.11, 9, 0, 0, 0, 0, "i", 0],
  ["ceramic.blue-white", "ceramic", "青花瓷", "#dfe4e6", 0, 0.12, 8, 0, 0, 0, 0, "i", 0],
  ["ceramic.black", "ceramic", "黑釉", "#454349", 0, 0.14, 9, 0, 0, 0, 0, "i", 0],
  ["ceramic.crackle", "ceramic", "开片釉", "#c5c0a6", 0, 0.19, 9, 0, 0, 0, 0, "i", 0],
  ["ceramic.ru", "ceramic", "汝窑天青", "#a8bfb4", 0, 0.16, 9, 0, 0, 0, 0, "d", 0],
  ["ceramic.jun", "ceramic", "钧窑窑变", "#7d6a8a", 0, 0.18, 9, 0, 0, 0, 0, "d", 0],
  ["ceramic.zisha", "ceramic", "紫砂", "#7a4a3a", 0, 0.72, 7, 0, 0, 0, 0, "i", 0],
  ["ceramic.terracotta", "ceramic", "陶土", "#af6c50", 0, 0.84, 7, 0, 0, 0, 0, "i", 0],
  ["ceramic.stoneware", "ceramic", "粗陶", "#a1927d", 0, 0.65, 7, 0, 0, 0, 0, "i", 0],
  ["ceramic.roof-tile", "ceramic", "瓦", "#6f6a63", 0, 0.8, 10, 0, 0, 0, 0, "i", 0],
  ["ceramic.brickware", "ceramic", "砖陶", "#9c6a52", 0, 0.88, 10, 0, 0, 0, 0, "i", 0],
  ["ceramic.tile", "ceramic", "瓷砖", "#dde3e0", 0, 0.14, 9, 0, 0, 0, 0, "i", 0],
  ["ceramic.enamel", "ceramic", "珐琅", "#3f6d8e", 0, 0.15, 9, 0, 0, 0, 0, "i", 0],
  ["ceramic.glass-glaze", "ceramic", "玻璃釉面", "#b7c9c2", 0, 0.08, 9, 0.15, 0, 0, 0, "i", 0],
  ["stone.marble", "stone", "大理石", "#d9d5ce", 0, 0.24, 4, 0, 0, 0, 1.57, "m", 0],
  ["stone.white-marble", "stone", "汉白玉", "#ece8df", 0, 0.28, 4, 0, 0, 0, 1.57, "d", 0],
  ["stone.granite", "stone", "花岗岩", "#969493", 0, 0.53, 10, 0, 0, 0, 0, "i", 0],
  ["stone.slate", "stone", "板岩", "#626e70", 0, 0.72, 5, 0, 0, 0, 0, "i", 0.2],
  ["stone.sandstone", "stone", "砂岩", "#b59b77", 0, 0.83, 10, 0, 0, 0, 0, "i", 0],
  ["stone.limestone", "stone", "石灰岩", "#c9c2ae", 0, 0.78, 10, 0, 0, 0, 0, "i", 0],
  ["stone.basalt", "stone", "玄武岩", "#4a4a4e", 0, 0.7, 10, 0, 0, 0, 0, "i", 0],
  ["stone.blue-brick", "stone", "青砖", "#6b7378", 0, 0.9, 10, 0, 0, 0, 0, "i", 0],
  ["stone.red-brick", "stone", "红砖", "#a65a44", 0, 0.9, 10, 0, 0, 0, 0, "i", 0],
  ["stone.brick", "stone", "砖", "#a66450", 0, 0.9, 10, 0, 0, 0, 0, "i", 0],
  ["stone.plaster", "stone", "灰泥", "#c5c1b7", 0, 0.94, 7, 0, 0, 0, 0, "i", 0],
  ["stone.concrete", "stone", "混凝土", "#b0aca4", 0, 0.88, 10, 0, 0, 0, 0, "i", 0],
  ["stone.rammed-earth", "stone", "夯土", "#b09468", 0, 0.96, 10, 0, 0, 0, 0, "i", 0],
  ["stone.adobe", "stone", "土坯", "#b59a72", 0, 0.95, 10, 0, 0, 0, 0, "i", 0],
  ["stone.blue-tile", "stone", "青瓦", "#5f6b70", 0, 0.82, 10, 0, 0, 0, 0, "i", 0],
  ["stone.slab", "stone", "石板", "#8d8d88", 0, 0.76, 10, 0, 0, 0, 0, "i", 0],
  ["stone.pebble", "stone", "鹅卵石", "#9a948a", 0, 0.55, 4, 0, 0, 0, 0, "i", 0],
  ["stone.painted-wood", "stone", "木构彩绘", "#9c5a44", 0, 0.6, 8, 0, 0, 0, 0, "d", 0],
  ["stone.lacquer", "stone", "大漆", "#3a2a26", 0, 0.22, 9, 0, 0, 0, 0, "p", 0],
  ["stone.glazed-tile", "stone", "琉璃瓦", "#4f7d6a", 0, 0.16, 9, 0, 0, 0, 0, "i", 0],
  ["paper.rice", "paper", "宣纸", "#e5dbc3", 0, 0.91, 6, 0, 0, 0, 0, "i", 0],
  ["paper.cotton", "paper", "棉纸", "#e2ddd0", 0, 0.94, 6, 0, 0, 0, 0, "i", 0],
  ["paper.bamboo", "paper", "竹纸", "#ddd2b4", 0, 0.92, 6, 0, 0, 0, 0, "i", 0],
  ["paper.hemp", "paper", "麻纸", "#d3c4a2", 0, 0.93, 6, 0, 0, 0, 0, "i", 0],
  ["paper.parchment", "paper", "羊皮纸", "#ceb58e", 0, 0.83, 7, 0, 0, 0, 0, "i", 0],
  ["paper.kraft", "paper", "牛皮纸", "#b58e62", 0, 0.9, 6, 0, 0, 0, 0, "i", 0],
  ["paper.old", "paper", "旧纸", "#bda27c", 0, 0.86, 7, 0, 0, 0, 0, "i", 0],
  ["paper.coated", "paper", "涂布纸", "#e2e2dd", 0, 0.34, 0, 0, 0, 0, 0, "i", 0],
  ["paper.silk", "paper", "绢本", "#e0d6bc", 0, 0.62, 6, 0.06, 0.5, 0, 0, "d", 0.4],
  ["paper.bamboo-slip", "paper", "简牍竹片", "#c2a878", 0, 0.7, 5, 0, 0, 0, 0, "i", 0.4],
  ["transparent.glass", "transparent", "玻璃", "#b1cbd1", 0, 0.075, 0, 0.9, 0, 0, 1.52, "m", 0],
  ["transparent.borosilicate", "transparent", "硼硅玻璃", "#c3d5d8", 0, 0.06, 0, 0.92, 0, 0, 1.525, "m", 0],
  ["transparent.fused-silica", "transparent", "熔融石英", "#d4dee2", 0, 0.05, 0, 0.94, 0, 0, 1.459, "m", 0],
  ["transparent.lead-glass", "transparent", "铅玻璃", "#c9d4d6", 0, 0.07, 0, 0.9, 0, 0, 1.69, "m", 0],
  ["transparent.crystal-glass", "transparent", "水晶玻璃", "#d8e2e4", 0, 0.06, 0, 0.92, 0, 0, 1.69, "d", 0],
  ["transparent.green-glass", "transparent", "绿玻璃", "#6f9c79", 0, 0.1, 0, 0.84, 0, 0, 1.52, "d", 0],
  ["transparent.frosted", "transparent", "磨砂玻璃", "#c1d0cf", 0, 0.58, 10, 0.65, 0, 0, 1.52, "d", 0],
  ["transparent.water", "transparent", "水", "#83b7ca", 0, 0.06, 0, 0.93, 0, 0, 1.333, "m", 0],
  ["transparent.ice", "transparent", "冰", "#b9d6e1", 0, 0.17, 4, 0.8, 0, 0, 1.31, "p", 0],
  ["transparent.amber", "transparent", "琥珀", "#ca8b3c", 0, 0.17, 3, 0.65, 0, 0, 1.542, "m", 0],
  ["fantasy.spirit", "fantasy", "灵晶", "#6bb9a5", 0, 0.18, 4, 0.4, 0, 0.26, 1.549, "d", 0],
  ["fantasy.moonstone", "fantasy", "月华石", "#8e9ebf", 0, 0.22, 3, 0.3, 0, 0.11, 1.522, "d", 0],
  ["fantasy.ember", "fantasy", "余烬晶", "#c15732", 0.1, 0.39, 4, 0, 0, 0.36, 1.5, "d", 0],
  ["fantasy.void", "fantasy", "虚空合金", "#423d66", 0.93, 0.22, 2, 0, 0, 0.08, 0, "d", 0.3],
  ["fantasy.star", "fantasy", "星砂", "#7c9daf", 0.4, 0.34, 10, 0, 0, 0.16, 1.549, "d", 0],
  ["fantasy.dragon", "fantasy", "赤鳞", "#8d4940", 0.2, 0.43, 8, 0, 0.35, 0, 0, "d", 0.3],
  ["fantasy.cold-jade", "fantasy", "寒玉", "#bcd8d2", 0, 0.16, 3, 0.35, 0, 0.06, 1.61, "d", 0],
  ["fantasy.black-iron", "fantasy", "玄铁", "#3d4148", 1, 0.42, 1, 0, 0, 0, 0, "d", 0],
  ["fantasy.mithril", "fantasy", "秘银", "#eef0ea", 1, 0.14, 0, 0, 0, 0.05, 0, "d", 0],
  ["fantasy.adamantine", "fantasy", "精金", "#ffe6a8", 1, 0.16, 0, 0, 0, 0.05, 0, "d", 0],
  ["fantasy.dragon-blood", "fantasy", "龙血石", "#8f2f35", 0, 0.2, 4, 0.15, 0, 0.08, 1.537, "d", 0],
  ["fantasy.shark-silk", "fantasy", "鲛绡", "#cfe0dc", 0, 0.24, 6, 0.3, 0.9, 0, 1.54, "d", 0.7],
  ["fantasy.phoenix-feather", "fantasy", "凤羽", "#c96a3a", 0, 0.5, 7, 0, 0.9, 0.12, 0, "d", 0.6],
  ["fantasy.night-pearl", "fantasy", "夜明珠", "#d8e4c8", 0, 0.2, 3, 0.3, 0, 0.45, 1.434, "d", 0],
  ["fantasy.chaos", "fantasy", "混沌原石", "#5a5266", 0.3, 0.48, 10, 0.1, 0, 0.1, 0, "d", 0],
];
export const MATERIAL_PRESETS: readonly MaterialPreset[] = ROWS.map(
  ([refId, family, label, color, metal, rough, texture, trans, sheen, emit, ior, basis, aniso]) => ({
    refId, family, label, color, metal, rough, texture, trans, sheen, emit,
    ...(ior > 0 ? { ior } : {}),
    basis: BASIS[basis] ?? 'derived',
    aniso,
    pbrTier: TEXTURE_FAMILIES.has(family) ? 'texture' as const : 'parametric' as const,
  }));
const BY_ID = new Map(MATERIAL_PRESETS.map(p => [p.refId, p]));
export const MATERIAL_REF_IDS: readonly string[] = MATERIAL_PRESETS.map(p => p.refId);

// refId 别名扩接住（F/G/E/C 量跑实测：池名不进提示词时模型写裸名 obsidian/zitan、
// wood.zitan、red-sandalwood）。只做无歧义补全：裸后缀在全池唯一才补族前缀
// （cotton/black/silk/bamboo/moonstone 两族都有，不猜）；中文名（黑曜石/紫檀/青瓷）与拼音/英文别名查表；
// 大小写与 _/空格分隔归一。接不住仍只作标识文本，不猜材质。
const NAME_ALIASES: Readonly<Record<string, string>> = {
  zitan: 'wood.rosewood', sandalwood: 'wood.rosewood', 'red-sandalwood': 'wood.rosewood',
  'rose-wood': 'wood.rosewood', heiyaoshi: 'mineral.obsidian', qingci: 'ceramic.celadon',
  baiyu: 'mineral.white-jade', qingyu: 'mineral.jade', xuanzhi: 'paper.rice',
  jadeite: 'mineral.jadeite', feicui: 'mineral.jadeite', hetianyu: 'mineral.nephrite',
  huanghuali: 'wood.huanghuali', tianhuang: 'mineral.tianhuang', shoushan: 'mineral.shoushan',
  zisha: 'ceramic.zisha', porcelain: 'ceramic.white',
  '古铜': 'metal.bronze', '锻铁': 'metal.cast-iron', '纯铜': 'metal.copper',
};
const BY_LABEL = new Map(MATERIAL_PRESETS.map(p => [p.label, p.refId]));
const BY_SUFFIX = new Map<string, string | null>();
for (const preset of MATERIAL_PRESETS) {
  const suffix = preset.refId.split('.')[1]!;
  BY_SUFFIX.set(suffix, BY_SUFFIX.has(suffix) ? null : preset.refId); // 撞名置空，不猜
}

/** 把模型写的 refId 归一为预设池标准 id；无歧义才归一，接不住返回 undefined。 */
export function canonicalMaterialRefId(refId: unknown): string | undefined {
  if (typeof refId !== 'string') return undefined;
  const raw = refId.trim();
  if (!raw) return undefined;
  if (BY_ID.has(raw)) return raw;
  if (BY_LABEL.has(raw)) return BY_LABEL.get(raw);
  if (NAME_ALIASES[raw]) return NAME_ALIASES[raw];
  if (raw.endsWith('木') && BY_LABEL.has(raw.slice(0, -1))) return BY_LABEL.get(raw.slice(0, -1)); // 紫檀木
  const norm = raw.toLowerCase().replace(/[\s_]+/g, '-');
  if (BY_ID.has(norm)) return norm;
  if (NAME_ALIASES[norm]) return NAME_ALIASES[norm];
  const bare = BY_SUFFIX.get(norm);
  if (bare) return bare;
  // 族.名形：名段是别名/中文名/后缀时补全（如 wood.zitan、wood.紫檀）。
  // 错族前缀（compact 量跑实测 stone.obsidian，池里 mineral.obsidian）：
  // 名段在全池唯一确定一个预设时族段写错不猜错——别名/中文名/唯一后缀
  // 都只指向一个 id，族段只是冗余信息，丢弃它无歧义。撞名后缀
  // （cotton/black，BY_SUFFIX 置空）仍不猜。
  const dot = norm.lastIndexOf('.');
  if (dot > 0) {
    const family = norm.slice(0, dot); const name = norm.slice(dot + 1);
    const candidate = `${family}.${name}`;
    if (BY_ID.has(candidate)) return candidate;
    const alias = NAME_ALIASES[name];
    if (alias) return alias;
    const byLabel = BY_LABEL.get(raw.slice(raw.lastIndexOf('.') + 1).trim());
    if (byLabel) return byLabel;
    const bySuffix = BY_SUFFIX.get(name);
    if (bySuffix) return bySuffix;
  }
  return undefined;
}

export function resolveMaterialPreset(refId: unknown): MaterialPreset | undefined {
  const canonical = canonicalMaterialRefId(refId);
  return canonical ? BY_ID.get(canonical) : undefined;
}
