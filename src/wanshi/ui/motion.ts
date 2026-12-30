import { ref } from 'vue'
import type { ProtectedChannel } from '../genui/art-policy/perceptionBridge'

// Global pointerdown DOM scale hijacking has been disabled:
// press feedback is handled cleanly per component role via single-layer CSS
// (tint wash or 1px keycap depression) + optional Touch Light, preventing
// overlapping click effects and inconsistent row-vs-SVG squishing.
export const gestureRevision = ref(0)

export function protectedChannels(): ProtectedChannel[] {
  return []
}

export function mountMotion(): () => void {
  return () => {}
}
