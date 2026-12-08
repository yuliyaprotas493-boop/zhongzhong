import { readonly, ref } from 'vue';
import { REGISTRATION_NOTICES_KEY } from '../text/storageKeys';

function readEnabled() {
  try { return localStorage.getItem(REGISTRATION_NOTICES_KEY) !== '0'; } catch { return true; }
}

const enabled = ref(readEnabled());
export const registrationNoticesEnabled = readonly(enabled);

export function toggleRegistrationNotices() {
  enabled.value = !enabled.value;
  try { localStorage.setItem(REGISTRATION_NOTICES_KEY, enabled.value ? '1' : '0'); } catch {}
}
