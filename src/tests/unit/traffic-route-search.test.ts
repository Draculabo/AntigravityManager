import { describe, expect, it } from 'vitest';

import { TrafficSearchSchema } from '@/routes/traffic';
import { TrafficAuditListInputSchema } from '@/modules/proxy-gateway/audit/traffic-audit.types';

describe('Traffic Monitor route search', () => {
  it('preserves a bounded full saved session key and rejects empty or oversized filters at the owner', () => {
    expect(TrafficSearchSchema.parse({ sessionId: ' tenant-one:session_% ' }).sessionId).toBe(
      'tenant-one:session_%',
    );
    expect(
      TrafficAuditListInputSchema.parse({ sessionId: ' tenant-one:session_% ' }).sessionId,
    ).toBe('tenant-one:session_%');
    for (const sessionId of ['', '   ', 'x'.repeat(513)]) {
      expect(TrafficSearchSchema.parse({ sessionId }).sessionId).toBeUndefined();
      expect(TrafficAuditListInputSchema.safeParse({ sessionId }).success).toBe(false);
    }
  });
  it('falls back to model requests for the retired reasoning tab', () => {
    expect(TrafficSearchSchema.parse({ tab: 'thought', page: 3 }).tab).toBe('model');
  });

  it('passes a stable user token ID from the requests URL to the audit list contract', () => {
    const tokenId = '4b628dd9-e613-40be-878f-1cbfc2adcf97';
    const selected = TrafficSearchSchema.parse({ tab: 'model', view: 'requests', tokenId });
    expect(TrafficAuditListInputSchema.parse({ tokenId: selected.tokenId }).tokenId).toBe(tokenId);

    const fullToken = `agm-user-${'x'.repeat(43)}`;
    expect(TrafficSearchSchema.parse({ tokenId: fullToken }).tokenId).toBeUndefined();
    expect(TrafficAuditListInputSchema.safeParse({ tokenId: fullToken }).success).toBe(false);
  });
});
