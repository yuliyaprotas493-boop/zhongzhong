import {ref,watch} from 'vue'

export type ReadingFontId = 'sys-serif' | 'sys-sans' | 'noto-serif' | 'wenkai' | 'zhuque' | 'hwmct' | 'jhlst' | 'dyh'

export const READING_FONTS: readonly { id: ReadingFontId; label: string; stack: string; src?: string }[] = [
  { id: 'sys-serif', label: '宋体', stack: 'var(--serif)' },
  { id: 'sys-sans', label: '黑体', stack: '-apple-system,BlinkMacSystemFont,"PingFang SC","HarmonyOS Sans SC","MiSans","Hiragino Sans GB","Noto Sans CJK SC","Source Han Sans SC","Microsoft YaHei",sans-serif' },
  { id: 'noto-serif', label: '思源宋体', stack: '"Source Han Serif CN VF","Source Han Serif SC","Noto Serif CJK SC",var(--serif)', src: 'https://cdn.jsdelivr.net/npm/@chinese-fonts/syst@3.0.0/dist/SourceHanSerifCN/result.css' },
  { id: 'wenkai', label: '霞鹜文楷', stack: '"LXGW WenKai Screen","LXGW WenKai","Kaiti SC",STKaiti,KaiTi,var(--serif)', src: 'https://cdn.jsdelivr.net/npm/@chinese-fonts/lywkpmydb@2.0.0/dist/LXGWWenKaiScreen/result.css' },
  { id: 'zhuque', label: '朱雀仿宋', stack: '"Zhuque Fangsong (technical preview)",STFangsong,FangSong,"FangSong_GB2312",var(--serif)', src: 'https://cdn.jsdelivr.net/npm/@chinese-fonts/zqfs@3.0.0/dist/ZhuqueFangsong-Regular/result.css' },
  { id: 'hwmct', label: '汇文明朝', stack: '"Huiwen-mincho",var(--serif)', src: 'https://cdn.jsdelivr.net/npm/@chinese-fonts/hwmct@3.0.0/dist/%E6%B1%87%E6%96%87%E6%98%8E%E6%9C%9D%E4%BD%93/result.css' },
  { id: 'jhlst', label: '京华老宋', stack: '"KingHwa_OldSong",var(--serif)', src: 'https://cdn.jsdelivr.net/npm/@chinese-fonts/jhlst@3.0.0/dist/%E4%BA%AC%E8%8F%AF%E8%80%81%E5%AE%8B%E4%BD%93v2_002/result.css' },
  { id: 'dyh', label: '得意黑', stack: '"Smiley Sans Oblique",var(--sans)', src: 'https://cdn.jsdelivr.net/npm/@chinese-fonts/dyh@3.0.0/dist/SmileySans-Oblique/result.css' },
]

const loadedFonts = new Set<string>()
function ensureFontLoaded(id: ReadingFontId) {
  const font = READING_FONTS.find(f => f.id === id)
  if (!font?.src || loadedFonts.has(id) || typeof document === 'undefined') return
  loadedFonts.add(id)
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = font.src
  link.dataset.readingFont = id
  document.head.appendChild(link)
}

export const readingSize = ref(16);
export const readingLeading = ref(18);
/** 首行缩进（字数）：默认 2 字（空两格） */
export const readingIndent = ref<0 | 1 | 2>(2);
/** 两端对齐：默认关闭 */
export const readingJustify = ref(false);
/** 正文字体：默认系统宋体（按需懒加载思源宋体/霞鹜文楷/朱雀仿宋） */
export const readingFont = ref<ReadingFontId>('sys-serif');

try {
  const [size, leading] = JSON.parse(localStorage.getItem('wanshi.reading.simple') || '[]');
  if (Number.isInteger(size) && size >= 14 && size <= 24) readingSize.value = size;
  if (Number.isInteger(leading) && leading >= 14 && leading <= 24) readingLeading.value = leading;
  const layout = JSON.parse(localStorage.getItem('wanshi.reading.layout') || '{}');
  if (layout && (layout.indent === 0 || layout.indent === 1 || layout.indent === 2)) readingIndent.value = layout.indent;
  if (layout && typeof layout.justify === 'boolean') readingJustify.value = layout.justify;
  if (layout && READING_FONTS.some(f => f.id === layout.font)) readingFont.value = layout.font;
} catch {}

watch([readingSize, readingLeading, readingIndent, readingJustify, readingFont], ([size, leading, indent, justify, fontId]) => {
  const root = document.documentElement.style;
  const font = READING_FONTS.find(f => f.id === fontId) ?? READING_FONTS[0];
  ensureFontLoaded(font.id);
  root.setProperty('--reading-size', size + 'px');
  root.setProperty('--reading-leading', String(leading / 10));
  root.setProperty('--reading-indent', indent + 'em');
  root.setProperty('--reading-align', justify ? 'justify' : 'start');
  root.setProperty('--reading-font', font.stack);
  try {
    localStorage.setItem('wanshi.reading.simple', JSON.stringify([size, leading]));
    localStorage.setItem('wanshi.reading.layout', JSON.stringify({ indent, justify, font: fontId }));
  } catch {}
}, { immediate: true });
