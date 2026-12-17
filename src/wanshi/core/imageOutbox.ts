// 生图提交后 outbox（C14，2026-12-11；C14-outbox-2 收口，2026-12-11）：已提交的
// imagePrompt 触发一次出图请求。
// 背景（W-C1-W2C-B）：tj_generate_image 只把 imagePrompt 写进批，工具调用里不再发网络
// 请求；出图请求的唯一触发源是已提交的 imagePrompt。本文件是提交后唯一发出方。
// 只做生图这一件事，不是通用任务队列：扫描 → 每条目最多发一次 → 图落袋进 entry.image。
// 收口（C14-outbox-2）：
//   · 发请求与落图只有一份实现——直接调 toolRegistry 导出的 requestEntryImage，
//     本文件不再自含 fetch 形状、回包解析与落图实现；改请求形状只改 requestEntryImage 一处；
//   · 逐条目去重并进 imageJobs——在途判断读导出的 hasPendingEntryImage(state, name)，
//     与 requestEntryImage 共用同一张去重账本；本文件只留失败重试计数（内存，不进存档）；
//   · 档位随批走——tjGenerateImage 已把模型点的 model_choice 记进 entry.imageModelChoice，
//     outbox 按批里的档位发请求（“次要”传 secondary=true）；未配 model2 时
//     requestEntryImage 在发送端回落主要；旧档无该字段按主要处理。
//   · 在途总闸（主角画像在飞时本轮整体跳过）与主角跳过、重试上限 3 次、内存台账均不动。
import { toRaw } from 'vue';
import type { GameState } from '../types';
import { hasPendingEntryImage, hasPendingTurnImages, readImageCfg, requestEntryImage } from './kernel/toolRegistry';
import { protagonistEntry } from './imageEligibility';
import { autoImageEnabled } from './autoImage';

/** 失败重试上限（写死，记在内存里，不进存档）。 */
const MAX_IMAGE_OUTBOX_ATTEMPTS = 3;

interface OutboxRecord {
  prompt: string;
  attempts: number;
}

/** 失败重试计数台账：raw state → 条目名 → 记录。内存-only，刷新即忘。去重本身在 imageJobs 里。 */
const outboxLedger = new WeakMap<object, Map<string, OutboxRecord>>();

export interface ImageOutboxResult {
  /** 本轮新发出的条目名。 */
  requested: string[];
  /** 本轮发出后失败（接口不通、非 200、空图）的条目名；imagePrompt 还在，下轮可重试。 */
  failed: string[];
}

/**
 * 扫描已提交状态，把有 imagePrompt、无图、在架的条目各发一次生图请求。
 * 没配画图接口 / 有在途生图任务时一律不发；失败只记不抛，永不 reject。
 * 调用点：App.vue 本轮存盘后（state.value = candidate 之后）。
 */
export function flushImageOutbox(state: GameState): Promise<ImageOutboxResult> {
  const result: ImageOutboxResult = { requested: [], failed: [] };
  // 自动生图默认关：关时不扫描、不发请求；imagePrompt 留在存档里，打开后下轮再发。
  if (!autoImageEnabled.value) return Promise.resolve(result);
  const cfg = readImageCfg();
  if (!cfg) return Promise.resolve(result);
  // 在途总闸：imageJobs 里已有生图任务在跑时，本轮跳过，等下次扫描。
  if (hasPendingTurnImages(state)) return Promise.resolve(result);
  const raw = toRaw(state);
  let ledger = outboxLedger.get(raw);
  if (!ledger) outboxLedger.set(raw, ledger = new Map());
  const protagonist = protagonistEntry(state);
  const jobs: Array<Promise<void>> = [];
  for (const entry of Object.values(state.tujian?.entries ?? {})) {
    const prompt = entry.imagePrompt;
    if (typeof prompt !== 'string' || !prompt.trim() || entry.image || entry.archived) continue;
    if (protagonist && protagonist === entry) continue;
    const name = entry.name;
    let record = ledger.get(name);
    if (!record || record.prompt !== prompt) {
      record = { prompt, attempts: 0 };
      ledger.set(name, record);
    }
    if (record.attempts >= MAX_IMAGE_OUTBOX_ATTEMPTS) continue;
    // 逐条目去重（共用 imageJobs）：该条目已有在途任务时不重发，等它落袋。
    if (hasPendingEntryImage(state, name)) continue;
    const rec = record;
    rec.attempts++;
    result.requested.push(name);
    // 档位随批走：批里记“次要”就走次要模型；未配 model2 时 requestEntryImage 回落主要；
    // 旧档无 imageModelChoice 字段时按主要处理。图由 requestEntryImage 落袋。
    const secondary = entry.imageModelChoice === '次要';
    jobs.push(requestEntryImage(state, cfg, name, prompt, secondary).then(image => {
      if (typeof image !== 'string' || !image) result.failed.push(name);
    }));
  }
  if (!jobs.length) return Promise.resolve(result);
  return Promise.all(jobs).then(() => result);
}
