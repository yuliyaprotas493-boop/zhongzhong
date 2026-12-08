<script setup lang="ts">
// 聊天叠卡堆：对齐 v59 buildStack（八向拖动甩出、cycle 翻看、轻点开全屏）
import { ref, onMounted, onBeforeUnmount } from 'vue';

const props = defineProps<{ images: string[] }>();

/* 姿态常量与尺寸（对齐 v59 UPOSE/usize） */
const UPOSE = [[0, 0, -4, 1, 1, 0, 1], [26, -8, 5, .93, 1, .5, .97], [-18, -14, -9, .86, .9, 1.2, .93], [0, -18, 0, .8, 0, 2, .9]]
  .map(([x, y, r, s, o, bl, br]) => ({ x, y, r, s, o, bl, br }));
const USLOP = 10, UTAP = 280, UHOLD = 450, UDIST = 70, USPEED = .45;
const upose = (i: number) => UPOSE[Math.min(i, UPOSE.length - 1)];
function usize(r: number): [number, number] {
  return r > 1.08 ? [172, Math.max(88, 172 / r)] : r < .92 ? [Math.max(96, 158 * r), 158] : [136, 136];
}
const ratioCache = new Map<string, number>();
function wRatio(src: string): Promise<number> {
  return new Promise(res => {
    const im = new Image();
    im.onload = () => res(im.naturalHeight ? im.naturalWidth / im.naturalHeight : 4 / 3);
    im.onerror = () => res(4 / 3);
    im.src = src;
  });
}

interface Card { el: HTMLElement; idx: number; src: string }
const stackEl = ref<HTMLElement | null>(null);
const order = ref<Card[]>([]);
const multi = props.images.length > 1;
const viewerSrc = ref<string | null>(null);

function ucss(el: HTMLElement, o: Record<string, string | number>) { for (const k in o) el.style.setProperty('--' + k, String(o[k])); }
function usetVars(el: HTMLElement, p: typeof UPOSE[0], e: Record<string, number> = {}) {
  ucss(el, {
    x: p.x + (e.dx || 0) + 'px', y: p.y + (e.dy || 0) + 'px', r: p.r + (e.dr || 0) + 'deg',
    s: p.s * (e.ds || 1), ry: (e.ry || 0) + 'deg', rx: (e.rx || 0) + 'deg',
    o: p.o, bl: (p.bl || 0) + 'px', br: p.br ?? 1,
  });
}
function layout() { order.value.forEach((c, i) => { c.el.style.zIndex = String(100 - i); usetVars(c.el, upose(i)); }); }

function nextCard(ux = -1, uy = 0, from = 0, speed = 0) {
  const c = order.value[0];
  if (!c || c.el.classList.contains('fly')) return;
  const w = c.el.offsetWidth, h = c.el.offsetHeight;
  const ms = Math.round(Math.max(240, Math.min(340, 385 - speed * 90)));
  const reach = Math.max(Math.hypot(w * ux, h * uy) * .9, from + w * .5);
  order.value.shift(); layout();
  c.el.classList.remove('drag'); c.el.classList.add('fly'); c.el.style.zIndex = '101';
  ucss(c.el, { fly: ms + 'ms' });
  usetVars(c.el, { x: 0, y: 0, r: 0, s: 1, o: 0, bl: 0, br: 1 }, { dx: ux * reach, dy: uy * reach, ry: -ux * 82, rx: uy * 70, ds: .9 });
  setTimeout(() => {
    order.value.push(c);
    const i = order.value.length - 1;
    c.el.classList.replace('fly', 'drag'); c.el.style.zIndex = String(100 - i);
    usetVars(c.el, { ...upose(i), o: 0 }); void c.el.offsetHeight; c.el.classList.remove('drag');
    usetVars(c.el, upose(i));
  }, ms);
}

let drag: null | {
  c: Card; id: number; x0: number; y0: number; t: number; dx: number; dy: number;
  moving: boolean; raf: number; hold: ReturnType<typeof setTimeout>; long: ReturnType<typeof setTimeout>;
  trail: [number, number, number][];
} = null;
const endPress = (d: NonNullable<typeof drag>) => { clearTimeout(d.hold); clearTimeout(d.long); d.c.el.classList.remove('press', 'hold'); };

