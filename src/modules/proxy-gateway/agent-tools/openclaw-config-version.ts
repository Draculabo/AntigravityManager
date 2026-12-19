export function openClawConfigVersion(version: string | null | undefined): 'v1' | 'v2' {
  const match = /^(\d{1,4})\.(\d{1,4})(?:\.(\d{1,4}))?(?:\.\d{1,4})?(?:-[\w.]+)?$/.exec(
    version ?? '',
  );
  if (!match) {
    return 'v2';
  }

  const major = Number(match[1]);
  const minor = Number(match[2] ?? 0);
  const patch = Number(match[3] ?? 0);
  if (major < 1000) {
    return major >= 2 ? 'v2' : 'v1';
  }

  return major > 2026 || (major === 2026 && (minor > 8 || (minor === 8 && patch >= 1)))
    ? 'v2'
    : 'v1';
}
