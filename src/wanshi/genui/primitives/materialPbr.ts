// PBR 贴图懒加载：默认关。关时零网络、零贴图，材质全走 materialPresets 参数渲染。
// 开时也只按单个材质 ID 按需拉取（绝不整包下发 65 种纹理族），LRU 缓存、离开可释放。
// 贴图只来自 CC0 四家（清点 work/material-resources-20261211.md §1 逐源核官方页）：
// Poly Haven / ambientCG / 3DTextures.me / cgbookcase，商用/再分发/无需署名；
// EPFL RGL（CC0）只作 BRDF 参数校准不供贴图；MERL 仅研究/学术，禁止进产品，不在此列。
// 清单默认空：具体资产 ID/URL 必须逐个登记核实后 register，不猜、不编造下载地址；
// 无清单条目时 load 返回 unavailable，渲染继续用参数近似，不报错、不阻塞。
import { resolveMaterialPreset } from './materialPresets';

export type MaterialPbrProvider = 'polyhaven' | 'ambientcg' | '3dtextures' | 'cgbookcase';

export interface MaterialPbrSource {
  provider: MaterialPbrProvider;
  name: string;
  license: 'CC0';
  /** 许可证核实出处（清点报告 §1），不是资产下载地址。 */
  licenseUrl: string;
  /** 适合族（清点报告 §1）。 */
  families: readonly string[];
}

export const MATERIAL_PBR_SOURCES: readonly MaterialPbrSource[] = [
  { provider: 'polyhaven', name: 'Poly Haven', license: 'CC0', licenseUrl: 'https://polyhaven.com/license', families: ['wood', 'stone', 'textile', 'metal'] },
  { provider: 'ambientcg', name: 'ambientCG', license: 'CC0', licenseUrl: 'https://docs.ambientcg.com/license', families: ['wood', 'stone', 'textile', 'leather'] },
  { provider: '3dtextures', name: '3DTextures.me', license: 'CC0', licenseUrl: 'https://3dtextures.me/about/', families: ['stone', 'wood', 'textile'] },
  { provider: 'cgbookcase', name: 'cgbookcase', license: 'CC0', licenseUrl: 'https://www.cgbookcase.com/textures', families: ['wood', 'stone', 'textile'] },
];

/** 一条已核实登记的贴图资产。maps 为官方下载/API 给出的 https 地址，逐个登记。 */
export interface MaterialPbrEntry {
  refId: string;
  provider: MaterialPbrProvider;
  /** 来源站资产 ID，登记时照抄官方页，不编造。 */
  assetId: string;
  maps: { baseColor: string; normal?: string; roughness?: string; orm?: string };
  /** 目标分辨率档；手机默认 512，展态才 1024（清点 §4 预算）。 */
  size?: 512 | 1024;
}

export type MaterialPbrLoadResult =
  | { status: 'disabled'; refId: string }
  | { status: 'parametric'; refId: string }
  | { status: 'unavailable'; refId: string }
  | { status: 'loaded'; refId: string; entry: MaterialPbrEntry; blobs: Readonly<Record<string, Blob>> }
  | { status: 'failed'; refId: string; error: string };

export type MaterialPbrFetcher = (url: string) => Promise<Blob>;

export interface MaterialPbrLoaderOptions {
  /** 默认 false：不开启就永不发请求。开启是宿主/玩家显式选择，不由模型决定。 */
  enabled?: boolean;
  /** 注入的取图函数；未注入时用全局 fetch（同样只在 enabled 且显式 load 时调用）。 */
  fetcher?: MaterialPbrFetcher;
  /** LRU 上限（材质种数），默认 8；单种峰值 3 张 1K≈12MB 显存口径见清点 §4。 */
  maxEntries?: number;
  entries?: readonly MaterialPbrEntry[];
}

const PROVIDERS = new Set<string>(MATERIAL_PBR_SOURCES.map(s => s.provider));

function validEntry(e: MaterialPbrEntry): boolean {
  if (!e || !PROVIDERS.has(e.provider) || !e.assetId?.trim()) return false;
  const preset = resolveMaterialPreset(e.refId);
  if (!preset || preset.pbrTier !== 'texture') return false;
  const urls = Object.values(e.maps ?? {}).filter(Boolean) as string[];
  return urls.length > 0 && urls.every(u => u.startsWith('https://'));
}

export interface MaterialPbrLoader {
  readonly enabled: boolean;
  register(entry: MaterialPbrEntry): boolean;
  has(refId: string): boolean;
  load(refId: string): Promise<MaterialPbrLoadResult>;
  release(refId: string): void;
  clear(): void;
  stats(): { enabled: boolean; registered: number; cached: number; fetches: number };
}

export function createMaterialPbrLoader(options: MaterialPbrLoaderOptions = {}): MaterialPbrLoader {
  const enabled = options.enabled === true;
  const maxEntries = Math.max(1, Math.trunc(options.maxEntries ?? 8));
  const fetcher: MaterialPbrFetcher = options.fetcher
    ?? (async url => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.blob();
    });
  const registry = new Map<string, MaterialPbrEntry>();
  const cache = new Map<string, MaterialPbrLoadResult & { status: 'loaded' }>();
  const inflight = new Map<string, Promise<MaterialPbrLoadResult>>();
  let fetches = 0;

  const register = (entry: MaterialPbrEntry): boolean => {
    if (!validEntry(entry)) return false;
    registry.set(resolveMaterialPreset(entry.refId)!.refId, entry);
    return true;
  };
  for (const e of options.entries ?? []) register(e);

  const load = async (refId: string): Promise<MaterialPbrLoadResult> => {
    const preset = resolveMaterialPreset(refId);
    const id = preset?.refId ?? refId;
    if (!enabled) return { status: 'disabled', refId: id };
    if (!preset || preset.pbrTier !== 'texture') return { status: 'parametric', refId: id };
    const hit = cache.get(id);
    if (hit) { cache.delete(id); cache.set(id, hit); return hit; } // LRU 触摸
    const entry = registry.get(id);
    if (!entry) return { status: 'unavailable', refId: id };
    const pending = inflight.get(id);
    if (pending) return pending;
    const task = (async (): Promise<MaterialPbrLoadResult> => {
      try {
        const blobs: Record<string, Blob> = {};
        for (const [kind, url] of Object.entries(entry.maps)) {
          if (!url) continue;
          fetches += 1;
          blobs[kind] = await fetcher(url);
        }
        const loaded = { status: 'loaded' as const, refId: id, entry, blobs };
        cache.set(id, loaded);
        while (cache.size > maxEntries) cache.delete(cache.keys().next().value as string);
        return loaded;
      } catch (err) {
        return { status: 'failed', refId: id, error: err instanceof Error ? err.message : String(err) };
      } finally {
        inflight.delete(id);
      }
    })();
    inflight.set(id, task);
    return task;
  };

  return {
    enabled,
    register,
    has: refId => {
      const preset = resolveMaterialPreset(refId);
      return !!preset && registry.has(preset.refId);
    },
    load,
    release: refId => { const p = resolveMaterialPreset(refId); cache.delete(p?.refId ?? refId); },
    clear: () => cache.clear(),
    stats: () => ({ enabled, registered: registry.size, cached: cache.size, fetches }),
  };
}

/** 全局默认实例：关。宿主显式开启时另建 loader，不改这个默认。 */
export const defaultMaterialPbrLoader: MaterialPbrLoader = createMaterialPbrLoader();
