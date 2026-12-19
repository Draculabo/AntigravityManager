/** Normalize call IDs whose client dropped the separator after the `call` prefix. */
export function normalizeAntigravityToolCallId(id: string): string {
  const trimmed = id.trim();
  if (!trimmed.startsWith('call') || trimmed.startsWith('call_') || trimmed.length <= 4) {
    return id;
  }

  const suffix = trimmed.slice(4);
  const isNumeric = /^\d/u.test(suffix);
  const isHex = suffix.length >= 6 && /^[\da-f]+$/iu.test(suffix);
  return isNumeric || isHex ? `call_${suffix}` : id;
}
