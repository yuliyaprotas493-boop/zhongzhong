// 一个输入面，普通草稿和选项的授权永远分开。只在用户明确进入补充模式后切换。
// 草稿仅恢复同槽同轮同序号、题目未改的输入，不能把上一轮草稿当作本轮决定。
import { shallowRef, watch } from 'vue';
import type { ChoiceListBlock } from '../types';
import { clearDraft, readDraft } from '../core/composerDraft';

type Target = {
  block: ChoiceListBlock; index: number; ordinal: number; editing: boolean;
  submit: () => void; cancel: () => void; trigger: HTMLButtonElement | null;
};
export function createChoiceWriter(slot: () => string, persist: (key:string, raw:string) => void, focus: () => void) {
  const active = shallowRef<(Target & { key: string; source:string })>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const keyFor = (t:Target) => slot() + ':choice:' + (t.editing ? 'revision:' : '') + t.ordinal;
  function flush(open = true) {
    clearTimeout(timer);
    const t = active.value;
    if (!t) return;
    const { picked, freeText } = t.block;
    persist(t.key, freeText || picked.length ? JSON.stringify({source:t.source, picked, freeText, open}) : '');
  }
  watch(() => active.value && [active.value.block.freeText, ...active.value.block.picked], () => {
    clearTimeout(timer);
    if (active.value) timer = setTimeout(flush, 400);
  }, {flush:'sync'});
  function close(mode:'park'|'detach'|'discard'='park') {
    const t = active.value;
    if (!t) return;
    clearTimeout(timer);
    if (mode === 'discard' || (mode === 'park' && t.editing)) clearDraft(t.key);
    else flush(mode === 'detach');
    active.value = undefined;
    if (mode === 'park') {
      t.block.freeText = '';
      t.cancel();
      t.trigger?.focus({preventScroll:true});
    }
  }
  function open(t:Target, restore = false) {
    if (!slot() || t.index < 0 || t.ordinal < 0) return;
    if (active.value?.block === t.block) { if (!restore) focus(); return true; }
    const key = keyFor(t);
    const source = JSON.stringify([t.index, t.block.items, t.editing && t.block.sent]);
    let saved;
    try { saved = JSON.parse(readDraft(key) || 'null'); } catch { /* 旧草稿损坏不阻塞输入 */ }
    const match = saved?.source === source && typeof saved.freeText === 'string' && Array.isArray(saved.picked);
    if (restore && (!match || !saved.open || active.value)) return;
    if (active.value) close();
    if (match) {
      t.block.freeText = saved.freeText;
      if (restore) t.block.picked = [...new Set<number>(saved.picked.filter((i:number) =>
        Number.isInteger(i) && t.block.items[i] && !t.block.items[i]!.opens))];
    }
    active.value = { ...t, source, key };
    if (!restore) focus();
    return true;
  }
  return { active, open, flush, close };
}
export type ChoiceWriter = ReturnType<typeof createChoiceWriter>;

// 方向卡和同一操作的底部发送按钮使用相同的移动、长按和系统取消判定。
export function createChoiceGuard() {
  let press: { id: number; x: number; y: number; at: number; button: Element; released: boolean } | undefined;
  function beginChoice(e: PointerEvent) {
    const button = (e.target as Element).closest('button');
    press = button && e.isPrimary && e.button === 0
      ? { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp, button, released: false } : undefined;
  }
  function trackChoice(e: PointerEvent) {
    if (!press || e.pointerId !== press.id) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8 || e.timeStamp - press.at > 550) press = undefined;
    else if (e.type === 'pointerup') press.released = press.button.contains(document.elementFromPoint(e.clientX, e.clientY));
  }
  function guardChoice(e: MouseEvent) {
    const button = (e.target as Element).closest('button');
    const tap = press;
    press = undefined;
    // 键盘、辅助技术的原生激活不产生指针序列。
    if (!button || !e.detail || !window.PointerEvent || (tap?.released && tap.button === button)) return;
    e.stopPropagation();
    e.preventDefault();
  }
  return {
    onPointerdownCapture: beginChoice, onPointermoveCapture: trackChoice, onPointerupCapture: trackChoice,
    onPointercancelCapture: () => { press = undefined; },
    onPointerleave: () => { if (!press?.released) press = undefined; },
    onClickCapture: guardChoice,
  };
}

