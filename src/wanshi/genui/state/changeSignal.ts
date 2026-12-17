/** S03: local state is encapsulated; notify its snapshot consumers after a
 * successful value write/reset. Subscriptions are runtime-owned, never saved. */
export function createSnapshotSignal() {
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    changed(): void {
      for (const listener of listeners) listener();
    },
  };
}
