// Swatch / Inspect 共用的表面纹理单源（2026-12-15 纹理接通）。
// 此前两处各抄一份 TEXTURES 表且渲染写死 undefined，注册表供给的
// texture 枚举是死供给：模型写了、校验过了、画面一点不变。
// plain 是显式无纹理（可覆盖上层 texture），未知值一律无纹理不猜。
export const SURFACE_TEXTURE_NAMES = ['plain', 'linen', 'wood', 'crackle', 'weave'] as const;
export type SurfaceTextureName = typeof SURFACE_TEXTURE_NAMES[number];

const CSS_TEXTURES: Readonly<Partial<Record<SurfaceTextureName, string>>> = {
  linen: 'repeating-linear-gradient(0deg, rgba(0,0,0,.08) 0 1px, transparent 1px 4px), repeating-linear-gradient(90deg, rgba(255,255,255,.10) 0 1px, transparent 1px 4px)',
  wood: 'repeating-linear-gradient(93deg, rgba(0,0,0,.14) 0 2px, transparent 2px 9px)',
  crackle: 'repeating-linear-gradient(37deg, rgba(0,0,0,.16) 0 1px, transparent 1px 11px), repeating-linear-gradient(121deg, rgba(0,0,0,.12) 0 1px, transparent 1px 13px)',
  weave: 'repeating-linear-gradient(45deg, rgba(0,0,0,.10) 0 3px, transparent 3px 6px), repeating-linear-gradient(-45deg, rgba(255,255,255,.10) 0 3px, transparent 3px 6px)',
};

/** 归一纹理名：只认注册表枚举，写偏返回 undefined（不渲染、不冒充）。 */
export function surfaceTextureName(value: unknown): SurfaceTextureName | undefined {
  return typeof value === 'string' && (SURFACE_TEXTURE_NAMES as readonly string[]).includes(value)
    ? value as SurfaceTextureName
    : undefined;
}

/** CSS 背景纹理（Swatch 色片用）；plain/未知返回 undefined。 */
export function surfaceTextureCss(value: unknown): string | undefined {
  const name = surfaceTextureName(value);
  return name ? CSS_TEXTURES[name] : undefined;
}
