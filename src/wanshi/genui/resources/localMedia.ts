import type { MediaHost } from '../primitives/media';
import type { AssetRecord } from './index';
import { MODEL_SCORE } from '../schema/shortScore';
import { renderShortScoreWav } from './shortScoreWav';

export const LOCAL_AUDIO = 'local-audio';
export const LOCAL_VIDEO = 'local-video';
const FILE_LIMIT = 32 * 1024 * 1024;
const TOTAL_LIMIT = FILE_LIMIT * 2;
const ALLOWED = {
  audio: new Set(['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/aac', 'audio/webm', 'audio/flac', 'audio/x-flac']),
  video: new Set(['video/mp4', 'video/webm', 'video/ogg']),
} as const;
type Kind = keyof typeof ALLOWED;
export type LocalMediaLease = { src: string; release: () => void };

export function createLocalMediaPool(narrating: () => boolean = () => false) {
  let bytes = 0;
  function host(active: () => boolean): MediaHost {
    const kindFor = (id: string | undefined) => id === LOCAL_AUDIO ? 'audio' as const : id === LOCAL_VIDEO ? 'video' as const : undefined;
    const scoreAllowed = () => active() && !narrating();
    return {
      lookup(id): AssetRecord | undefined {
        const kind = id === MODEL_SCORE ? 'audio' : kindFor(id);
        if (!kind || !active()) return;
        return {
          assetId: id, type: kind, source: id === MODEL_SCORE ? 'model-authored-score' : 'player-file-picker',
          description: id === MODEL_SCORE ? '合成短音轨' : kind === 'audio' ? '本地音频' : '本地视频', tags: [],
          variants: [], license: '', contentHash: '', createdAt: '', version: 1, status: 'local-only',
        };
      },
      resolve: () => undefined, // Only a file passed back by the explicit picker grants access.
      canInteract: (action, id) => action === 'play' && (id === MODEL_SCORE ? scoreAllowed() : !!kindFor(id) && active()),
      local: {
        available: active,
        scoreAvailable: scoreAllowed,
        async acquireScore(value, signal) {
          if (!scoreAllowed() || signal?.aborted) return;
          const wav = await renderShortScoreWav(value, signal);
          if (!wav || signal?.aborted || !scoreAllowed()) return;
          const src=URL.createObjectURL(new Blob([wav],{type:'audio/wav'}));
          let released=false;
          return {src,release(){if(!released){released=true;URL.revokeObjectURL(src);}}};
        },
        accept(id) {
          const kind = kindFor(id);
          return kind && active() ? [...ALLOWED[kind]].join(',') : undefined;
        },
        acquire(id, file) {
          const kind = kindFor(id);
          if (!active() || !kind || !ALLOWED[kind].has(file.type.toLowerCase()) ||
              file.size <= 0 || file.size > FILE_LIMIT || bytes + file.size > TOTAL_LIMIT) return;
          const src = URL.createObjectURL(file);
          bytes += file.size;
          let released = false;
          return {
            src, release() {
              if (released) return;
              released = true;
              bytes -= file.size;
              URL.revokeObjectURL(src);
            },
          };
        },
      },
    };
  }
  return { host };
}
