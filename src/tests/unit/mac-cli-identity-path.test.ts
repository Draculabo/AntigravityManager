import { describe, expect, it, vi } from 'vitest';

const detectAgyCliExecutablePath = vi.hoisted(() => vi.fn());

vi.mock('@/modules/antigravity-runtime/binary-patch/agyCliPathDetection', () => ({
  detectAgyCliExecutablePath,
}));

import { resolveMacCliExecutablePath } from '@/modules/antigravity-runtime/credentials/macCliIdentity';

describe('macOS CLI executable resolution', () => {
  it('uses the shared forced detector so PATH installations are recognized', () => {
    detectAgyCliExecutablePath.mockReturnValue('/usr/local/bin/agy');

    expect(resolveMacCliExecutablePath()).toBe('/usr/local/bin/agy');
    expect(detectAgyCliExecutablePath).toHaveBeenCalledWith({ bypassConfig: true });
  });
});
