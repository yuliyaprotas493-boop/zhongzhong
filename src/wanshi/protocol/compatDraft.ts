import type { GameBlock } from '../types';

export interface DraftOption { label: string; detail?: string; draft?: string }
const text = (v: unknown): string => typeof v === 'string' ? v.trim() : '';
// Display only. Do not invent an action for generic confirmation or missing values.
const generic = /^(?:确认(?:行动)?|提交|继续(?:剧情)?|确定|下一步|落笔定命|完成)[。！!？?]?$/u;
const draft = (v: string): string | undefined => v && !generic.test(v) ? v : undefined;
export function legacyDraftOptions(block: GameBlock): DraftOption[] {
  if (block.type === 'choices') return block.items.flatMap(item => {
    const label = text(item.title), detail = text(item.detail);
    return label ? [{ label, detail, draft: item.opens ? undefined : draft(label) ? [label, detail].filter(Boolean).join('：') : undefined }] : [];
  });
  if (block.type !== 'form') return [];
  const p = block.payload || {}, title = text(block.title) || text(p.title);
  if (['schoice', 'dropdown', 'mchoice'].includes(block.kind) && Array.isArray(p.options)) {
    return p.options.flatMap((value: unknown) => {
      const label = text(value); return label ? [{ label, draft: block.kind !== 'mchoice' && title ? draft(`${title}：${label}`) : undefined }] : [];
    });
  }
  if (block.kind === 'actionbtn') {
    const label = text(p.label) || title, send = text(p.send);
    return label ? [{ label, detail: send && send !== label ? send : undefined, draft: draft(send) }] : [];
  }
  if (block.kind === 'finalize') return [{ label: text(p.label) || title || '确认', detail: '旧格式确认未绑定可执行行动，请在输入栏明确填写决定。' }];
  if (block.kind === 'inputline' && text(p.ph)) return [{ label: text(p.ph) }];
  if (block.kind === 'sliderpick' && [p.min,p.max,p.step,p.val].every(Number.isFinite)) return [{ label: `范围 ${p.min}–${p.max} · 步长 ${p.step} · 默认 ${p.val}` }];
  if (block.kind === 'staged' && Array.isArray(p.steps)) return p.steps.flatMap((s: any) => text(s?.q) ? [{ label: text(s.q), detail: Array.isArray(s.opts) ? s.opts.map(text).filter(Boolean).join(' / ') : undefined }] : []);
  return [];
}

// A recovered draft has no grant, receipt or submission. Only the ordinary
// player composer may send it. Never enable this for legacy archives or stops.
export function canOfferCompatibilityDraft(input: { active: boolean; protocol?: number; silent?: boolean; planning?: boolean; meta?: boolean; blocked?: boolean; done?: boolean }): boolean {
  return input.active && input.protocol === 2 && !input.silent && !input.planning && !input.meta && !input.blocked && !input.done;
}
