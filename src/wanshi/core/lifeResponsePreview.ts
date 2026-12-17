// Display-only prose from an interrupted life request. Its authoritative
// claimed/settled state belongs exclusively to the saved action receipt.
const PREFIX = 'wanshi.life-response-preview.v1:';
const MAX = 16384;
type Preview = { id: string; text: string; clipped: boolean };
const key = (slot: string) => PREFIX + encodeURIComponent(slot);
const validId = (id: unknown): id is string => typeof id === 'string' && /^life-[a-f0-9]{16}$/.test(id);

export function readLifeResponsePreview(slot: string, id: string): Preview | undefined {
  if (!slot || !validId(id)) return;
  try {
    const raw = sessionStorage.getItem(key(slot));
    if (!raw || raw.length > MAX * 6 + 128) return;
    const r = JSON.parse(raw) as Partial<Preview> | null;
    if (!r || r.id !== id || typeof r.text !== 'string' || !r.text.trim() ||
        r.text.length > MAX || typeof r.clipped !== 'boolean') return;
    return { id, text: r.text, clipped: r.clipped };
  } catch { /* a blocked or corrupt preview cannot affect the action */ }
}

export function saveLifeResponsePreview(slot: string, id: string, prose: string) {
  if (!slot || !validId(id)) return;
  const clean = prose.trim();
  if (!clean) return;
  const text = clean.slice(0, MAX).replace(/[\uD800-\uDBFF]$/, '');
  const clipped = clean.length > MAX;
  try {
    const old = readLifeResponsePreview(slot, id);
    // Visibility change and pagehide can both fire; do not duplicate writes.
    if (old?.text === text && old.clipped === clipped) return;
    sessionStorage.setItem(key(slot), JSON.stringify({ id, text, clipped }));
  } catch { /* the journal itself already reached its durable claim */ }
}

export function clearLifeResponsePreview(slot: string, id: string) {
  try { if (readLifeResponsePreview(slot, id)) sessionStorage.removeItem(key(slot)); }
  catch { /* a preview is never authority */ }
}

