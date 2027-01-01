// 153 术语表拆分 + 通用拆分法（分层浏览版）。
// 通用法（sectionSplitter）独立测试 + 读工具 read_world_logic 的分层浏览测试。
// 分层浏览：不填参数先看分类（节名）→ 填 category 点进一类看词条名 → 填 term 点进词条看内容。
import { expect, test} from 'bun:test';
import { WORLD_LOGIC_BOOK as LIVE } from '../src/wanshi/text/worlds/mortalLogic';
import { WORLD_LOGIC_BOOK} from '../src/wanshi/text/worldLogicBook';
import { splitByHeading, findUnit, lookupUnit, browseUnits, listUnitNames, namesOfHeading, stripNumberPrefix} from '../src/wanshi/core/sectionSplitter';
import { toolRegistry} from '../src/wanshi/core/kernel/toolRegistry';
import { newGameState} from '../src/wanshi/types';

const mem = new Map<string, string>();
const ls = {
getItem: (k: string) => (mem.has(k)? (mem.get(k) as string): null),
setItem: (k: string, v: string) => { mem.set(String(k), String(v));},
removeItem: (k: string) => { mem.delete(String(k));},
};
(globalThis as unknown as Record<string, unknown>).localStorage = ls;
(globalThis as unknown as Record<string, unknown>).window = { localStorage: ls};

const GLOSSARY = WORLD_LOGIC_BOOK['术语表'];
const FOOTNOTE = '本章节仅补充其领域';

function readWorldLogic(args: Record<string, unknown>): string {
const st = newGameState();
const reg = toolRegistry.get('read_world_logic')!;
return reg.handler(st, args, { name: 'read_world_logic'});
}

/* —— 通用法：标题名拆解 —— */

test('namesOfHeading：括号别名、斜杠并列、去序号前缀', () => {
expect(namesOfHeading('筑基丹（升仙丸）')).toEqual(expect.arrayContaining(['筑基丹', '升仙丸']));
expect(namesOfHeading('天劫（小天劫 / 大天劫 / 化形雷劫 / 仙劫）')).toEqual(
expect.arrayContaining(['天劫', '小天劫', '大天劫', '化形雷劫', '仙劫']),
);
expect(namesOfHeading('丹灵根 / 器灵根')).toEqual(expect.arrayContaining(['丹灵根', '器灵根']));
expect(namesOfHeading('二、灵根')).toEqual(expect.arrayContaining(['二、灵根', '灵根']));
expect(namesOfHeading('十、原文异文与叫法不一（只记与术语有关的）')).toEqual(
expect.arrayContaining(['原文异文与叫法不一', '只记与术语有关的']),
);
});

test('stripNumberPrefix：中文与阿拉伯序号', () => {
expect(stripNumberPrefix('二、灵根')).toBe('灵根');
expect(stripNumberPrefix('十一、原文未给定义、此次未收的词')).toBe('原文未给定义、此次未收的词');
expect(stripNumberPrefix('3. 功法')).toBe('功法');
expect(stripNumberPrefix('灵石')).toBe('灵石');
});

/* —— 通用法：按标题切分 —— */

test('splitByHeading：术语表按 #### 切出 54 条、按 ### 切出 11 节', () => {
const entries = splitByHeading(GLOSSARY, 4);
expect(entries.units).toHaveLength(54);
expect(entries.units[0].name).toBe('境界三阶段（总纲）');
expect(entries.preamble).toContain('每个词只写原文里有的意思');
// 节标题不漏进上一条：最后一条（修仙家族）不应含 ### 十一节标题
const last = entries.units[entries.units.length - 1];
expect(last.name).toBe('修仙家族');
expect(last.text).not.toContain('### 十一');

const sections = splitByHeading(GLOSSARY, 3);
expect(sections.units).toHaveLength(11);
expect(sections.units[0].name).toBe('一、境界阶梯');
expect(sections.units[1].name).toBe('二、灵根');
// 节内含该节的全部条目
expect(sections.units[1].text).toContain('#### 伪灵根');
expect(sections.units[1].text).not.toContain('#### 筑基丹');
});

