import {ref,watch} from 'vue'
export const readingSize = ref(16);
export const readingLeading = ref(18);
/** 首行缩进（字数）：默认 2 字（空两格） */
export const readingIndent = ref<0 | 1 | 2>(2);
/** 两端对齐：默认关闭 */
export const readingJustify = ref(false);
try {
  const [size, leading] = JSON.parse(localStorage.getItem('wanshi.reading.simple') || '[]');
  if (Number.isInteger(size) && size >= 14 && size <= 24) readingSize.value = size;
  if (Number.isInteger(leading) && leading >= 14 && leading <= 24) readingLeading.value = leading;
  const layout = JSON.parse(localStorage.getItem('wanshi.reading.layout') || '{}');
  if (layout && (layout.indent === 0 || layout.indent === 1 || layout.indent === 2)) readingIndent.value = layout.indent;
  if (layout && typeof layout.justify === 'boolean') readingJustify.value = layout.justify;
} catch {}

watch([readingSize, readingLeading, readingIndent, readingJustify], ([size, leading, indent, justify]) => {
  const root = document.documentElement.style;
  root.setProperty('--reading-size', size + 'px');
  root.setProperty('--reading-leading', String(leading / 10));
  root.setProperty('--reading-indent', indent + 'em');
  root.setProperty('--reading-align', justify ? 'justify' : 'start');
  try {
    localStorage.setItem('wanshi.reading.simple', JSON.stringify([size, leading]));
    localStorage.setItem('wanshi.reading.layout', JSON.stringify({ indent, justify }));
  } catch {}
}, { immediate: true });
