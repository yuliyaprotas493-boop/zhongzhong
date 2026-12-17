import type { TransactionResult } from '../../types';
type Success = Extract<TransactionResult, { status: 'committed' | 'duplicate' }>;
type Rejected = Extract<TransactionResult, { status: 'rejected' }>;
/** Call only after the transaction commits; this function performs no commit. */
export function committedResult(value: Omit<Success, 'status'>): Success { return { ...value, status: 'committed' }; }
/** Call only after verifying the same idempotency key and canonical content. */
export function duplicateResult(original: Success): Success { return { ...original, status: 'duplicate' }; }
export function rejectedResult(value: Omit<Rejected, 'status'>): Rejected { return { ...value, status: 'rejected' }; }
/** Preserve old persistence terminology: no inference of a transaction commit. */
export function reportLegacySave(status: 'saved' | 'conflict' | 'failed'): { legacyStatus: typeof status } { return { legacyStatus: status }; }
