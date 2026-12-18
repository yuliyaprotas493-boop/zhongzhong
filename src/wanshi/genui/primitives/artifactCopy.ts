import { defineComponent, h, ref, type PropType } from 'vue';

const scope = '[data-artifact-document]';
const rendered = (el: HTMLElement) => el.getClientRects().length > 0 &&
  !el.closest('[hidden], [inert], [aria-hidden="true"]') && getComputedStyle(el).visibility === 'visible';
const line = (text: string) => text.replace(/[\t\r\n]+/g, ' ').trim();

function tableCopy(el: HTMLElement): string {
  const table = el instanceof HTMLTableElement ? el : el.querySelector('table');
  if (!table || !rendered(table)) return '';
  const rows = Array.from(table.rows).filter(row => rendered(row) && !row.querySelector('.g-data-extra'));
  const lines = rows.map(row => Array.from(row.cells, cell => {
    const collapsed = cell.querySelector<HTMLElement>('.g-cell-key:not([open]) > summary');
    const expanded = cell.querySelector<HTMLElement>('.g-cell-key[open] > span');
    return line(collapsed?.dataset.preview ?? expanded?.innerText ?? cell.innerText);
  }).join('\t'));
  const caption = el.querySelector<HTMLElement>('.g-data-head > strong');
  if (caption && rendered(caption)) lines.unshift(caption.innerText.trim());
  return lines.join('\n');
}

/** Copy public registered render cells, not attributes, authored JSON, local
 * controls, tool/source annotations, or a neighbouring document. */
export function artifactText(container: HTMLElement): string {
  const title = container.querySelector<HTMLElement>(':scope > .g-artifact-head > .g-artifact-title');
  if (!title || !rendered(title)) return '';
  const blocks: string[] = [];
  for (const part of container.querySelectorAll<HTMLElement>('[data-artifact-part]')) {
    if (part.closest(scope) !== container || !rendered(part)) continue;
    const text = part.dataset.artifactPart === 'table' ? tableCopy(part)
      : part.dataset.artifactPart === 'quote' ? part.querySelector('p')?.innerText ?? ''
      : part.innerText;
    if (text.trim()) blocks.push(part.dataset.artifactPart === 'table' ? text : text.trim());
  }
  return blocks.length ? [title.innerText.trim(), ...blocks].join('\n\n') : '';
}

function fallbackCopy(text: string, trigger: HTMLButtonElement): boolean {
  // For downloaded single-page HTML or browsers without Clipboard API. Keep
  // focus and the previous selection; never disturb the story's scroll.
  const doc = trigger.ownerDocument;
  const selected = doc.getSelection();
  const ranges = selected ? Array.from({ length: selected.rangeCount }, (_, i) => selected.getRangeAt(i).cloneRange()) : [];
  const box = doc.createElement('textarea');
  box.value = text; box.readOnly = true;
  box.style.cssText = 'position:fixed;inset:0 auto auto 0;opacity:0;pointer-events:none;font-size:16px';
  doc.body.append(box);
  try { box.select(); return doc.execCommand('copy'); }
  catch { return false; }
  finally {
    box.remove();
    if (doc.contains(trigger)) trigger.focus({ preventScroll: true });
    if (selected) { selected.removeAllRanges(); for (const range of ranges) selected.addRange(range); }
  }
}

export const ArtifactCopyButton = defineComponent({
  name: 'GenuiArtifactCopy',
  props: { title: { type: String, required: true }, draftGrant:{type:Function as PropType<()=>boolean>} },
  setup(props) {
    const result = ref('');
    let attempt = 0;
    return () => h('span', { class: 'g-artifact-copy' }, [
      h('button', {
        type: 'button', 'aria-label': (props.draftGrant?'复制试稿：':'复制作品：') + props.title,
        onClick: async (event: MouseEvent) => {
          event.stopPropagation();
          const trigger = event.currentTarget as HTMLButtonElement;
          const container = trigger.closest<HTMLElement>(scope);
          if (!container) return;
          const permitted=()=>!props.draftGrant||(event.isTrusted&&trigger.isConnected&&
            !trigger.closest('[inert],[hidden]')&&props.draftGrant());
          if(!permitted())return;
          const shown = artifactText(container);
          if (!shown) { result.value = '暂无可复制的正文'; return; }
          const id = ++attempt;
          let copied = false;
          try {
            if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(shown); copied = true; }
          } catch { /* Browser rejected modern clipboard; try legacy in place. */ }
          if (id !== attempt || !trigger.isConnected || !permitted()) return;
          if (!copied && !trigger.closest('[inert], [hidden]')) copied = fallbackCopy(shown, trigger);
          result.value = copied ? '已复制' : '复制失败，可选择正文后复制';
        },
      }, result.value === '已复制' ? '已复制' : props.draftGrant?'复制试稿':'复制作品'),
      h('span', { class: 'g-artifact-copy-status', role: 'status', 'data-brief': result.value === '已复制' ? '' : undefined }, result.value),
    ]);
  },
});
