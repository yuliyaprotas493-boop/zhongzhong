// 表单块收集：渲染层把作答写进 block.payload，这里统一换算成发送文本（对齐 v59 _collect）
import type { GameBlock } from '../types';

type FormBlock = Extract<GameBlock, { type: 'form' }>;

export function collectForm(b: GameBlock, selection?: string): string | null {
  if (b.type !== 'form') return null;
  const p = b.payload || {};
  const title = b.title || '';
  switch (b.kind) {
    case 'mchoice': {
      const picked: string[] = p.picked || [];
      return picked.length ? `【多选】${title}：${picked.join('、')}` : null;
    }
    case 'schoice': {
      const picked = selection ?? p.picked;
      return picked ? `【单选】${title}：${picked}` : null;
    }
    case 'dropdown': {
      const picked = selection ?? p.val;
      return picked ? `【下拉】${title}：${picked}` : null;
    }
    case 'inputline': {
      const v = (p.val || '').trim();
      return v ? `【输入】${title}：${v}` : null;
    }
    case 'sliderpick':
      return `【滑块】${title}：${p.val}`;
    case 'inventory': {
      const it = p.picked;
      return it ? `【背包】${title ? title + '：' : ''}${it.name} ×${it.qty}` : null;
    }
    case 'staged': {
      const steps = p.steps || [];
      const answers: (string | null)[] = p.answers || [];
      if (answers.some(a => !a)) return null;
      const parts = steps.map((st: { q: string }, i: number) => `${st.q}→${answers[i]}`);
      return `【抉择】${title}：${parts.join('；')}`;
    }
    default:
      return null;
  }
}

// 创角定案时字段名对齐（v1.3.26）：模型偶尔另起字段名（“先天命赋”“年龄起点”），
// 先精确匹配题材创角字段，精确不上时只接受唯一子序列关系（字段名各字按顺序都在标题里，
// 如“先天命赋”含“天”“赋”→“天赋”；一个标题含两个字段名时不猜）。
const isSubsequence = (needle: string, hay: string) => {
  let i = 0;
  for (const ch of hay) { if (ch === needle[i]) i++; if (i === needle.length) return true; }
  return false;
};
export function matchCreationField(title: string, fields: readonly string[]): string | null {
  if (fields.includes(title)) return title;
  const cands = fields.filter(f => isSubsequence(f, title));
  return cands.length === 1 ? cands[0] : null;
}

export function markFormDone(b: GameBlock) {
  if (b.type === 'form' || b.type === 'choices' || b.type === 'proposal') (b as { done?: boolean }).done = true;
}
