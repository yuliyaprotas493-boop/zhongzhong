// A process-local route generation cannot be restored by selecting A -> B -> A.
// The snapshot remains a second guard for direct edits outside the settings API.
let generation = Symbol('api route');
export function invalidateApiRoute(): void { generation = Symbol('api route'); }
export function captureApiRoute(identity: () => string): () => boolean {
  const captured = generation;
  const snapshot = identity();
  return () => captured === generation && snapshot === identity();
}
