import { layoutRootAttributes } from '../art-policy/compositionLayout';
import ReadingMeasure from './ReadingMeasure.vue';
import { Image as ImageIcon, RotateCcw } from '../../ui/icons';
import Illustration from './Illustration.vue';
import { defineComponent, h, nextTick, watch, onUnmounted, ref, type PropType, type VNodeChild } from 'vue';
import { mediaMeasure } from '../art-policy/measure';
import type { MediaHost } from './media';
import type { LocalMediaLease } from '../resources/localMedia';
import { MODEL_SCORE, validShortScore } from '../schema/shortScore';

// H 感域 · 宿主播放器（U05-FAST）。
// 铁律：Media 声明禁自动播放——渲染时不 resolve、不出 audio/video 元素、不发请求；
// 只有用户点「播放/查看」这一手势，才向宿主凭 asset id 换取临时地址并起播。
// asset 永远是宿主授权 id，不是网址；模型给的 URL 一律拒绝。
// 失败降级：未授权/无宿主/解析失败/播放出错 → 只留 alt 与文字记录，可点重试，不崩、不静默。

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const MEDIA_KIND_LABEL: Record<string, string> = { image: '图片', audio: '音频', video: '视频' };
const looksLikeUrl = (s: string) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(s.trim());

/**
 * 宿主返回地址的最后一道闸：只许 https / blob / 对应媒体的 data: / 同源相对路径。
 * javascript:、data:text/html、协议相对 //、反斜杠与控制字符一律拒绝（降级，不播放）。
 */
export function safeMediaSrc(src: unknown, kind: string): src is string {
  if (typeof src !== 'string' || !src || src !== src.trim()) return false;
  if (/[\u0000-\u0020\\]/.test(src)) return false;
  if (src.startsWith('//')) return false;
  const scheme = src.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase();
  if (!scheme) return true; // 同源相对路径
  if (scheme === 'https' || scheme === 'blob') return true;
  if (scheme === 'data') {
    const mime = src.slice(5).split(/[;,]/)[0]?.toLowerCase() ?? '';
    return mime.startsWith(`${kind}/`);
  }
  return false;
}

/** 同一时刻只播一个：新播放开始时暂停上一个（本地行为，零模型调用）。 */
let currentEl: HTMLMediaElement | null = null;
let releaseCurrentScore: (()=>void) | undefined;
function claimPlayback(el: HTMLMediaElement) {
  if (currentEl && currentEl !== el) { try { currentEl.pause(); } catch { /* 已停 */ } }
  currentEl = el;
}

