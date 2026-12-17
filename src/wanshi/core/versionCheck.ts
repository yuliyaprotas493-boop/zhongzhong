const STORAGE_KEY = "wanshi.version-notice.dismissed.v1";

function loadDismissed(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : []);
  } catch { return new Set(); }
}
function saveDismissed(dismissed: Set<string>) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...dismissed].slice(-20))); } catch { /* private mode */ }
}

/** Dismissed / refresh-attempted builds persist across reloads. Without this,
 * a stale version.json (deploy missed it, CDN lag) makes the notice loop:
 * refresh still loads a page whose buildId differs from version.json. */
export function createVersionCheck(currentBuildId: string) {
  const dismissed = loadDismissed();
  return {
    shouldNotify(buildId: unknown): buildId is string {
      return typeof buildId === "string" && buildId.length > 0 &&
        currentBuildId.length > 0 && buildId !== currentBuildId && !dismissed.has(buildId);
    },
    dismiss(buildId: string) { for (const id of loadDismissed()) dismissed.add(id); dismissed.add(buildId); saveDismissed(dismissed); },
    async check(url: string, fetcher: typeof fetch = fetch): Promise<string | null> {
      if (!currentBuildId) return null;
      try {
        const target = new URL(url, document.baseURI);
        target.searchParams.set("_", `${Date.now()}-${Math.random()}`);
        const response = await fetcher(target.href, { cache: "no-store", signal: AbortSignal.timeout(8000) });
        if (!response.ok) return null;
        const data: unknown = await response.json();
        const id = data && typeof data === "object" && "buildId" in data ? data.buildId : null;
        return this.shouldNotify(id) ? id : null;
      } catch {
        return null;
      }
    },
  };
}

/** GitHub Pages serves index.html with Cache-Control: max-age=600, so a plain
 * location.reload() can re-serve the cached old page and the notice loops.
 * Navigating to a URL carrying the new build id bypasses that cache entry. */
export function freshReloadUrl(currentHref: string, newBuildId: string): string {
  const url = new URL(currentHref);
  url.searchParams.set("_v", newBuildId || `${Date.now()}`);
  return url.href;
}
