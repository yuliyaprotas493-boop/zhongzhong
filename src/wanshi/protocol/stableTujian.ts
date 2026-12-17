import {indexSnapshot} from './tujianScan'
import { computed } from 'vue';
import type { TujianRegistry } from '../core/tujian';

/** Share a content-addressed snapshot across renderers, including after state replacement. */
export function stableTujian(getRegistry: () => TujianRegistry | undefined) {
  let previousJson: string | undefined;
  let snapshot: TujianRegistry | undefined;
  return computed(() => {
    const json = JSON.stringify(getRegistry());
    if (json !== previousJson) {
      previousJson = json;
      snapshot = json === undefined ? undefined : indexSnapshot(JSON.parse(json) as TujianRegistry);
    }
    return snapshot;
  });
}