test('splitByHeading：无标题的文本切不出单元', () => {
const doc = splitByHeading('只有正文，没有标题。', 4);
expect(doc.units).toHaveLength(0);
expect(doc.preamble).toBe('只有正文，没有标题。');
});

test('findUnit：全名、别名都能命中，找不到返回 undefined', () => {
const entries = splitByHeading(GLOSSARY, 4);
const byName = findUnit(entries.units, '筑基丹');
expect(byName).toBeDefined();
expect(byName!.text).toContain('升仙丸');
// 别名也能命中同一条
const byAlias = findUnit(entries.units, '升仙丸');
expect(byAlias).toBeDefined();
expect(byAlias!.name).toBe(byName!.name);
// 斜杠并列名的另一半也能命中
expect(findUnit(entries.units, '器灵根')?.name).toBe('丹灵根 / 器灵根');
expect(findUnit(entries.units, '不存在的词')).toBeUndefined();
expect(findUnit(entries.units, '')).toBeUndefined();
});

test('lookupUnit：按名取回全文', () => {
const entry = lookupUnit(GLOSSARY, '筑基丹', [3, 4]);
expect(entry).toBeDefined();
expect(entry!).toContain('#### 筑基丹（升仙丸）');
expect(entry!.length).toBeLessThan(1000);
expect(lookupUnit(GLOSSARY, '不存在的词', [3, 4])).toBeUndefined();
});

test('listUnitNames：列出某一级的全部单元名', () => {
const sections = listUnitNames(GLOSSARY, 3);
expect(sections).toHaveLength(11);
expect(sections[1]).toBe('二、灵根');
const entries = listUnitNames(GLOSSARY, 4);
expect(entries).toHaveLength(54);
expect(entries).toContain('筑基丹（升仙丸）');
});

/* —— 通用法：分层浏览 —— */

test('browseUnits：不填参数给分类列表', () => {
const r = browseUnits(GLOSSARY, {}, 3, 4);
expect(r.kind).toBe('categories');
expect(r.names).toHaveLength(11);
expect(r.names![1]).toBe('二、灵根');
expect(r.text).toContain('每个词只写原文里有的意思');
});

test('browseUnits：填 category 给该类下的词条名列表', () => {
const r = browseUnits(GLOSSARY, { category: '灵根'}, 3, 4);
expect(r.kind).toBe('entries');
expect(r.sectionName).toBe('二、灵根');
expect(r.names).toHaveLength(7);
expect(r.names).toContain('灵根（总）');
expect(r.names).toContain('伪灵根');
expect(r.names).toContain('天灵根（天根）');
// 只给名，不给具体内容
expect(r.text).toBeUndefined();
});

test('browseUnits：该类无条时直接给整节全文', () => {
const r = browseUnits(GLOSSARY, { category: '原文异文与叫法不一'}, 3, 4);
expect(r.kind).toBe('content');
expect(r.text).toContain('### 十、原文异文与叫法不一');
expect(r.text).toContain('控物术 / 驱物术');
});

test('browseUnits：填 term 给该条全文（term 优先于 category）', () => {
const r = browseUnits(GLOSSARY, { term: '筑基丹'}, 3, 4);
expect(r.kind).toBe('content');
expect(r.text).toContain('#### 筑基丹（升仙丸）');
expect(r.text!.length).toBeLessThan(1000);
// term 是别名也能命中
const byAlias = browseUnits(GLOSSARY, { term: '升仙丸'}, 3, 4);
expect(byAlias.kind).toBe('content');
expect(byAlias.text).toContain('#### 筑基丹（升仙丸）');
});

test('browseUnits：点名要不到返回 not-found', () => {
expect(browseUnits(GLOSSARY, { term: '不存在的词'}, 3, 4).kind).toBe('not-found');
expect(browseUnits(GLOSSARY, { category: '不存在的类'}, 3, 4).kind).toBe('not-found');
});

/* —— 读工具：read_world_logic 分层浏览 —— */

