import {ref,watch} from 'vue'
export const readingSize = ref(16);
export const readingLeading = ref(18);
try {
  const [size, leading] = JSON.parse(localStorage.getItem('wanshi.reading.simple') || '[]');
  if (Number.isInteger(size) && size >= 14 && size <= 24) readingSize.value = size;
  if (Number.isInteger(leading) && leading >= 14 && leading <= 24) readingLeading.value = leading;
} catch {}

watch([readingSize, readingLeading], ([size, leading]) => {
  const root = document.documentElement.style;
  root.setProperty('--reading-size', size + 'px');
  root.setProperty('--reading-leading', String(leading / 10));
  try { localStorage.setItem('wanshi.reading.simple', JSON.stringify([size, leading])); } catch {}
}, { immediate: true });
