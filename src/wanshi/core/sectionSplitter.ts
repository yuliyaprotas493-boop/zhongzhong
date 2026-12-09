// 通用拆分法：按 Markdown 标题切分 + 分层浏览。
//
// 任何按标题组织的内容都能用：### 节、#### 条都一样切成单元、按名取回、分层浏览。
// 术语表拆分是第一个应用；新题材、新内容、玩家以后导入的文件都走同一套，
// 不用为每种内容各写一套拆法。
//
// 分层浏览（browseUnits）：模型事先不知道词条名，不靠猜，逐层往下点——
//   1. 不填参数 → 分类列表（节名）；
//   2. 填 category=类名 → 该类下的词条名列表（该类无条时直接给整节全文）；
//   3. 填 term=词条名 → 该条全文。
// 哪个都找不到返回 not-found，由调用方决定回退（术语表是回退整章）。
//
// 用法（新内容接入）：
//   1. 内容按 Markdown 标题组织（### 节、#### 条，标题行独占一行）；
//   2. 调 splitByHeading(text, level) 切成单元；
//   3. 调 findUnit(units, name) 按名取回一个单元；
//   4. 或一步到位调 lookupUnit(text, name, levels) 按名取回全文；
//   5. 分层浏览调 browseUnits(text, { category, term }, 节级, 条级)。

export interface SplitUnit {
  /** 单元名：标题文本（去掉 # 号、去首尾空格） */
  name: string;
  /** 可按名取回的名字：全名、主名、括号内别名、斜杠并列名、去序号前缀后的名 */
  names: string[];
  /** 单元全文（含标题行，到下一个同级或更高级标题之前） */
  text: string;
}

export interface SplitDocument {
  /** 第一个标题之前的前言/说明（可能为空） */
  preamble: string;
  /** 按给定标题级别切出的单元（按原文顺序） */
  units: SplitUnit[];
}

/** 把全角括号统一成半角、去掉全部空白，供按名比对用。 */
export function normalizeName(s: string): string {
  return s.replace(/[（）]/g, (m) => (m === '（' ? '(' : ')')).replace(/\s+/g, '').trim();
}

/** 去掉节名前面的序号前缀（一、二、……、十一、或 1. / 1、）。 */
export function stripNumberPrefix(name: string): string {
  return name.replace(/^[一二三四五六七八九十]+[、．.]\s*/u, '').replace(/^\d+[、．.]\s*/u, '').trim();
}

/**
 * 从标题文本里拆出可按名取回的名字。
 * 例：“筑基丹（升仙丸）”→ [全名, 筑基丹, 升仙丸]；
 * “天劫（小天劫 / 大天劫 / 化形雷劫 / 仙劫）”→ [全名, 天劫, 小天劫, 大天劫, 化形雷劫, 仙劫]；
 * “丹灵根 / 器灵根”→ [全名, 丹灵根, 器灵根]；
 * “二、灵根”→ [全名, 灵根]。
 */
export function namesOfHeading(headingText: string): string[] {
  const names = new Set<string>();
  const full = headingText.trim();
  if (!full) return [];
  names.add(full);
  const base = stripNumberPrefix(full);
  if (base && base !== full) names.add(base);
  // 括号内的别名（可能用 / 或 、分隔多个）
  const paren = full.match(/[（(]([^）)]+)[）)]/);
  let main = full;
  if (paren) {
    main = full.slice(0, paren.index ?? 0).trim();
    const mainBase = stripNumberPrefix(main);
    if (mainBase) names.add(mainBase);
    for (const a of paren[1].split(/[、/]/)) {
      const alias = a.trim();
      if (alias) names.add(alias);
    }
  }
  // 斜杠分隔的并列名
  for (const part of main.split('/')) {
    const p = stripNumberPrefix(part.trim());
    if (p) names.add(p);
  }
  return [...names];
}

/**
 * 把文本按指定级别的 Markdown 标题切成单元。
 * level：标题级别（3 = ###，4 = ####）。
 * 标题行本身归入该单元开头；第一个标题之前的内容归入 preamble。
 * 更高级（# 更少）的标题会结束当前单元，但不归入任何单元（它是父级标题）；
 * 第一个标题之后、未落入任何单元的行（如节标题与首条之间的空行）直接丢弃。
 */
