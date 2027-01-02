// One bounded vocabulary shared by the helper, stored artifacts and the GenUI host.
export const outlines = ['circle', 'triangle', 'semicircle', 'fan', 'diamond', 'hexagon', 'bubble'] as const
export type Outline = (typeof outlines)[number]
export type SeedShape = Outline | 'square' | 'wide' | 'portrait' | 'capsule'
export function isOutline(value: unknown): value is Outline {
  return outlines.some((shape) => shape === value)
}
export function seedShape(value: unknown): SeedShape | undefined {
  if (
    isOutline(value) ||
    value === 'square' ||
    value === 'wide' ||
    value === 'portrait' ||
    value === 'capsule'
  )
    return value
}
// Narrow tips cannot accommodate six touch targets on a short phone.
export function diagramShape(requested: unknown, count: number): Outline {
  if (
    !isOutline(requested) ||
    (requested === 'triangle' && count !== 3) ||
    (requested === 'diamond' && count > 4)
  )
    return count === 3 ? 'triangle' : 'hexagon'
  return requested
}
export const shapeHint =
  '首行用 @形(英文名) 选择容器，容器即画幅与构图，选定后画面必须严格按该形状的安全区构图，绝不生硬裁切主体：semicircle 上平下弧半圆（双人对峙、天际对望，人物稳居中上区左右两侧，下部两角留云雾与留白）；circle 圆形（孤月、回眸、镜中人、宿命循环，向心居中、四周留边距）；triangle 圆角倒三角（上宽下窄：上方压境/双人/群峰，下方收敛单一焦点）；diamond 菱形（关键信物、秘器、凝眸，十字中轴居中收束）；hexagon 六边形（法阵、多重关联、均衡群像）；portrait 竖幅（单人立像、纵向山峰）；wide 横幅（山河大景、长街雨幕、横阵交锋）；square 方幅（半身像、对坐、器物静置）；capsule 仅限朗读。'
