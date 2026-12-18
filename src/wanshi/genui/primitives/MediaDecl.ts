import { defineComponent, h } from 'vue';
import { HostMediaPlayer } from './mediaPlayer';
import type { MediaHost } from './media';
import './primitives.css';

// H h-media：模型只声明（kind/asset id/alt/transcript），播放归宿主。
// 宿主经 renderer runtime.mediaHost 注入（attrs 通道，与 Image 的 trustedAssets 同路）；
// 无宿主或未授权时只有声明与文字记录，禁自动播放、手势才播、失败降级都在播放器内。
export default defineComponent({
  name: 'GenuiMedia',
  inheritAttrs: false,
  props: {
    label: { type: String, required: false, default: undefined },
    kind: { type: String, required: true },
    asset: { type: String, required: true },
    alt: { type: String, required: true },
    transcript: { type: Array, required: false, default: undefined },
    score: { type: Array, required: false, default: undefined },
  },
  setup(p, { attrs }) {
    return () => h(HostMediaPlayer, {
      label: p.label, kind: p.kind, asset: p.asset, alt: p.alt,
      transcript: p.transcript as string[] | undefined,
      score: p.score,
      host: attrs.mediaHost as MediaHost | undefined,
      layoutProfile: attrs.layoutProfile, layoutChildBasis: attrs.layoutChildBasis,
    });
  },
});
