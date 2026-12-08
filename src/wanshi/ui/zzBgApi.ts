import type { Background } from './paperScene';

/* window.__zzBg / __zzTypo 的类型安全调用口（实现在 ./zzExt.ts，原样移植自合作方外挂模块）。
   zzExt.ts 本身用 @ts-nocheck 跳过检查，这里只给调用方（App.vue、SettingsPage.vue）定类型。 */
export interface ZzBgApi {
  ready: Promise<unknown>;
  ingest(file: File): Promise<{ image: string; assetId?: string }>;
  toStored(e: Background): Background;
  gc(): void;
  notify(): void;
  info(): Promise<{
    ref: { mode?: string; assetId?: string; image?: string; blur?: number } | null;
    meta: { type?: string; w?: number; h?: number; bytes?: number } | null;
    idb: boolean;
    lsBytes: number;
    usage?: number;
    quota?: number;
    persisted?: boolean;
  }>;
  lastMigration?: { ok: boolean; id?: string; fromChars?: number; toBytes?: number; type?: string; error?: string };
}

declare global {
  interface Window {
    __zzBg?: ZzBgApi;
    __zzTypo?: {
      get(): unknown;
      presets: { id: string; name: string }[];
      choose(id: string): void;
      set(k: string, v: unknown): void;
      open(): void;
      close(): void;
    };
  }
}