test('不填参数先看分类：只给 11 个节名，不给具体内容', () => {
const out = readWorldLogic({ section: '术语表'});
expect(out).toContain('分类：');
expect(out).toContain('一、境界阶梯');
expect(out).toContain('二、灵根');
expect(out).toContain('十一、未定之事');
// 只给分类名，不给条目内容
expect(out).not.toContain('十三层为顶峰');
expect(out).not.toContain('升仙大会是唯一的对外口子');
expect(out).toContain('填 category=类名');
expect(out).toContain(FOOTNOTE);
expect(out.length).toBeLessThan(1500);
});

test('填 category 点进一类：只给该类下的词条名', () => {
const out = readWorldLogic({ section: '术语表', category: '灵根'});
expect(out).toContain('词条：');
expect(out).toContain('灵根（总）');
expect(out).toContain('伪灵根');
expect(out).toContain('天灵根（天根）');
// 只给词条名，不给具体内容，也不给别类的词条
expect(out).not.toContain('十三层为顶峰');
expect(out).not.toContain('筑基丹');
expect(out).toContain('填 term=词条名');
expect(out.length).toBeLessThan(1000);
});

test('填 category 点进无条的类：直接给整节全文', () => {
const out = readWorldLogic({ section: '术语表', category: '各地叫法'});
expect(out).toContain('### 十、各地叫法');
expect(out).toContain('控物术 / 驱物术');
expect(out).not.toContain('#### 筑基丹');
});

test('填 term 点进词条：只给该条全文', () => {
const out = readWorldLogic({ section: '术语表', term: '筑基丹'});
expect(out).toContain('#### 筑基丹（升仙丸）');
expect(out).toContain('当地药材');
expect(out).not.toContain('升仙大会是唯一的对外口子');
expect(out).not.toContain('#### 炼气期');
expect(out).not.toContain('#### 灵石');
expect(out).toContain(FOOTNOTE);
// 约 300 字 + 脚注，远小于整章 14,039 字
expect(out.length).toBeLessThan(1000);
expect(out.length).toBeLessThan(LIVE.术语表.length / 10);
});

test('填 term 点进词条“炼气期”只给该条', () => {
const out = readWorldLogic({ section: '术语表', term: '炼气期'});
expect(out).toContain('#### 炼气期');
expect(out).toContain('十三层为顶峰');
expect(out).not.toContain('#### 筑基丹');
expect(out.length).toBeLessThan(1000);
});

test('填 term 用别名“升仙丸”命中同一条', () => {
const out = readWorldLogic({ section: '术语表', term: '升仙丸'});
expect(out).toContain('#### 筑基丹（升仙丸）');
expect(out).not.toContain('#### 炼气期');
});

test('点名要不到回退整章并注明', () => {
const out = readWorldLogic({ section: '术语表', term: '不存在的词'});
expect(out).toContain('没找到“不存在的词”，已给整章');
expect(out).toContain('#### 炼气期');
expect(out).toContain('#### 筑基丹');
expect(out.length).toBeGreaterThan(LIVE.术语表.length);
const outCat = readWorldLogic({ section: '术语表', category: '不存在的类'});
expect(outCat).toContain('没找到“不存在的类”，已给整章');
expect(outCat).toContain('#### 炼气期');
});

test('category/term 只对术语表章有效，其他章原样给整章', () => {
const out = readWorldLogic({ section: '灵石与购买力', term: '筑基丹'});
// 章名不在正文里：用该章正文内容断言（首句及末句）
expect(out).toContain('灵石既能支付也能供阵');
expect(out).toContain('只在真实支出发生时扣除');
expect(out).not.toContain('没找到');
// 该章全文，不是被切过的片段
expect(out.startsWith(LIVE['灵石与购买力'])).toBe(true);
const outCat = readWorldLogic({ section: '灵石与购买力', category: '灵根'});
expect(outCat).toContain('灵石既能支付也能供阵');
expect(outCat).not.toContain('没找到');
});

test('read_world_logic 的 spec 声明了可选 category 与 term 参数', () => {
const reg = toolRegistry.get('read_world_logic')!;
const params = reg.spec.parameters as { properties: Record<string, unknown>; required: string[]};
expect(params.properties.category).toBeDefined();
expect(params.properties.term).toBeDefined();
expect(params.required).toEqual(['section']);
});
