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
  '首行用 @形(英文名) 选择一个 GenUI 容器，下一行才是所需内容。按构图和交互选，勿随机。circle 月轮、中心特写或循环；triangle 三方牵制；semicircle 刻度、地平线；fan 分岔；diamond 单个信物；hexagon 多个关联线索；bubble 对白；wide 横景；portrait 立像；square 方构图；capsule 朗读。图片和短片仅主体居中且边缘可裁时用异形，否则用 auto。线索图只用异形，三角限三项，菱形最多四项。'
