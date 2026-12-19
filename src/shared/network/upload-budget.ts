export const DEFAULT_MIN_UPLOAD_MBPS = 0.8;
export const LARGE_GENERATION_SEND_BYTES = 4 * 1024 * 1024;
export const MEBIBYTE = 1024 * 1024;

/** Estimates extra upload time. Observed throughput may extend this allowance only. */
export function calculateUploadAllowanceMs(
  bytes: number,
  minUploadMbps: number,
  observedBytesPerSecond?: number,
): number {
  if (bytes < LARGE_GENERATION_SEND_BYTES) {
    return 0;
  }
  const declaredRate = minUploadMbps * 125_000;
  const rate = Math.min(declaredRate, observedBytesPerSecond ?? Infinity);
  return Math.ceil((bytes / rate) * 1.4) * 1000;
}
