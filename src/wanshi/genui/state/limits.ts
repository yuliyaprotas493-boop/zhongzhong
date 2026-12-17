// Pure shared state-budget constants; usable by prompt supply without loading Vue.
// Backed by openOutputConfig so flipping the single open-output switch retracts all state limits.
import { activeStateLimits } from '../../core/openOutputConfig';

export const MAX_KEYS_PER_ROOM = activeStateLimits().maxKeysPerRoom;
export const MAX_KEYS_PER_FENCE = activeStateLimits().maxKeysPerFence;
export const MAX_INITIAL_BYTES = activeStateLimits().maxInitialBytes;
export { activeStateLimits };
