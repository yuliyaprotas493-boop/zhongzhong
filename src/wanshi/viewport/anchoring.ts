/**
 * A bookmark has two representations: a live glyph for layout changes and
 * a small numeric address for reload. Neither can mutate the scrollport.
 * Old saves that only contain a group and a pixel offset still open.
 */
const linePin = Symbol('reading-line');

// A single text node and offset for a live reflow only. Never copy the
// chapter to find a word or hold a live Range open between frames.
interface GlyphPin { text: Text; offset: number; y: number }
function glyphTop(pin: GlyphPin, para: HTMLElement) {
  const { text, offset } = pin;
  if (!text.isConnected || !para.contains(text) || offset < 0 || offset >= text.length) return;
  const r = text.ownerDocument.createRange();
  r.setStart(text, offset);
  const units = (text.data.codePointAt(offset) ?? 0) > 0xffff ? 2 : 1;
  r.setEnd(text, Math.min(text.length, offset + units));
  const rect = r.getBoundingClientRect();
  if (rect.height > 0 && rect.width > 0) return rect.top;
}
function pinGlyph(para: HTMLElement, view: DOMRect, group: HTMLElement) {
  if (!para.matches('.prose-para')) return;
  const box = para.getBoundingClientRect();
  const doc = para.ownerDocument;
  const x=Math.min(box.right-2,Math.max(view.left, box.left)+20);
  // Bias toward the first word free of the page edge, not a fixed scroll ratio.
  // A long passage is split into neighbouring DOM paragraphs. Its clipped
  // tail above the first visible word need not be the owner of that word.
  for (const y of [24, 36, 48, 68, 88]) {
    if (view.top+y>=view.bottom) break;
    const p = doc.caretPositionFromPoint?.(x,view.top+y);
    const alt = p ? null : doc.caretRangeFromPoint?.(x,view.top+y);
    const n = p?.offsetNode ?? alt?.startContainer;
    if (!n || n.nodeType!==3) continue;
    const owner=n.parentElement?.closest<HTMLElement>('.prose-para');
    if (!owner || !group.contains(owner)) continue;
    const pin = { text:n as Text, offset:p?.offset ?? alt!.startOffset, y:0 };
    const top = glyphTop(pin,owner);
    if (top===undefined || top<view.top || top>view.top+96) continue;
    pin.y=top-view.top;
    return { node:owner, offset:owner.getBoundingClientRect().top-view.top, glyph:pin };
  }
}

interface LineAddress {
  paragraph: number;
  length: number;
  offset: number;
  character?: number;
  y?: number;
}

export interface ScrollAnchor {
  line?: LineAddress;
  [linePin]?: { node: HTMLElement; offset: number; glyph?: GlyphPin };
  /** 组 id（新格式）或消息序号（旧格式）。 */
  id: string;
  /** 锚点内容坐标（相对 feed 内容顶部）。 */
  absoluteTop: number;
  /** 锚点相对视口顶的偏移（通常 ≤ 0）。 */
  viewportOffset: number;
  /** 锚点在组内的偏移（相对组第一个兄弟节点）。 */
  groupOffset?: number;
  /** 组下标（稳定身份：组 id 是会话序号，刷新重建后会错位，下标不会）。 */
  groupIndex?: number;
  /** 锚点格式版本：2 = id 是组 id；缺省 = 旧格式（消息序号）。 */
  v?: number;
}

export const ANCHOR_FORMAT = 4;

/** 组都在 feed-inner 的直接子级；不可在新增每个流式片段时遍历整本书的正文后代。 */
function mountedGroups(inner: HTMLElement) {
  return Array.from(inner.children).filter((el): el is HTMLElement => el.hasAttribute('data-group-id'));
}

/** 组节点（组内第一个带 data-group-id 的兄弟节点）。 */
function groupElement(feed: HTMLElement, id: string): HTMLElement | null {
  if (!id) return null;
  const inner = feed.querySelector<HTMLElement>('.feed-inner') ?? feed;
  for (const el of inner.children) if (el.getAttribute('data-group-id') === id) return el as HTMLElement;
  return null;
}

/**
 * 找视口顶所在的组节点。
 * 只在已挂载节点里找：命中测试 + 二分定位，rect 读取是 O(log n)，不做全量逐个量。
 */
export function findAnchorElement(feed: HTMLElement): HTMLElement | null {
  const rect = feed.getBoundingClientRect();
  const x = Math.min(rect.right - 1, Math.max(rect.left + 1, rect.left + rect.width / 2));
  const y = Math.min(rect.bottom - 1, rect.top + 1);
  const hit = feed.ownerDocument.elementFromPoint(x, y)?.closest<HTMLElement>('[data-group-id]');
  if (hit && feed.contains(hit)) return hit;
  // 已挂载节点按文档序即视觉序，二分找第一个「底边越过视口顶」的节点。
  // 空回复在排版中不占位，rect.bottom 却是 0，混入二分会打破位置有序性。
  const nodes = mountedGroups(feed.querySelector<HTMLElement>('.feed-inner') ?? feed)
    .filter(node => !node.matches('.user-message + .assistant-group:empty'));
  if (!nodes.length) return null;
  let lo = 0, hi = nodes.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (nodes[mid]!.getBoundingClientRect().bottom <= rect.top) lo = mid + 1; else hi = mid; }
  return nodes[Math.min(lo, nodes.length - 1)] ?? null;
}

