/** State updater that clears a Map but keeps the old one when it is already empty (no re-render). */
export function keepEmptyMap<K, V>(prev: Map<K, V>): Map<K, V> {
  return prev.size === 0 ? prev : new Map<K, V>();
}
