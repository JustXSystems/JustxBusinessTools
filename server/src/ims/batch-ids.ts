/** Deduplicate and cap batch id lists (print pack / IRP push). */
export function capBatchIds(ids: ReadonlyArray<string>, max: number): string[] {
  const limit = Math.max(1, Math.min(200, Math.trunc(Number(max) || 25)));
  return [...new Set(ids.filter(Boolean))].slice(0, limit);
}
