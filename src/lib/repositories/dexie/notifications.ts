/**
 * Car Care — reactive data-change notification bus
 *
 * Repository writes publish here after committing. UI hooks subscribe once via
 * `subscribeDataChanged` (re-exported from `@/lib/repositories`) and refresh
 * without ever importing Dexie.
 */

export type DataChangedListener = () => void;

const listeners = new Set<DataChangedListener>();

/** Subscribes to data changes; returns an unsubscribe function. */
export function subscribeDataChanged(listener: DataChangedListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Notifies all subscribers that persisted data changed. */
export function notifyDataChanged(): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {
      // A misbehaving listener must never break a committed repository write.
    }
  }
}

/** Test helper: removes every registered listener. */
export function resetDataChangedListeners(): void {
  listeners.clear();
}
