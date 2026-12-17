// J spectra token 挂载（U05-FAST 组件军团）：可信设计令牌，非模型供给。
// 只写宿主明确给出的容器上的 --j-* 变量与 data-j-active；dispose 完整还原。
// 色谱是类别/数据图形候选色，不是世界色值，也不是正文文字色。

export const SPECTRA_DEFINITION = {
  version: 1,
  id: 'spectra',
  light: {
    paper: '#FAFAF8', surface: '#ECEEEB', shell: '#FFFFFF', ink: '#272A30',
    muted: '#62666E', line: '#D3D6D2', accent: '#3C5FC8', focus: '#3C5FC8',
    positive: '#166D54', negative: '#A82F48', warning: '#805410',
    palette: ['#4878DC', '#16A48D', '#E1A32D', '#DE6389', '#8862CF', '#209DC0', '#E47A50', '#84AB47'],
  },
  dark: {
    paper: '#17191E', surface: '#242830', shell: '#22262E', ink: '#E7E9ED',
    muted: '#A0A6B2', line: '#3B414B', accent: '#9BB4FF', focus: '#9BB4FF',
    positive: '#69D5AC', negative: '#FF9BB2', warning: '#F4C675',
    palette: ['#85A8FF', '#50D3B5', '#F6BF53', '#F18FAE', '#BAA4F7', '#65CDE9', '#FFA184', '#B6D77C'],
  },
  geometry: { corner: 2, cut: 4, stroke: 1.4, micro: 24, compact: 40 },
  motion: { duration: 180, easing: 'cubic-bezier(.2,.75,.25,1)' },
} as const;

export type SpectraMode = 'light' | 'dark';
export interface SpectraTokens {
  mode: SpectraMode;
  paper: string; surface: string; shell: string; ink: string; muted: string;
  line: string; accent: string; focus: string;
  positive: string; negative: string; warning: string;
  palette: readonly string[];
}

/* J vivid 0..100：只缩放类别色谱饱和度（PROTOCOL_J），语义色与世界色不动。
   vivid=100 原值直出；0 为同明度灰阶。 */
export function vividColor(hex: string, vivid: number): string {
  const v = Math.min(100, Math.max(0, vivid));
  if (v === 100 || !/^#[0-9a-fA-F]{6}$/.test(hex)) return hex;
  const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return hex;
  const d = max - min;
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  const s = (d / (1 - Math.abs(2 * l - 1))) * (v / 100);
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const rgb = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return '#' + rgb.map(n => Math.round((n + m) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function resolveSpectra(mode?: SpectraMode, vivid = 100): SpectraTokens {
  const m: SpectraMode = mode === 'dark' ? 'dark' : 'light';
  const base = SPECTRA_DEFINITION[m];
  return { mode: m, ...base, palette: base.palette.map(c => vividColor(c, vivid)) };
}

export function cssTokens(mode?: SpectraMode, vivid = 100): Record<string, string> {
  const t = resolveSpectra(mode, vivid);
  const out: Record<string, string> = {
    '--j-paper': t.paper, '--j-surface': t.surface, '--j-shell': t.shell,
    '--j-ink': t.ink, '--j-muted': t.muted, '--j-line': t.line,
    '--j-accent': t.accent, '--j-focus': t.focus,
    '--j-positive': t.positive, '--j-negative': t.negative, '--j-warning': t.warning,
    '--j-corner': `${SPECTRA_DEFINITION.geometry.corner}px`,
    '--j-cut': `${SPECTRA_DEFINITION.geometry.cut}px`,
    '--j-stroke': `${SPECTRA_DEFINITION.geometry.stroke}px`,
    '--j-duration': `${SPECTRA_DEFINITION.motion.duration}ms`,
    '--j-easing': SPECTRA_DEFINITION.motion.easing,
  };
  t.palette.forEach((c, i) => { out[`--j-palette-${i}`] = c; });
  return out;
}

export interface SpectraMountTarget {
  style: {
    setProperty(k: string, v: string): void;
    removeProperty(k: string): void;
    getPropertyValue(k: string): string;
  };
  setAttribute(k: string, v: string): void;
  removeAttribute(k: string): void;
  getAttribute(k: string): string | null;
}

export interface SpectraMount {
  readonly tokens: SpectraTokens;
  update(opts: { mode?: SpectraMode; enabled?: boolean; vivid?: number }): void;
  dispose(): void;
}

export function mountSpectra(
  el: SpectraMountTarget,
  opts: { mode?: SpectraMode; enabled?: boolean; vivid?: number } = {},
): SpectraMount {
  let mode: SpectraMode = opts.mode === 'dark' ? 'dark' : 'light';
  let enabled = opts.enabled !== false;
  let vivid = typeof opts.vivid === 'number' && Number.isFinite(opts.vivid) ? Math.min(100, Math.max(0, opts.vivid)) : 100;
  let disposed = false;
  const keys = Object.keys(cssTokens(mode));
  const priorVars = new Map(keys.map(k => [k, el.style.getPropertyValue(k)]));
  const priorActive = el.getAttribute('data-j-active');

  const restore = () => {
    for (const [k, v] of priorVars) {
      if (v) el.style.setProperty(k, v); else el.style.removeProperty(k);
    }
    if (priorActive === null) el.removeAttribute('data-j-active');
    else el.setAttribute('data-j-active', priorActive);
  };
  const apply = () => {
    if (!enabled) { restore(); return; }
    for (const [k, v] of Object.entries(cssTokens(mode, vivid))) el.style.setProperty(k, v);
    el.setAttribute('data-j-active', 'true');
  };
  apply();

  return {
    get tokens() { return resolveSpectra(mode, vivid); },
    update(next) {
      if (disposed) return;
      if (next.mode !== undefined) mode = next.mode === 'dark' ? 'dark' : 'light';
      if (next.enabled !== undefined) enabled = next.enabled;
      if (next.vivid !== undefined && Number.isFinite(next.vivid)) vivid = Math.min(100, Math.max(0, next.vivid));
      apply();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      restore();
    },
  };
}