function onDown(e: PointerEvent) {
  const c = order.value[0];
  if (!c || !c.el.contains(e.target as Node) || c.el.classList.contains('fly')) return;
  drag = { c, id: e.pointerId, x0: e.clientX, y0: e.clientY, t: performance.now(), dx: 0, dy: 0, moving: false, raf: 0, trail: [[e.clientX, e.clientY, performance.now()]], hold: setTimeout(() => {}, 0), long: setTimeout(() => {}, 0) };
  c.el.classList.add('press');
  drag.hold = setTimeout(() => c.el.classList.add('hold'), 160);
  drag.long = setTimeout(() => { endPress(drag!); drag = null; layout(); viewerSrc.value = c.src; }, UHOLD);
  try { stackEl.value?.setPointerCapture(e.pointerId); } catch (_) {}
}
function onMove(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id) return;
  const t = performance.now(), dx = e.clientX - drag.x0, dy = e.clientY - drag.y0, tr = drag.trail;
  tr.push([e.clientX, e.clientY, t]);
  while (tr.length > 2 && t - tr[0][2] > 100) tr.shift();
  if (!drag.moving) {
    if (Math.hypot(dx, dy) < USLOP) return;
    endPress(drag); drag.moving = true; drag.c.el.classList.add('drag');
    try { drag.c.el.setPointerCapture(e.pointerId); } catch (_) {}
  }
  drag.dx = dx; drag.dy = dy;
  if (!drag.raf) drag.raf = requestAnimationFrame(() => paint());
}
function paint() {
  if (!drag) return; drag.raf = 0;
  const { dx, dy } = drag, d = Math.hypot(dx, dy), cl = (v: number, a: number) => Math.max(-a, Math.min(a, v));
  usetVars(drag.c.el, UPOSE[0], { dx, dy, dr: -UPOSE[0].r * Math.min(d / 120, 1), ry: cl(-dx * .22, 70), rx: cl(dy * .18, 55) });
  const s = order.value[1], u = Math.min(d / 160, 1), a = UPOSE[1] as unknown as Record<string, number>, b = UPOSE[0] as unknown as Record<string, number>, p: Record<string, number> = {};
  if (!s) return;
  for (const k in a) p[k] = a[k] + (b[k] - a[k]) * u;
  usetVars(s.el, { ...p, o: 1 } as typeof UPOSE[0]);
}
function release(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null;
  cancelAnimationFrame(d.raf || 0);
  if (!d.moving) {
    endPress(d);
    if (e.type === 'pointerup' && performance.now() - d.t < UTAP) viewerSrc.value = d.c.src;
    return;
  }
  d.c.el.classList.remove('drag');
  const a = d.trail[0], b = d.trail[d.trail.length - 1], span = Math.max(b[2] - a[2], 1);
  const vx = (b[0] - a[0]) / span, vy = (b[1] - a[1]) / span, v = Math.hypot(vx, vy), dist = Math.hypot(d.dx, d.dy);
  const back = v > .2 && vx * d.dx + vy * d.dy < 0;
  if (e.type === 'pointerup' && dist && !back && (dist > UDIST || v > USPEED)) {
    const f = v > USPEED;
    nextCard(f ? vx / v : d.dx / dist, f ? vy / v : d.dy / dist, dist, v);
  } else layout();
}

onMounted(async () => {
  const list = props.images;
  const cards: Card[] = list.map((src, idx) => {
    const el = document.createElement('div');
    el.className = 'u-card enter';
    const fr = document.createElement('div'); fr.className = 'u-frame';
    const im = document.createElement('img'); im.src = src; im.alt = '玩家附图'; im.draggable = false;
    fr.appendChild(im); el.appendChild(fr); stackEl.value?.appendChild(el);
    const set = (r: number) => { const [w, h] = usize(r); ucss(el, { w: w + 'px', h: h + 'px' }); };
    set(ratioCache.get(src) || 4 / 3);
    if (!ratioCache.has(src)) wRatio(src).then(rr => { ratioCache.set(src, rr); set(rr); });
    return { el, idx, src };
  });
  order.value = cards;
  cards.forEach((c, i) => { const p = upose(i); c.el.style.zIndex = String(100 - i); usetVars(c.el, { ...p, y: p.y + 60, s: p.s * .85, o: 0 }); });
  requestAnimationFrame(() => requestAnimationFrame(() => cards.forEach((c, i) => setTimeout(() => { c.el.classList.remove('enter'); usetVars(c.el, upose(i)); }, i * 70))));
});
onBeforeUnmount(() => { if (drag) endPress(drag); });
</script>

<template>
  <div ref="stackEl" class="u-stack" @pointerdown="onDown" @pointermove="onMove" @pointerup="release" @pointercancel="release">
    <button v-if="multi" type="button" class="u-cycle" aria-label="下一张" @pointerdown.stop @click.stop="nextCard()">
      <svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4" /></svg>
    </button>
    <Teleport to="body">
      <div v-if="viewerSrc" class="ustack-viewer" @click="viewerSrc = null">
        <img :src="viewerSrc || ''" alt="查看图片" />
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.ustack-viewer{position:fixed;inset:0;z-index:600;background:rgba(var(--ink-rgb),.9);display:grid;place-items:center;cursor:zoom-out}
.ustack-viewer img{max-width:92vw;max-height:80vh;border-radius:10px;box-shadow:0 24px 60px rgba(var(--shade-rgb),.5)}
</style>
