import { getServerConfig } from '@/server/server-config';
import {
  calculateUploadAllowanceMs,
  DEFAULT_MIN_UPLOAD_MBPS,
  LARGE_GENERATION_SEND_BYTES,
} from '@/shared/network/upload-budget';

export class GeminiUploadBudget {
  private observedBytesPerSecond?: number;

  allowanceMs(bytes: number): number {
    return calculateUploadAllowanceMs(
      bytes,
      getServerConfig()?.min_upload_mbps ?? DEFAULT_MIN_UPLOAD_MBPS,
      this.observedBytesPerSecond,
    );
  }

  record(bytes: number, elapsedMs: number): void {
    const rate = (bytes * 1000) / elapsedMs;
    if (bytes < LARGE_GENERATION_SEND_BYTES || rate < 4096 || rate > 1024 ** 3) {
      return;
    }
    this.observedBytesPerSecond =
      this.observedBytesPerSecond === undefined
        ? rate
        : this.observedBytesPerSecond * 0.7 + rate * 0.3;
  }
}
