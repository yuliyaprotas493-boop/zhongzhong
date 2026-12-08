import { COMPACTION_THRESHOLD_KEY } from '../text/storageKeys';
import { COMPACTION_THRESHOLD_RATIO } from './kernel/compaction';

export type CompactionThreshold = 0.6 | 0.8 | 0.95;

export function getCompactionThreshold(): CompactionThreshold {
  try {
    const value = localStorage.getItem(COMPACTION_THRESHOLD_KEY);
    if (value === '0.6') return 0.6;
    if (value === '0.95') return 0.95;
  } catch { /* storage unavailable: keep the original default */ }
  return COMPACTION_THRESHOLD_RATIO;
}

export function setCompactionThreshold(value: CompactionThreshold): boolean {
  try { localStorage.setItem(COMPACTION_THRESHOLD_KEY, String(value)); return true; }
  catch { return false; }
}
