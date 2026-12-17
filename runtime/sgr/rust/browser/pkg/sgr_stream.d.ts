/* tslint:disable */
/* eslint-disable */

export class Bridge {
    free(): void;
    [Symbol.dispose](): void;
    ack(epoch: bigint, seq: bigint): void;
    append(g: bigint, seq: bigint, id: number, text: string): string;
    begin(reads: Uint32Array | number[], grants: Uint32Array | number[]): bigint;
    cancel(g: bigint): string;
    close(g: bigint, seq: bigint, id: number): string;
    edit(id: number, version: bigint, v: boolean): string;
    feedback(elapsed_us: number, input_pending: boolean, saturated: boolean): void;
    finish(g: bigint, seq: bigint): string;
    /**
     * One complete model record, with the original public JSON response.
     */
    model_record(g: bigint, record: string): string;
    /**
     * Bounded ordered batch. Prefix commits are explicit, not atomic across records.
     * A failed or pressured record is not counted; retry only the suffix on pressure.
     */
    model_records(g: bigint, records: string): string;
    mount(g: bigint, seq: bigint, id: number, parent: number, name: string, field: number, label: string): string;
    /**
     * The host owns initial field values. Model must not call this method.
     */
    constructor(epoch: bigint, fields: Uint32Array | number[], values: Uint8Array | number[]);
    /**
     * Exact capability profile of this adapter, not the full Rust core.
     */
    profile(): string;
    pull(epoch: bigint, after: bigint): string;
}

/**
 * Presentation geometry only. The host must not pass model-supplied dimensions.
 */
export class HistoryGeometry {
    free(): void;
    [Symbol.dispose](): void;
    anchor(y: bigint): Uint32Array;
    height(i: number): number;
    len(): number;
    locate(y: bigint): number;
    measure(i: number, h: number): void;
    constructor();
    prefix(n: number): bigint;
    push(h: number): number;
    restore(i: number, offset: number): bigint;
    total(): bigint;
    window(y: bigint, v: bigint, o: bigint): Uint32Array;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_bridge_free: (a: number, b: number) => void;
    readonly __wbg_historygeometry_free: (a: number, b: number) => void;
    readonly bridge_ack: (a: number, b: bigint, c: bigint) => [number, number];
    readonly bridge_append: (a: number, b: bigint, c: bigint, d: number, e: number, f: number) => [number, number];
    readonly bridge_begin: (a: number, b: number, c: number, d: number, e: number) => [bigint, number, number];
    readonly bridge_cancel: (a: number, b: bigint) => [number, number];
    readonly bridge_close: (a: number, b: bigint, c: bigint, d: number) => [number, number];
    readonly bridge_edit: (a: number, b: number, c: bigint, d: number) => [number, number];
    readonly bridge_feedback: (a: number, b: number, c: number, d: number) => void;
    readonly bridge_finish: (a: number, b: bigint, c: bigint) => [number, number];
    readonly bridge_model_record: (a: number, b: bigint, c: number, d: number) => [number, number, number, number];
    readonly bridge_model_records: (a: number, b: bigint, c: number, d: number) => [number, number, number, number];
    readonly bridge_mount: (a: number, b: bigint, c: bigint, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => [number, number, number, number];
    readonly bridge_new: (a: bigint, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly bridge_profile: (a: number) => [number, number];
    readonly bridge_pull: (a: number, b: bigint, c: bigint) => [number, number, number, number];
    readonly historygeometry_anchor: (a: number, b: bigint) => [number, number];
    readonly historygeometry_height: (a: number, b: number) => [number, number, number];
    readonly historygeometry_len: (a: number) => number;
    readonly historygeometry_locate: (a: number, b: bigint) => number;
    readonly historygeometry_measure: (a: number, b: number, c: number) => [number, number];
    readonly historygeometry_new: () => number;
    readonly historygeometry_prefix: (a: number, b: number) => bigint;
    readonly historygeometry_push: (a: number, b: number) => [number, number, number];
    readonly historygeometry_restore: (a: number, b: number, c: number) => [bigint, number, number];
    readonly historygeometry_total: (a: number) => bigint;
    readonly historygeometry_window: (a: number, b: bigint, c: bigint, d: bigint) => [number, number];
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