export const HostMediaPlayer = defineComponent({
  name: 'HostMediaPlayer',
  inheritAttrs: false,
  props: {
    label: { type: String, default: undefined },
    kind: { type: String, default: undefined },
    asset: { type: String, default: undefined },
    alt: { type: String, default: undefined },
    transcript: { type: Array as PropType<string[]>, default: undefined },
    score: { type: Array as PropType<readonly unknown[]>, default: undefined },
    host: { type: Object as PropType<MediaHost>, default: undefined },
  },
  setup(p, context) {
    const attrs = context?.attrs ?? {};
    const src = ref('');
    const failed = ref(false);
    const note = ref('');
    const playing = ref(false);
    let el: HTMLMediaElement | null = null;
    let picker: HTMLInputElement | null = null;
    let lease: LocalMediaLease | undefined;
    let choosing = false;
    let scoreWork: AbortController | undefined;
    const generating = ref(false);
    function releaseLocal() {
      choosing = false;
      scoreWork?.abort(); scoreWork=undefined; generating.value=false;
      if (releaseCurrentScore === releaseLocal) releaseCurrentScore = undefined;
      if (!lease) return;
      if (el) { try { el.pause(); } catch { /* 已停 */ } if (currentEl === el) currentEl = null; }
      const saved=lease; lease = undefined; saved.release(); src.value = ''; playing.value = false;
    }
    onUnmounted(() => {
      releaseLocal();
      if (el) { try { el.pause(); } catch { /* 已停 */ } if (currentEl === el) currentEl = null; }
    });
    const kindOf = () => (MEDIA_KIND_LABEL[str(p.kind)] ? str(p.kind) : 'image');
    const assetOf = () => str(p.asset).trim();
    const isScore = () => assetOf() === MODEL_SCORE;
    watch([assetOf, kindOf, () => p.host, () => p.score], () => {
      releaseLocal(); src.value = ''; failed.value = false; note.value = '';
    }, { flush: 'sync' });
    watch(() => p.host?.local?.available(), active => {
      if (active === false) { releaseLocal(); failed.value = false; note.value = ''; }
    }, { flush: 'sync' });
    watch(() => isScore() && p.host?.local?.scoreAvailable?.(), canScore => {
      if (!canScore && isScore()) { releaseLocal(); failed.value = false; note.value = ''; }
    }, { flush:'sync' });
    const assetOk = () => !!assetOf() && !looksLikeUrl(assetOf()) &&
      (isScore() ? kindOf() === 'audio' && validShortScore(p.score) : p.score === undefined);
    /** 只查授权元数据，不 resolve：手势前不换地址、不发请求。 */
    const authorized = () => {
      if (!assetOk() || !p.host) return;
      try {
        const record = p.host.lookup(assetOf());
        if (record && record.type === kindOf() && p.host.canInteract('play', assetOf())) return record;
      } catch { return; }
    };
    const arm = () => {
      // 用户手势入口：此刻才向宿主换临时地址。
      if (!authorized()) return;
      let resolved: ReturnType<MediaHost['resolve']>;
      try { resolved = p.host?.resolve(assetOf(), 'original'); } catch { resolved = undefined; }
      if (!resolved || !safeMediaSrc(resolved.src, kindOf())) {
        src.value = ''; failed.value = true;
        note.value = '原件未能载入，已降级为文字记录。';
        return;
      }
      failed.value = false; note.value = ''; src.value = resolved.src;
      if (kindOf() !== 'image') {
        void nextTick(() => {
          if (!el) return;
          claimPlayback(el);
          // 手势链内起播；浏览器拒绝时保留原生控件，用户点播放键即可，不算失败。
          void el.play().catch(() => { note.value = '已载入，点播放键开始。'; });
        });
      }
    };
    async function armScore(event: MouseEvent) {
      if (!event.isTrusted || generating.value || !isScore() || !authorized() || !p.host?.local?.scoreAvailable?.()) return;
      releaseCurrentScore?.();
      releaseCurrentScore = releaseLocal;
      const work=new AbortController();scoreWork=work;generating.value=true;
      failed.value=false;note.value='';
      let ready: LocalMediaLease | undefined;
      try { ready = await p.host.local.acquireScore?.(p.score,work.signal); } catch { /* Use text on failure. */ }
      if (scoreWork !== work || work.signal.aborted) { ready?.release(); return; }
      scoreWork=undefined;generating.value=false;
      if (!ready || !authorized()) {
        ready?.release(); releaseLocal();
        failed.value=true; note.value='无法试听，文字仍可阅读。'; return;
      }
      lease=ready;
      const selected = lease;
      failed.value = false; note.value = ''; src.value = selected.src;
      void nextTick(() => {
        if (!el || lease !== selected || !authorized()) return;
        // Use the existing media lane: for browsers that don't allow play()
        // after rendering, source remains ready, with a real native play button.
        void el.play().catch(() => { if (lease === selected) note.value = '已准备好，点播放开始。'; });
      });
    }
    function chooseLocal(event: MouseEvent) {
      if (!event.isTrusted || !authorized() || !picker || !p.host?.local?.accept(assetOf())) return;
      choosing = true;
      picker.click();
    }
    function fileSelected(event: Event) {
      const input = event.currentTarget as HTMLInputElement;
      const file = input.files?.[0];
      input.value = '';
      if (!choosing || !event.isTrusted || !file || !authorized()) { choosing = false; return; }
      releaseLocal();
      try { lease = p.host?.local?.acquire(assetOf(), file); } catch { lease = undefined; }
      failed.value = !lease;
      if (lease) { src.value = lease.src; note.value = '本机文件已载入，点播放开始。'; }
      else note.value = '文件未载入。请选择支持的格式、单个不超过 32 MiB 的本机文件。';
    }
    function toggleLocalPlayback(event: MouseEvent) {
      if (!event.isTrusted || !el || !lease || !authorized()) return;
      if (!el.paused) { el.pause(); return; }
      claimPlayback(el);
      void el.play().catch(() => { if (lease) note.value = '不能播放此文件，请换一种格式重试。'; });
    }
    const onError = () => {
      releaseLocal();
      src.value = ''; failed.value = true;
      note.value = '播放失败，已降级为文字记录。';
    };
    return () => {
      const kind = kindOf();
      const label = str(p.label) || MEDIA_KIND_LABEL[kind]!;
      const transcript = (Array.isArray(p.transcript) ? p.transcript : [])
        .map(x => str(x).trim()).filter(Boolean).slice(0, 100);
      const record = authorized();
      const playable = !!record;
      const composed = isScore() && assetOk();
      const local = kind !== 'image' && playable ? p.host?.local?.accept(assetOf()) : undefined;
      const box = kind === 'image' ? mediaMeasure(record) : undefined;
      const state = generating.value ? 'generating' : failed.value ? 'failed' : src.value ? 'ready' : playable ? 'declared' : 'unavailable';
      const player = src.value && !failed.value
        ? kind === 'image'
          ? playable ? h(Illustration, {
              key: assetOf(), src: src.value, label, alt: str(p.alt) || label,
              width: box?.width, height: box?.height, ratio: box?.ratio,
              onError,
            }) : null
          : h(kind, {
              class: 'g-media-el', src: src.value, controls: true, preload: 'none',
              ...(kind === 'video' ? { playsinline: true } : {}),
              'aria-label': label,
              ref: (v: unknown) => { el = v as HTMLMediaElement | null; },
              onError,
              onPlay(e: Event) {
                if (composed && !authorized()) { releaseLocal(); return; }
                playing.value = true; claimPlayback(e.target as HTMLMediaElement);
              },
              onPause() { playing.value = false; },
              onEnded() { playing.value = false; },
            })
        : null;
      const layout = layoutRootAttributes(attrs);
      return h('figure', {
        ...layout,
        style: { ...(layout.style as Record<string, string> | undefined), ...(box ? { '--asset-ratio': box.ratio } : {}) },
        'data-portrait': box && box.ratio < 0.9 ? '' : undefined,
        class: ['g', 'g-media'], 'data-media-kind': kind, 'data-autoplay': 'false', 'data-media-state': state,
        ...(assetOf() && !assetOk() ? { 'data-invalid': 'asset' } : {}),
      }, [
        kind === 'image' ? player
          ? h(ReadingMeasure, { key: assetOf(), label, description: str(p.alt) }, { default: () => player })
          : h('figcaption', { class: 'g-media-copy' }, [
          playable ? h('button', {
            type: 'button', class: 'g-media-play', onClick: arm,
            title: failed.value ? '重新查看' : '查看原图',
            'aria-label': (failed.value ? '重新查看' : '查看') + label,
          }, [label, h(failed.value ? RotateCcw : ImageIcon, { size: 18, strokeWidth: 1.6, 'aria-hidden':true })]) : label,
          str(p.alt) && str(p.alt) !== label ? h('span', str(p.alt)) : null,
          failed.value ? h('span', { role: 'status' }, '原件未能载入。') : null,
        ]) : [
        h('div', { class: 'g-media-head' }, [
          h('span', { class: 'g-media-kind' }, MEDIA_KIND_LABEL[kind]),
          h('span', { class: 'g-media-label' }, label),
        ]),
        str(p.alt) ? h('p', { class: 'g-media-alt' }, str(p.alt)) : null,
        player,
        local ? h('input', { type: 'file', hidden: true, tabindex: -1, accept: local,
          ref: (v: unknown) => { picker = v as HTMLInputElement | null; },
          onChange: fileSelected, onCancel: () => { choosing = false; } }) : null,
        (local || composed) && src.value ? h('div', { class: 'g-media-local-controls' }, [
          h('button', { type: 'button', class: 'g-media-play', onClick: toggleLocalPlayback }, playing.value ? '暂停' : '播放'),
          h('button', { type: 'button', class: 'g-media-play', onClick: () => { releaseLocal(); note.value = ''; } }, composed ? '收起试听' : '移除本机文件'),
        ]) : null,
        !src.value && playable
          ? h('button', { type: 'button', class: 'g-media-play', onClick: composed ? armScore : local ? chooseLocal : arm, disabled: generating.value || undefined },
              composed ? generating.value ? '正在合成' : failed.value ? '重试听' : '试听' : local ? (kind === 'audio' ? '选择本机音频' : '选择本机视频') : failed.value ? '重新载入' : '播放')
          : null,
        h('p', { class: 'g-media-note', role: failed.value ? 'status' : undefined },
          note.value || (composed
            ? (playable ? '按需合成的短音轨，不自动播放。' : '当前不可试听，文字仍可阅读。')
            : src.value
            ? '由宿主授权载入，不自动播放。'
            : local
              ? '由你选择本机文件。不会上传，也不会自动播放。'
              : playable
              ? `原件 ${assetOf()}，点${kind === 'image' ? '查看' : '播放'}后由宿主授权载入，不自动播放。`
              : assetOk()
                ? `原件 ${assetOf()}，由宿主授权后查看，不自动播放。`
                : '原件未授权或标识无效，仅保留文字记录。')),
        ],
        transcript.length
          ? h('details', { class: 'g-media-transcript', open: failed.value || undefined }, [
              h('summary', '文字记录'),
              h('ol', transcript.map(line => h('li', line))),
            ])
          : null,
      ]);
    };
  },
});

/** 无状态入口（shared render 用）：无宿主时就是纯声明+文字记录，与旧行为一致。 */
export function renderMedia(p: Record<string, any>, host?: MediaHost): VNodeChild {
  return h(HostMediaPlayer, {
    label: str(p.label) || undefined, kind: str(p.kind) || undefined,
    asset: str(p.asset) || undefined, alt: str(p.alt) || undefined,
    transcript: Array.isArray(p.transcript) ? p.transcript : undefined,
    score: Array.isArray(p.score) ? p.score : undefined, host,
  });
}
