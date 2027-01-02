// 主题与材质控制（美术馆级艺术材料 × OriginOS 7 液态玻璃）：
// 1. 色彩材质：「素纸」(手工楮纸 × 冰透琉璃) 与「夜读」(端砚玄石 × 烟熏水晶)
// 2. 界面质感：「自动」(按硬件性能分级) / 「真实」(SVG 光学折射) / 「自然」(平衡柔雾) / 「柔和」(哑光低耗)
// 3. 点触光感：轻点或滑过玻璃控件时，在落点处泛起柔和的光学漫反射微芒
const KEY = 'zz.skin.v1'
export type Skin = 'original' | 'night'
export type PaperTone = 'white' | 'warm' | 'mist' | 'celadon'
export type MaterialMode = 'auto' | 'real' | 'natural' | 'soft'
export type ResolvedMaterial = 'real' | 'natural' | 'soft'
export type Appearance = { skin: Skin; paper: PaperTone; material: MaterialMode; touchLight: boolean }
const defaults: Appearance = { skin: 'original', paper: 'white', material: 'auto', touchLight: false }

let cachedDeviceMaterial: ResolvedMaterial | undefined

export function detectDeviceMaterial(): ResolvedMaterial {
  if (cachedDeviceMaterial) return cachedDeviceMaterial
  if (typeof window === 'undefined' || typeof document === 'undefined') return 'soft'
  try {
    const supportsBlur =
      typeof CSS !== 'undefined' &&
      (CSS.supports?.('backdrop-filter', 'blur(1px)') || CSS.supports?.('-webkit-backdrop-filter', 'blur(1px)'))
    if (!supportsBlur) return (cachedDeviceMaterial = 'soft')
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return (cachedDeviceMaterial = 'soft')
    if (window.matchMedia?.('(prefers-reduced-transparency: reduce)').matches) return (cachedDeviceMaterial = 'soft')

    const nav = navigator as Navigator & { deviceMemory?: number }
    const mem = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : 8
    const cores = typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : 8

    if (mem <= 3 || cores <= 3) return (cachedDeviceMaterial = 'soft')

    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl')
    if (gl && 'getExtension' in gl) {
      const wgl = gl as WebGLRenderingContext
      const info = wgl.getExtension('WEBGL_debug_renderer_info')
      if (info) {
        const renderer = String(wgl.getParameter(info.UNMASKED_RENDERER_WEBGL) || '')
        if (/swiftshader|llvmpipe|software|basic render/i.test(renderer)) {
          wgl.getExtension('WEBGL_lose_context')?.loseContext()
          return (cachedDeviceMaterial = 'soft')
        }
      }
      wgl.getExtension('WEBGL_lose_context')?.loseContext()
    }

    if (mem < 6 || cores < 6) return (cachedDeviceMaterial = 'natural')
  } catch {
    return (cachedDeviceMaterial = 'soft')
  }
  return (cachedDeviceMaterial = 'real')
}

export function resolveMaterial(mode: MaterialMode): ResolvedMaterial {
  if (mode === 'real' || mode === 'natural' || mode === 'soft') return mode
  return detectDeviceMaterial()
}

export function readAppearance(): Appearance {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null')
    const skin: Skin = saved?.skin === 'night' ? 'night' : 'original'
    const paper: PaperTone = saved?.paper === 'warm' || saved?.paper === 'mist' || saved?.paper === 'celadon' ? saved.paper : 'white'
    let material: MaterialMode = defaults.material
    if (saved?.material === 'real' || saved?.material === 'natural' || saved?.material === 'soft' || saved?.material === 'auto') {
      material = saved.material
    } else if (saved?.material === 'liquid') {
      material = 'real'
    } else if (saved?.material === 'matte') {
      material = 'soft'
    }
    const touchLight = typeof saved?.touchLight === 'boolean' ? saved.touchLight : defaults.touchLight
    return { skin, paper, material, touchLight }
  } catch { /* 无存储权限或数据损坏，不影响启动。 */ }
  return { ...defaults }
}

let originalBar: string | null | undefined
let skinSwitchTimer: ReturnType<typeof setTimeout> | undefined
let skinSwitchSeq = 0
let unmountGlass: (() => void) | undefined
let glassSeq = 0

function syncLiquidGlass(material: ResolvedMaterial) {
  const seq = ++glassSeq
  if (material !== 'real') {
    unmountGlass?.()
    unmountGlass = undefined
    return
  }
  if (unmountGlass) return
  void import('../liquidGlass').then(({ mountLiquidGlass }) => {
    if (seq !== glassSeq || unmountGlass) return
    const host = document.getElementById('app') ?? document.body
    unmountGlass = mountLiquidGlass(host)
  }).catch(() => undefined)
}

/* ---------- 点触光感：轻点或滑过玻璃控件时，落点绽开柔润微光 ---------- */
const TOUCH_LIGHT_SELECTOR = '.chat-compose, .ed-jump, .chat-top > button, .chat-back button, .chat-menu, .tip-face'
let touchLightMounted = false
let activeLightEl: HTMLElement | null = null

