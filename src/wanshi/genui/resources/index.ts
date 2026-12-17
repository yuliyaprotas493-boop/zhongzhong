export type AssetRecord = { assetId: string; type: string; source: string; entityId?: string; description: string; tags: string[]; width?: number; height?: number; aspectRatio?: number; variants: { key: string; width?: number }[]; license: string; contentHash: string; createdAt: string; worldTime?: string; version: number; status: string };
export const validAssetId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id);
export class AssetRegistry {
 private records = new Map<string, AssetRecord>();
 constructor(private authorize: (record: AssetRecord) => boolean) {}
 register(record: AssetRecord) { if (!validAssetId(record.assetId) || !Number.isSafeInteger(record.version) || record.version < 1) throw new Error('Invalid asset identity'); const key = `${record.assetId}:${record.version}`; if (this.records.has(key)) throw new Error('Asset version already registered'); this.records.set(key, structuredClone(record)); }
 get(id: unknown, version?: number): AssetRecord | undefined { if (!validAssetId(id)) return; const records = [...this.records.values()].filter(r => r.assetId === id && (version === undefined || r.version === version)).sort ( (a,b) => b.version-a.version); const record = records[0]; return record && this.authorize(structuredClone(record)) ? structuredClone(record) : undefined; }
 list(): AssetRecord[] { return [...this.records.values()].filter(r => this.authorize(structuredClone(r))).map(r => structuredClone(r)); }
}
export type TaskState = 'Pending'|'Searching'|'Generating'|'PreviewReady'|'Ready'|'HDReady'|'Failed'|'Cancelled';
const ranks: Partial<Record<TaskState, number>> = { Pending: 0, Searching: 1, Generating: 2, PreviewReady: 3, Ready: 4, HDReady: 5 };
export class MediaTask {
 state: TaskState = 'Pending'; hdError = false;
 constructor(public readonly taskId: string, public readonly version: number) {}
 transition(taskId: string, version: number, next: TaskState): boolean { if (taskId !== this.taskId || version !== this.version || this.state === 'Failed' || this.state === 'Cancelled' || this.state === 'HDReady') return false; if (next === 'Failed' && this.state === 'Ready') { this.hdError = true; return true; } if (next === 'Failed' || next === 'Cancelled') { this.state = next; return true; } if ((ranks[next] ?? -1) <= (ranks[this.state] ?? 99)) return false; this.state = next; return true; }
 retry(taskId: string, version: number) { if (taskId === this.taskId || !['Failed','Cancelled'].includes(this.state)) throw new Error('Invalid retry'); return new MediaTask(taskId, version); }
}
export type Priority = 0|1|2|3|4|5;
type Job = { priority: Priority; run: (signal: AbortSignal) => Promise<unknown>; controller: AbortController; reject: (reason: unknown) => void; resolve: (value: unknown) => void; started: boolean };
export class MediaScheduler {
 private queue: Job[] = []; private running = 0;
 constructor(private concurrency = 2) { if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('Invalid concurrency'); }
 schedule<T>(priority: Priority, run: (signal: AbortSignal) => Promise<T>) { const controller = new AbortController(); let job: Job; const promise = new Promise<T>((resolve,reject) => { job = {priority,run,controller,resolve: resolve as (value: unknown) => void,reject,started:false}; this.queue.push(job); this.queue.sort((a,b) => a.priority-b.priority); queueMicrotask(() => this.pump()); }); return { promise, cancel: () => { controller.abort(); if (!job.started) { this.queue = this.queue.filter(j => j !== job); job.reject(new Error('Cancelled')); } } }; }
 private pump() { while (this.running < this.concurrency && this.queue.length) { const job = this.queue.shift()!; job.started = true; this.running++; Promise.resolve().then(() => job.run(job.controller.signal)).then(job.resolve,job.reject).finally(() => { this.running--; this.pump(); }); } }
}
export class SharedRequests<T> {
 private entries = new Map<string, { count: number; controller: AbortController; promise: Promise<T> }>();
 subscribe(key: string, load: (signal: AbortSignal) => Promise<T>) { let entry = this.entries.get(key); if (!entry) { const controller = new AbortController(); const promise = Promise.resolve().then(() => load(controller.signal)); entry = {count:0,controller,promise}; this.entries.set(key,entry); const current = entry; void promise.finally(() => { if (this.entries.get(key) === current) this.entries.delete(key); }).catch(() => {}); } entry.count++; const current = entry; let released = false; return {promise: current.promise, release: () => { if (released) return; released = true; if (--current.count === 0 && this.entries.get(key) === current) { this.entries.delete(key); current.controller.abort(); } }}; }
}
export type Identity = { slot: string; branch: string; objectId: string; objectVersion: number; taskId: string; fingerprint: string; idempotencyKey: string };
export function validateCallback(original: Identity, current: Identity & { archived?: boolean }): string | undefined { if (current.archived) return 'archived'; for (const key of ['slot','branch','objectId','objectVersion','taskId','fingerprint','idempotencyKey'] as const) if (original[key] !== current[key]) return key; }
export interface MediaAdapter { capabilities: readonly string[]; generate(request: unknown, signal: AbortSignal): Promise<unknown>; edit?(request: unknown, signal: AbortSignal): Promise<unknown>; cancel?(taskId: string): void }
export interface CommittedOutbox { enqueueCommitted(identity: Identity, work: () => Promise<void>): void; drain(): Promise<void> }
/** Test stub only: caller must establish transaction commit before enqueueing. */
export class MemoryOutbox implements CommittedOutbox { private jobs: (() => Promise<void>)[] = []; enqueueCommitted(_identity: Identity, work: () => Promise<void>) { this.jobs.push(work); } async drain() { while (this.jobs.length) await this.jobs.shift()!(); } }
export type Layout = 'Single'|'Carousel'|'Uniform Grid'|'Masonry'|'Justified'|'Bento'|'Image List'|'Comparison'|'Timeline Gallery';
export function chooseLayout(o: { ratios: (number | undefined)[]; width: number; timeline?: boolean; comparable?: boolean; sequence?: boolean; text?: boolean; primary?: boolean }): Layout {
 const n=o.ratios.length;if(o.timeline)return 'Timeline Gallery';if(n<=1)return 'Single';
 if(o.text)return 'Image List';if(o.sequence)return 'Carousel';
 if(n===2&&o.comparable)return 'Comparison';if(n>=5)return 'Carousel';
 const known=o.ratios.filter((r):r is number=>typeof r==='number'&&Number.isFinite(r)&&r>=.2&&r<=5);
 if(o.width<280||known.length!==n)return n>=3?'Carousel':'Image List';
 if(n===3&&o.primary&&o.width>=480)return 'Bento';
 return Math.max(...known)/Math.min(...known)>1.5?'Justified':'Uniform Grid';
}
export function focusPosition(focus?: {x: number; y: number}) { const clamp = (n: number) => Number.isFinite(n) ? Math.max(0,Math.min(1,n)) : .5; return `${clamp(focus?.x ?? .5)*100}% ${clamp(focus?.y ?? .5)*100}%`; }
