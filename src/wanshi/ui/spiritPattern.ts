interface StonePigment {
  body: string
  vein: string
}

export interface SpiritDescription {
  pigments: StonePigment[]
  glaze: number
  fiveElements: boolean
}

const pigments = {
  金: { body: '#dab661', vein: '#bf8d31' },
  木: { body: '#509768', vein: '#257449' },
  水: { body: '#5286bf', vein: '#275d98' },
  火: { body: '#cd6e56', vein: '#a73f2f' },
  土: { body: '#ae8968', vein: '#815538' },
  风: { body: '#78bfac', vein: '#308779' },
  雷: { body: '#a47ab8', vein: '#80519d' },
  冰: { body: '#add8ed', vein: '#578daa' },
}
type Element = keyof typeof pigments
const fiveElements: Element[] = ['金', '木', '水', '火', '土']
const naturalJade = { body: '#a9ad81', vein: '#7e8664' }
const champagne = { body: '#c4b68b', vein: '#b9944a' }
const opal = { body: '#adb0c6', vein: '#777d9d' }
const unnamed = [naturalJade, opal, champagne, { body: '#a1beb8', vein: '#587c75' }]
const customPigments = [opal, { body: '#ad8897', vein: '#865971' }, { body: '#9da6c4', vein: '#637497' },
  { body: '#9ab1a0', vein: '#627c68' }, { body: '#c69678', vein: '#996c50' }, { body: '#9bb7c1', vein: '#5c8191' }]

export type V3 = { x: number; y: number; z: number }
export const tau = Math.PI * 2

function phaseOf(seed: number) { return ((seed >>> 0) % 65521) / 65521 * tau }

export function corePoint(t: number, seed: number): V3 {
  const p = phaseOf(seed), s = Math.sin(Math.PI * t)
  return {
    x: -.19 + .44 * t + s * (.22 * Math.sin(t * tau + .38 * Math.sin(p)) + .12 * Math.cos(p)),
    y: -.76 + 1.54 * t,
    z: .10 * Math.cos(p) + .21 * s * Math.sin(1.3 * Math.PI * t + p),
  }
}

export function spreadPoint(i: number, t: number, seed: number): V3 {
  const c = corePoint(t, seed), a = phaseOf(seed) + i * tau / 5
  const w = .12 + .27 * Math.pow(Math.sin(Math.PI * t), .85)
  return {
    x: c.x + w * Math.cos(a + .68 * Math.sin(3 * t + i)) + .045 * Math.sin(7 * t + i) * Math.sin(Math.PI * t),
    y: c.y + .09 * Math.sin(a) * Math.sin(Math.PI * t),
    z: c.z + .72 * w * Math.sin(a + .53 * Math.cos(4 * t - i)),
  }
}

// Accept attribute lists and short qualifiers. Descriptive text can mention other roots.
function elementList(text: string): Element[] {
  const tokens = text.replace(/(?:五行|单一|变异|异种|属性|主修|灵根|灵脉)|[单双二三四五天异系属主副辅、，,/／和与兼＋+·\s]/gu, '')
  if (!tokens || !/^[金木水火土风雷冰霜雪]+$/u.test(tokens)) return []
  return [...new Set([...tokens.replace(/[霜雪]/gu, '冰')] as Element[])]
}

export function describeRoot(label: string): SpiritDescription {
  const [head, ...details] = label.trim().split(/[（(【：:·—\n]/u)
  const name = head.replace(/((?:灵根|灵脉|系))[，,。；;].*$/u, '$1').trim()
  if (!name) return { pigments: [naturalJade], glaze: 0, fiveElements: false }
  const allFive = /^(?:五行(?:杂)?(?:灵根|灵脉)?|五(?:系(?:灵根)?|灵根))$/u.test(name)
  if (allFive) return { pigments: fiveElements.map(key => pigments[key]), glaze: 0, fiveElements: true }

  let elements = elementList(name)
  if (!elements.length && /灵根|灵脉|系/.test(name) && details.length) {
    const qualifier = details[0].split(/[）)】：:；;。]/u)[0].trim()
    elements = elementList(qualifier)
  }
  if (fiveElements.every(key => elements.includes(key)) && elements.length === 5)
    return { pigments: fiveElements.map(key => pigments[key]), glaze: 0, fiveElements: true }
  if (elements.length) return { pigments: elements.map(key => pigments[key]), glaze: .91, fiveElements: false }

  const genericCount = /([双二三四])(?:系)?(?:灵根|灵脉|系)/u.exec(name)?.[1]
  if (genericCount) {
    const count = genericCount === '四' ? 4 : genericCount === '三' ? 3 : 2
    return { pigments: unnamed.slice(0, count), glaze: .53, fiveElements: false }
  }
  let color: StonePigment
  if (/^(?:单一?|单系|天)(?:灵根|灵脉)$/u.test(name)) color = champagne
  else if (/^(?:变异|异)(?:灵根|灵脉)$/u.test(name)) color = opal
  else {
    // Evocative custom names can share a mineral family without changing their game identity.
    const token = name.match(/[金木水火土风雷冰霜雪霆焰炎]/u)?.[0]
    const aliases: Record<string, Element> = { 霜: '冰', 雪: '冰', 霆: '雷', 焰: '火', 炎: '火' }
    const family = token && (aliases[token] ?? token as Element)
    let hash = 0
    for (const char of name) hash = (Math.imul(hash, 31) + char.codePointAt(0)!) >>> 0
    color = family ? pigments[family] : customPigments[hash % customPigments.length]
  }
  return { pigments: [color], glaze: .83, fiveElements: false }
}

export function markPath(index: number, seed: number, single: boolean) {
  return Array.from({ length: 41 }, (_, j) => {
    const t = j / 40, v = single ? corePoint(t, seed) : spreadPoint(index, t, seed)
    return (j ? 'L' : 'M') + (32 + 40 * (.91 * v.x + .30 * v.z)).toFixed(2) + ' ' + (32 - 30 * v.y).toFixed(2)
  }).join(' ')
}
