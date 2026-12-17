/** 已定分类的原子值；组合方式及描述不在此处臆造。 */
export const XIANXIA_CATEGORIES = Object.freeze({
  灵根属性: Object.freeze(['金', '木', '水', '火', '土']),
  灵根数量: Object.freeze(['单', '双', '三', '四', '五']),
  灵根变异: Object.freeze(['风', '雷', '冰', '暗']),
  灵根: Object.freeze(['伪灵根']),
});

export function categoriesForGenre(genre: string): Record<string, string[]> {
  if (genre !== 'xianxia') return {};
  return Object.fromEntries(Object.entries(XIANXIA_CATEGORIES).map(([key, values]) => [key, [...values]]));
}

const SPIRIT_ROOT_ATOMS = new Set([...XIANXIA_CATEGORIES.灵根属性, ...XIANXIA_CATEGORIES.灵根数量, ...XIANXIA_CATEGORIES.灵根变异]);
/** 灵根选项值是否合法：原子值组合（如金灵根、金木双灵根、变异冰灵根、伪灵根），或自定义选项；天/地/玄/黄等不在原子表里的体系一律不通过。 */
export function isSpiritRootOption(value: unknown): boolean {
 if (typeof value !== 'string') return false;
 if (value === '伪灵根') return true;
 if (/(?:自定义|自设|其他)/.test(value)) return true;
 const core = value.replace(/灵根/g, '').replace(/变异/g, '').replace(/[、，,·\s\-:：]/g, '');
 return core.length > 0 && [...core].every(ch => SPIRIT_ROOT_ATOMS.has(ch));
}
