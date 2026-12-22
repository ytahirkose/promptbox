/** Options for {@link normalizeLimit}. */
export interface NormalizeLimitOptions {
  /** Accept `Infinity` as "unbounded" (default: `false` → falls back to the default). */
  allowInfinity?: boolean;
  /** Smallest accepted value (default: `0`). Smaller values fall back to the default. */
  min?: number;
}

/**
 * Normalise a numeric option: non-numbers, `NaN`, values below `min` and
 * (unless `allowInfinity`) `Infinity` fall back to `fallback`. Finite values are
 * floored. Shared by every numeric option so a bad value never disables a cap.
 *
 * @internal
 */
export function normalizeLimit(
  value: number | undefined,
  fallback: number,
  options: NormalizeLimitOptions = {},
): number {
  if (typeof value !== "number" || Number.isNaN(value)) return fallback;
  if (value === Number.POSITIVE_INFINITY) return options.allowInfinity ? value : fallback;
  if (!Number.isFinite(value)) return fallback;
  const floored = Math.floor(value);
  return floored < (options.min ?? 0) ? fallback : floored;
}
