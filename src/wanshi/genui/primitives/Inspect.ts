import { layoutRootAttributes } from '../art-policy/compositionLayout';
import { defineComponent, h, ref } from 'vue';
import { parseInspectViews, renderInspect } from './inspectMedia';
import './primitives.css';

// e-inspect：多视图切换（正背面/纹样/底料）与放大/全貌都是纯本地观察状态，
// 不产生模型调用、不改世界状态、不提交意图。
export default defineComponent({
  name: 'GenuiInspect',
  inheritAttrs: false,
  props: {
    label: { type: String, required: true },
    note: { type: String, required: false, default: undefined },
    detail: { type: String, required: false, default: undefined },
    color: { type: String, required: false, default: undefined },
    texture: { type: String, required: false, default: undefined },
    shape: { type: String, required: false, default: undefined },
    regions: { type: Array, required: false, default: undefined },
    views: { type: Array, required: false, default: undefined },
  },
  setup(p, context) {
    const attrs = context?.attrs ?? {};
    const zoom = ref(false);
    const active = ref(0);
    return () => {
      const views = parseInspectViews(p as Record<string, any>);
      const selected = Math.min(views.length - 1, Math.max(0, active.value));
      return h('div', { ...layoutRootAttributes(attrs), class: 'g-inspect-wrap' }, [
        renderInspect(p as Record<string, any>, { zoom: zoom.value, view: selected }),
        views.length > 1
          ? h('div', { class: 'g-inspect-views', role: 'group', 'aria-label': '视图' },
              views.map((v, i) => h('button', {
                type: 'button', class: 'g-inspect-viewbtn', 'aria-pressed': selected === i,
                onClick: () => { if (selected !== i) { active.value = i; zoom.value = false; } },
              }, v.label)))
          : null,
        h('button', {
          type: 'button', class: 'g-inspect-zoom', 'aria-pressed': zoom.value,
          onClick: () => { zoom.value = !zoom.value; },
        }, zoom.value ? '全貌' : '放大'),
      ]);
    };
  },
});