/** 仅在捕获时探测有限个点，避免顶部留白、遮罩和段间距。更新期直接读命中元素。 */
function readingLine(group: HTMLElement, view: DOMRect) {
  if (!group.classList.contains('assistant-group')) return;
  const x = view.left + view.width / 2;
  for (const y of [12, 44, 76, 108]) {
    const node = group.ownerDocument.elementFromPoint(x, view.top + y)?.closest<HTMLElement>('.prose-para, .report-line, .story-composition');
    if (!node || !group.contains(node)) continue;
    // 正在阅读长段时先找第一行完整字，下一整段只是找不到原字的降级。
    const word = pinGlyph(node, view, group);
    if (word) return word;
    const next = node.nextElementSibling;
    let target = node, offset = node.getBoundingClientRect().top - view.top;
    if (offset < 8 && next?.matches('.prose-para, .report-line')) {
      const top = next.getBoundingClientRect().top - view.top;
      if (top < view.height / 2) { target = next as HTMLElement; offset = top; }
    }
    return { node: target, offset };
  }
}

// Only the active paragraph is scanned, at rest, not for every frame.
// The inline markup may change between runs (e.g. new character links).
type ReadingLine = NonNullable<ScrollAnchor[typeof linePin]>;
function addressOf(group: HTMLElement, pin: ReadingLine | undefined): LineAddress | undefined {
  if (!pin?.node.matches('.prose-para')) return;
  const paragraph = Array.from(group.querySelectorAll('.prose-para')).indexOf(pin.node);
  if (paragraph < 0) return;
  const address: LineAddress = { paragraph, length: pin.node.textContent?.length ?? 0, offset: pin.offset };
  if (pin.glyph) {
    const walker = pin.node.ownerDocument.createTreeWalker(pin.node, pin.node.ownerDocument.defaultView!.NodeFilter.SHOW_TEXT);
    let start = 0;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n === pin.glyph.text) return { ...address, character:start + pin.glyph.offset, y:pin.glyph.y };
      start += (n as Text).length;
    }
  }
  return address;
}

function resolveLine(group: HTMLElement, address: LineAddress | undefined): ReadingLine | undefined {
  if (!address || !Number.isSafeInteger(address.paragraph) || address.paragraph < 0 ||
      !Number.isFinite(address.offset)) return;
  const node = group.querySelectorAll<HTMLElement>('.prose-para')[address.paragraph];
  if (!node || node.textContent?.length !== address.length) return;
  const pin: ReadingLine = { node, offset:address.offset };
  const { character, y } = address;
  if (character === undefined || y === undefined || !Number.isSafeInteger(character) ||
      character < 0 || character >= address.length || !Number.isFinite(y)) return pin;
  const walker = node.ownerDocument.createTreeWalker(node, node.ownerDocument.defaultView!.NodeFilter.SHOW_TEXT);
  let offset = character;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n as Text;
    if (offset < text.length) return { ...pin, glyph:{ text, offset, y } };
    offset -= text.length;
  }
  return pin;
}

export function captureAnchor(feed: HTMLElement): ScrollAnchor | null {
  const el = findAnchorElement(feed);
  const id = el?.dataset.groupId;
  if (!el || !id) return null;
  const feedRect = feed.getBoundingClientRect();
  const elRect = el.getBoundingClientRect();
  const groupEl = groupElement(feed, id) ?? el;
  const groupOffset = elRect.top - groupEl.getBoundingClientRect().top;
  const viewportOffset = elRect.top - feedRect.top;
  const gi = Number(el.dataset.groupIndex);
  const line = readingLine(el, feedRect);
  return {
    [linePin]: line,
    line: addressOf(el, line),
    id, absoluteTop: feed.scrollTop + viewportOffset, viewportOffset, groupOffset,
    groupIndex: Number.isInteger(gi) && gi >= 0 ? gi : undefined, v: ANCHOR_FORMAT,
  };
}

// Restoring a mark is a measurement. Only useStoryViewport may apply it.
export function measureAnchor(feed: HTMLElement, anchor: ScrollAnchor | null) {
  if (!anchor) return;
  const groupEl = groupElement(feed, anchor.id);
  if (!groupEl) return;
  const feedRect = feed.getBoundingClientRect();
  const groupOffset = anchor.groupOffset ?? 0;
  const current = groupEl.getBoundingClientRect().top - feedRect.top + groupOffset;
  const cached = anchor[linePin];
  const pin = cached && feed.contains(cached.node) &&
    cached.node.closest<HTMLElement>('[data-group-id]')?.dataset.groupId === anchor.id &&
    (!cached.glyph || cached.node.contains(cached.glyph.text))
    ? cached : resolveLine(groupEl, anchor.line);
  const glyphY = pin?.glyph ? glyphTop(pin.glyph,pin.node) : undefined;
  const delta = !pin ? current - anchor.viewportOffset :
    glyphY !== undefined && pin.glyph ? glyphY - feedRect.top - pin.glyph.y :
      pin.node.getBoundingClientRect().top - feedRect.top - pin.offset;
  return { target: feed.scrollTop + delta, live: !!pin, delta };
}
