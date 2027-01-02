import type { SeedShape } from '../../core/seedShape'

export interface ShapeSpec {
  id: SeedShape
  label: string
  /** Expanded bounding box in CSS px (desktop max; clamped via viewport CSS). */
  width: number
  height: number
  /** Smooth rounded SVG path in 0..1000 coordinate space for crisp borders. */
  strokePath: string
  /** Normalized 0..1 SVG path for clipPathUnits="objectBoundingBox". */
  clipPath: string
  /** Vertical padding inside the shape so content avoids tapered corners. */
  padX: number
  padY: number
  /** Slight vertical nudge for content optical center (px). */
  offsetY?: number
}

type Pt = [number, number]

/** Build a continuous quadratic-bezier rounded polygon path from vertices. */
function roundedPoly(pts: Pt[], radiusRatio: number): { stroke: string; clip: string } {
  const n = pts.length
  const segs: { p1: Pt; c: Pt; p2: Pt }[] = []

  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n]
    const curr = pts[i]
    const next = pts[(i + 1) % n]

    const v1x = prev[0] - curr[0]
    const v1y = prev[1] - curr[1]
    const len1 = Math.hypot(v1x, v1y) || 1
    const v2x = next[0] - curr[0]
    const v2y = next[1] - curr[1]
    const len2 = Math.hypot(v2x, v2y) || 1

    const d = Math.min(len1, len2) * radiusRatio
    const p1: Pt = [curr[0] + (v1x / len1) * d, curr[1] + (v1y / len1) * d]
    const p2: Pt = [curr[0] + (v2x / len2) * d, curr[1] + (v2y / len2) * d]
    segs.push({ p1, c: curr, p2 })
  }

  const fmt = (v: number) => v.toFixed(1)
  const fmtC = (v: number) => (v / 1000).toFixed(4)

  const strokeParts: string[] = []
  const clipParts: string[] = []

  for (let i = 0; i < n; i++) {
    const { p1, c, p2 } = segs[i]
    if (i === 0) {
      strokeParts.push(`M ${fmt(p1[0])} ${fmt(p1[1])}`)
      clipParts.push(`M ${fmtC(p1[0])} ${fmtC(p1[1])}`)
    } else {
      strokeParts.push(`L ${fmt(p1[0])} ${fmt(p1[1])}`)
      clipParts.push(`L ${fmtC(p1[0])} ${fmtC(p1[1])}`)
    }
    strokeParts.push(`Q ${fmt(c[0])} ${fmt(c[1])} ${fmt(p2[0])} ${fmt(p2[1])}`)
    clipParts.push(`Q ${fmtC(c[0])} ${fmtC(c[1])} ${fmtC(p2[0])} ${fmtC(p2[1])}`)
  }

  strokeParts.push('Z')
  clipParts.push('Z')
  return { stroke: strokeParts.join(' '), clip: clipParts.join(' ') }
}

function roundedRect(rx: number, ry: number): { stroke: string; clip: string } {
  const x = rx
  const y = ry
  const fmt = (v: number) => v.toFixed(1)
  const fmtC = (v: number) => (v / 1000).toFixed(4)
  const s = [
    `M ${fmt(x)} 0`,
    `L ${fmt(1000 - x)} 0`,
    `Q 1000 0 1000 ${fmt(y)}`,
    `L 1000 ${fmt(1000 - y)}`,
    `Q 1000 1000 ${fmt(1000 - x)} 1000`,
    `L ${fmt(x)} 1000`,
    `Q 0 1000 0 ${fmt(1000 - y)}`,
    `L 0 ${fmt(y)}`,
    `Q 0 0 ${fmt(x)} 0`,
    'Z',
  ].join(' ')
  const c = [
    `M ${fmtC(x)} 0`,
    `L ${fmtC(1000 - x)} 0`,
    `Q 1 0 1 ${fmtC(y)}`,
    `L 1 ${fmtC(1000 - y)}`,
    `Q 1 1 ${fmtC(1000 - x)} 1`,
    `L ${fmtC(x)} 1`,
    `Q 0 1 0 ${fmtC(1000 - y)}`,
    `L 0 ${fmtC(y)}`,
    `Q 0 0 ${fmtC(x)} 0`,
    'Z',
  ].join(' ')
  return { stroke: s, clip: c }
}

const circlePath = {
  stroke: 'M 500 0 A 500 500 0 1 1 499.9 0 Z',
  clip: 'M 0.5 0 A 0.5 0.5 0 1 1 0.4999 0 Z',
}

// Smooth inverted rounded triangle (three generous continuous corners)
const trianglePath = roundedPoly(
  [
    [16, 20],
    [984, 20],
    [500, 976],
  ],
  0.22,
)

// Smooth rounded diamond
const diamondPath = roundedPoly(
  [
    [500, 12],
    [988, 500],
    [500, 988],
    [12, 500],
  ],
  0.20,
)

// Smooth rounded hexagon (flat-top)
const hexagonPath = roundedPoly(
  [
    [258, 20],
    [742, 20],
    [984, 500],
    [742, 980],
    [258, 980],
    [16, 500],
  ],
  0.22,
)