function updateLightCoords(el: HTMLElement, e: PointerEvent) {
  const r = el.getBoundingClientRect()
  el.style.setProperty('--tl-x', `${Math.round(e.clientX - r.left)}px`)
  el.style.setProperty('--tl-y', `${Math.round(e.clientY - r.top)}px`)
  el.setAttribute('data-tl-active', '1')
}

function clearActiveLight() {
  if (activeLightEl) {
    activeLightEl.removeAttribute('data-tl-active')
    activeLightEl = null
  }
}

function onLightDown(e: PointerEvent) {
  const target = (e.target as Element | null)?.closest?.(TOUCH_LIGHT_SELECTOR) as HTMLElement | null
  if (!target) return
  if (activeLightEl && activeLightEl !== target) clearActiveLight()
  activeLightEl = target
  updateLightCoords(target, e)
}

function onLightMove(e: PointerEvent) {
  const target = (e.target as Element | null)?.closest?.(TOUCH_LIGHT_SELECTOR) as HTMLElement | null
  if (!target) {
    if (e.buttons === 0) clearActiveLight()
    return
  }
  if (e.buttons === 0 && e.pointerType !== 'mouse') return
  if (activeLightEl && activeLightEl !== target) clearActiveLight()
  activeLightEl = target
  updateLightCoords(target, e)
}

function syncTouchLight(enabled: boolean) {
  if (typeof document === 'undefined') return
  if (enabled && !touchLightMounted) {
    document.addEventListener('pointerdown', onLightDown, { passive: true, capture: true })
    document.addEventListener('pointermove', onLightMove, { passive: true, capture: true })
    document.addEventListener('pointerup', clearActiveLight, { passive: true, capture: true })
    document.addEventListener('pointercancel', clearActiveLight, { passive: true, capture: true })
    document.addEventListener('pointerleave', clearActiveLight, { passive: true })
    touchLightMounted = true
  } else if (!enabled && touchLightMounted) {
    document.removeEventListener('pointerdown', onLightDown, true)
    document.removeEventListener('pointermove', onLightMove, true)
    document.removeEventListener('pointerup', clearActiveLight, true)
    document.removeEventListener('pointercancel', clearActiveLight, true)
    document.removeEventListener('pointerleave', clearActiveLight)
    clearActiveLight()
    touchLightMounted = false
  }
}

export function applyAppearance(prefs: Appearance) {
  const root = document.documentElement
  const nextSkin: Skin = prefs.skin === 'night' ? 'night' : 'original'
  const nextPaper: PaperTone = prefs.paper === 'warm' || prefs.paper === 'mist' || prefs.paper === 'celadon' ? prefs.paper : 'white'
  const nextMaterial = resolveMaterial(prefs.material)
  const nextTouchLight = prefs.touchLight && nextMaterial !== 'soft'
  const switching = (root.dataset.skin ?? 'original') !== nextSkin
  if (switching) {
    const seq = ++skinSwitchSeq
    if (skinSwitchTimer) clearTimeout(skinSwitchTimer)
    root.classList.add('skin-switching')
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (seq !== skinSwitchSeq) return
      skinSwitchTimer = setTimeout(() => { if (seq === skinSwitchSeq) root.classList.remove('skin-switching') }, 260)
    }))
  }

  for (let i = 1; i <= 5; i++) root.style.removeProperty('--mist-' + i)
  root.style.removeProperty('--mist-glow')

  const bar = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (bar && originalBar === undefined) originalBar = bar.getAttribute('content')

  root.dataset.material = nextMaterial
  root.dataset.touchLight = nextTouchLight ? 'on' : 'off'
  root.dataset.paper = nextPaper

  if (nextSkin === 'night') {
    root.dataset.theme = 'night'
    root.dataset.skin = 'night'
    if (bar) bar.content = '#0D0E10'
  } else {
    delete root.dataset.theme
    delete root.dataset.skin
    if (bar && originalBar != null) bar.content = originalBar
    else bar?.removeAttribute('content')
  }

  syncLiquidGlass(nextMaterial)
  syncTouchLight(nextTouchLight)
}

export function ensureAppearance(prefs: Appearance) {
  applyAppearance(prefs)
  return Promise.resolve()
}

export function saveAppearance(prefs: Appearance) {
  const clean: Appearance = {
    skin: prefs.skin === 'night' ? 'night' : 'original',
    paper: prefs.paper === 'warm' || prefs.paper === 'mist' || prefs.paper === 'celadon' ? prefs.paper : 'white',
    material: prefs.material === 'real' || prefs.material === 'natural' || prefs.material === 'soft' ? prefs.material : 'auto',
    touchLight: Boolean(prefs.touchLight),
  }
  try { localStorage.setItem(KEY, JSON.stringify(clean)) } catch { /* 当前页仍生效。 */ }
  applyAppearance(clean)
}
