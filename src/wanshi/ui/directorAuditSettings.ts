import { DIRECTOR_AUDIT_MODE_KEY } from '../text/storageKeys';

export type DirectorAuditMode = 'observe' | 'off';

export function readDirectorAuditMode(storage?: Pick<Storage, 'getItem'>): DirectorAuditMode {
  try {
    return (storage ?? localStorage).getItem(DIRECTOR_AUDIT_MODE_KEY) === 'off' ? 'off' : 'observe';
  } catch {
    return 'observe';
  }
}

export function writeDirectorAuditMode(mode: DirectorAuditMode, storage?: Pick<Storage, 'setItem'>): boolean {
  try {
    (storage ?? localStorage).setItem(DIRECTOR_AUDIT_MODE_KEY, mode);
    return true;
  } catch {
    return false;
  }
}