// Smooth semicircle arch (flat top with softly rounded bottom bowl)
const semicirclePath = {
  stroke:
    'M 110 20 L 890 20 Q 985 20 985 115 C 985 640 770 980 500 980 C 230 980 15 640 15 115 Q 15 20 110 20 Z',
  clip:
    'M 0.11 0.02 L 0.89 0.02 Q 0.985 0.02 0.985 0.115 C 0.985 0.64 0.77 0.98 0.5 0.98 C 0.23 0.98 0.015 0.64 0.015 0.115 Q 0.015 0.02 0.11 0.02 Z',
}

// Graceful fan / folding fan opening downward from the top anchor
const fanPath = {
  stroke:
    'M 210 20 L 790 20 Q 860 20 886 84 L 976 312 Q 1002 380 960 442 C 848 610 698 980 500 980 C 302 980 152 610 40 442 Q -2 380 24 312 L 114 84 Q 140 20 210 20 Z',
  clip:
    'M 0.21 0.02 L 0.79 0.02 Q 0.86 0.02 0.886 0.084 L 0.976 0.312 Q 1.002 0.38 0.96 0.442 C 0.848 0.61 0.698 0.98 0.5 0.98 C 0.302 0.98 0.152 0.61 0.04 0.442 Q -0.002 0.38 0.024 0.312 L 0.114 0.084 Q 0.14 0.02 0.21 0.02 Z',
}

// Soft organic dialogue / letter bubble
const bubblePath = {
  stroke:
    'M 140 40 L 860 40 Q 980 40 980 160 L 980 700 Q 980 820 860 820 L 585 820 Q 545 820 520 855 L 486 925 Q 470 956 446 925 L 412 855 Q 387 820 347 820 L 140 820 Q 20 820 20 700 L 20 160 Q 20 40 140 40 Z',
  clip:
    'M 0.14 0.04 L 0.86 0.04 Q 0.98 0.04 0.98 0.16 L 0.98 0.70 Q 0.98 0.82 0.86 0.82 L 0.585 0.82 Q 0.545 0.82 0.52 0.855 L 0.486 0.925 Q 0.47 0.956 0.446 0.925 L 0.412 0.855 Q 0.387 0.82 0.347 0.82 L 0.14 0.82 Q 0.02 0.82 0.02 0.70 L 0.02 0.16 Q 0.02 0.04 0.14 0.04 Z',
}

const squarePath = roundedRect(85, 85)
const widePath = roundedRect(60, 96)
const portraitPath = roundedRect(96, 62)
const capsulePath = roundedRect(128, 500)

export const SHAPE_SPECS: Record<SeedShape, ShapeSpec> = {
  circle: {
    id: 'circle',
    label: '圆',
    width: 280,
    height: 280,
    strokePath: circlePath.stroke,
    clipPath: circlePath.clip,
    padX: 34,
    padY: 34,
  },
  square: {
    id: 'square',
    label: '方',
    width: 300,
    height: 300,
    strokePath: squarePath.stroke,
    clipPath: squarePath.clip,
    padX: 20,
    padY: 20,
  },
  wide: {
    id: 'wide',
    label: '横',
    width: 400,
    height: 236,
    strokePath: widePath.stroke,
    clipPath: widePath.clip,
    padX: 22,
    padY: 18,
  },
  portrait: {
    id: 'portrait',
    label: '立',
    width: 244,
    height: 344,
    strokePath: portraitPath.stroke,
    clipPath: portraitPath.clip,
    padX: 20,
    padY: 22,
  },
  capsule: {
    id: 'capsule',
    label: '胶囊',
    width: 344,
    height: 82,
    strokePath: capsulePath.stroke,
    clipPath: capsulePath.clip,
    padX: 26,
    padY: 12,
  },
  triangle: {
    id: 'triangle',
    label: '三角',
    width: 312,
    height: 286,
    strokePath: trianglePath.stroke,
    clipPath: trianglePath.clip,
    padX: 52,
    padY: 28,
    offsetY: -32,
  },
  semicircle: {
    id: 'semicircle',
    label: '半圆',
    width: 332,
    height: 214,
    strokePath: semicirclePath.stroke,
    clipPath: semicirclePath.clip,
    padX: 44,
    padY: 24,
    offsetY: -12,
  },
  fan: {
    id: 'fan',
    label: '扇形',
    width: 336,
    height: 260,
    strokePath: fanPath.stroke,
    clipPath: fanPath.clip,
    padX: 50,
    padY: 26,
    offsetY: -22,
  },
  diamond: {
    id: 'diamond',
    label: '菱形',
    width: 292,
    height: 292,
    strokePath: diamondPath.stroke,
    clipPath: diamondPath.clip,
    padX: 58,
    padY: 58,
  },
  hexagon: {
    id: 'hexagon',
    label: '六边',
    width: 316,
    height: 282,
    strokePath: hexagonPath.stroke,
    clipPath: hexagonPath.clip,
    padX: 52,
    padY: 28,
  },
  bubble: {
    id: 'bubble',
    label: '气泡',
    width: 332,
    height: 236,
    strokePath: bubblePath.stroke,
    clipPath: bubblePath.clip,
    padX: 28,
    padY: 24,
    offsetY: -16,
  },
}

export const SHAPE_LIST: ShapeSpec[] = [
  SHAPE_SPECS.circle,
  SHAPE_SPECS.square,
  SHAPE_SPECS.wide,
  SHAPE_SPECS.portrait,
  SHAPE_SPECS.capsule,
  SHAPE_SPECS.triangle,
  SHAPE_SPECS.semicircle,
  SHAPE_SPECS.diamond,
  SHAPE_SPECS.hexagon,
]
