export function parseTimestamp(value: string | null | undefined): number | null {
  const milliseconds = value == null ? NaN : Date.parse(value);
  return Number.isFinite(milliseconds) ? milliseconds : null;
}

export function elapsedMilliseconds(
  start: number | null | undefined,
  end: number | null | undefined,
): number | null {
  return start != null && end != null && end >= start ? end - start : null;
}
