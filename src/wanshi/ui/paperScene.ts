import { KEY } from '../text/storageKeys';

type Stop = readonly [number, string];

const washes = {
  home: [[0, 'rgba(244, 241, 233, .74)'], [.52, 'rgba(244, 241, 233, .35)'], [1, 'rgba(244, 241, 233, .06)']],
  game: [[0, 'rgba(255, 255, 255, .68)'], [.56, 'rgba(244, 241, 233, .42)'], [1, 'rgba(244, 241, 233, .42)']],
} as const;
const gameBlur = 4;
export const maxBackgroundBlur = 100;
export const maxBackgroundImageBytes = 2 * 1024 * 1024;
export type Background = { blur: number } & (
  { mode: 'plain' } | { mode: 'image'; image: string; assetId?: string }
);
export const defaultBackground: Background = { mode: 'plain', blur: gameBlur };
export const backgroundImageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/bmp'];
const imageDataUrl = /^data:image\/(?:jpeg|png|webp|avif|gif|bmp);base64,[A-Za-z0-9+/]+=*$/i;

export function readBackground(): Background {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY.background) ?? 'null');
    if (!saved || !Number.isInteger(saved.blur) || saved.blur < 0 || saved.blur > maxBackgroundBlur) return defaultBackground;
    // 自定义背景存 IndexedDB（v1.3.37）：localStorage 只存引用 {mode:'image', assetId, blur}，图在数据库里。
    if (saved.mode === 'image' && typeof saved.assetId === 'string' && saved.assetId) {
      return { mode: 'image', image: '', assetId: saved.assetId, blur: saved.blur };
    }
    if (saved.mode === 'image' && typeof saved.image === 'string' && imageDataUrl.test(saved.image)) {
      return { mode: 'image', image: saved.image, blur: saved.blur };
    }
    // 山门图已删（v1.3.36）：旧存的 gate 一律按纯色默认处理，模糊值留着给以后换图用。
    if (saved.mode === 'gate' || saved.mode === 'plain') return { mode: 'plain', blur: saved.blur };
  } catch { return defaultBackground; }
  return defaultBackground;
}

const cssStops = (stops: readonly Stop[]) => stops.map(([offset, color]) => `${color} ${offset * 100}%`).join(', ');

export function paperScene(home: boolean, background: Background, blur: number) {
  const mode = home ? 'home' : 'game';
  const wash = `linear-gradient(${home ? '90deg' : '180deg'}, ${cssStops(washes[mode])})`;
  const blurFilter = blur ? `blur(${blur}px)` : 'none';
  const bleed = `${Math.max(0, blur * 3)}px`;
  if (background.mode === 'image') {
    return {
      // 图没给 data URL 时走 --zz-user-bg：IndexedDB 里的自定义背景由 zzExt.ts 挂成对象 URL。
      '--scene-image': background.image ? `url("${background.image}")` : 'var(--zz-user-bg, none)',
      '--scene-opacity': 1,
      '--scene-filter': blurFilter,
      '--scene-bleed': bleed,
      '--scene-wash': home ? wash : 'none',
    };
  }
  return {
    '--scene-image': 'none',
    '--scene-opacity': 1,
    '--scene-filter': 'none',
    '--scene-bleed': '0px',
    '--scene-wash': 'none',
  };
}