export function splitByHeading(text: string, level: number): SplitDocument {
  const lines = text.split('\n');
  const headingAt = (line: string): { lv: number; title: string } | null => {
    const m = line.match(/^(#{1,6})\s+(.+)$/);
    if (!m) return null;
    return { lv: m[1].length, title: m[2].trim() };
  };
  const preambleLines: string[] = [];
  const units: SplitUnit[] = [];
  let current: { name: string; lines: string[] } | null = null;
  let seenHeading = false;
  const flush = () => {
    if (!current) return;
    units.push({
      name: current.name,
      names: namesOfHeading(current.name),
      text: current.lines.join('\n'),
    });
    current = null;
  };
  for (const line of lines) {
    const h = headingAt(line);
    if (h && h.lv <= level) {
      seenHeading = true;
      if (h.lv === level) {
        // 同级标题：结束上一单元，开启新单元
        flush();
        current = { name: h.title, lines: [line] };
      } else {
        // 更高级标题：结束当前单元，本身不归入任何单元
        flush();
      }
    } else if (current) {
      current.lines.push(line);
    } else if (!seenHeading) {
      preambleLines.push(line);
    }
    // 第一个标题之后、未落入任何单元的行直接丢弃（节标题与首条之间的空行等）
  }
  flush();
  return { preamble: preambleLines.join('\n'), units };
}

/**
 * 在单元列表里按名取回一个单元。
 * 比对时统一括号形状并去掉空白，所以“筑基丹”、“升仙丸”、“筑基丹（升仙丸）”都能命中同一条。
 * 找不到返回 undefined。
 */
export function findUnit(units: SplitUnit[], name: string): SplitUnit | undefined {
  const want = normalizeName(name);
  if (!want) return undefined;
  for (const u of units) {
    for (const n of u.names) {
      if (normalizeName(n) === want) return u;
    }
  }
  return undefined;
}

/**
 * 一步到位：在文本里按名取回一个单元的全文。
 * levels 按顺序试，如 [3, 4] 表示先按 ### 节找，再按 #### 条找。
 * 找不到返回 undefined，由调用方决定回退。
 */
export function lookupUnit(text: string, name: string, levels: number[]): string | undefined {
  for (const level of levels) {
    const doc = splitByHeading(text, level);
    const hit = findUnit(doc.units, name);
    if (hit) return hit.text;
  }
  return undefined;
}

/** 列出某一级标题下的全部单元名（按原文顺序）。 */
export function listUnitNames(text: string, level: number): string[] {
  return splitByHeading(text, level).units.map((u) => u.name);
}

export interface BrowseResult {
  /** 浏览层级：categories=分类列表，entries=某节下的条目名列表，content=一条/一节全文，not-found=哪个都没找到 */
  kind: 'categories' | 'entries' | 'content' | 'not-found';
  /** categories：前言（第一个标题之前的说明，可能为空）；content：该条/该节全文 */
  text?: string;
  /** categories/entries：该层的名列表（按原文顺序） */
  names?: string[];
  /** entries：命中的节名（原样，如“二、灵根”） */
  sectionName?: string;
}

/**
 * 分层浏览：对“节里套条”的两层文档，按名逐层取回。
 * 不填参数 → 分类列表（节名）；
 * 填 category=类名 → 该类下的词条名列表（该类无条时直接给整节全文）；
 * 填 term=词条名 → 该条全文（term 优先于 category）；
 * 哪个都找不到 → not-found，由调用方决定回退。
 * sectionLevel 是节的标题级（如 3），unitLevel 是条的标题级（如 4）。
 */
export function browseUnits(
  text: string,
  opts: { category?: string; term?: string },
  sectionLevel: number,
  unitLevel: number,
): BrowseResult {
  const sections = splitByHeading(text, sectionLevel);
  const term = (opts.term ?? '').trim();
  const category = (opts.category ?? '').trim();
  // term 优先：点名取一条
  if (term) {
    const units = splitByHeading(text, unitLevel);
    const hit = findUnit(units.units, term);
    if (hit) return { kind: 'content', text: hit.text };
    return { kind: 'not-found' };
  }
  // category：点进一类，看该类下的词条名（无条时直接给整节全文）
  if (category) {
    const sectionHit = findUnit(sections.units, category);
    if (!sectionHit) return { kind: 'not-found' };
    const entries = splitByHeading(sectionHit.text, unitLevel).units;
    if (entries.length > 0) {
      return { kind: 'entries', sectionName: sectionHit.name, names: entries.map((u) => u.name) };
    }
    return { kind: 'content', text: sectionHit.text };
  }
  // 都不填：分类列表
  return { kind: 'categories', text: sections.preamble, names: sections.units.map((u) => u.name) };
}
