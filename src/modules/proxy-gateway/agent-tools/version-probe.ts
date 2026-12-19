import { realpath, stat } from 'node:fs/promises';

interface Probe {
  target: string;
  modified: number;
  size: number;
  expires: number;
  result: Promise<string | null>;
}

const probes = new Map<string, Probe>();

export async function probeVersion(
  executable: string,
  run: () => Promise<string | null>,
): Promise<string | null> {
  const target = await realpath(executable);
  const file = await stat(target);
  if (!file.isFile()) {
    return null;
  }
  const cached = probes.get(executable);
  if (
    cached?.target === target &&
    cached.modified === file.mtimeMs &&
    cached.size === file.size &&
    cached.expires > Date.now()
  ) {
    return cached.result;
  }
  // A package upgrade can leave the command wrapper unchanged.
  const probe: Probe = {
    target,
    modified: file.mtimeMs,
    size: file.size,
    expires: Date.now() + 60_000,
    result: run(),
  };
  probes.set(executable, probe);
  if (probes.size > 16) {
    const oldest = probes.keys().next();
    if (!oldest.done) {
      probes.delete(oldest.value);
    }
  }
  let version: string | null = null;
  try {
    version = await probe.result;
    return version;
  } finally {
    if ((!version || version === 'unknown') && probes.get(executable) === probe) {
      probes.delete(executable);
    }
  }
}
