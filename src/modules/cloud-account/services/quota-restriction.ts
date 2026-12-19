import {
  classifyForbiddenUpstreamError,
  extractGoogleErrorDetails,
} from '@/server/gateway/common/google-error-details';
import { normalizeTrustedGoogleValidationUrl } from '../utils/google-validation-url';

export class QuotaRestrictionError extends Error {
  readonly status = 403;
  readonly #verificationUrl?: string;
  private constructor(
    readonly reason: 'VALIDATION_REQUIRED' | 'TOS_VIOLATION' | 'ORG_RESTRICTION_VIOLATION',
    url?: string,
  ) {
    super('FORBIDDEN: ' + reason);
    this.#verificationUrl = normalizeTrustedGoogleValidationUrl(url);
  }
  get verificationUrl() {
    return this.#verificationUrl;
  }

  // Free-form summary errors cannot override a successful primary quota response.
  static fromSummary(data: unknown): QuotaRestrictionError | undefined {
    const restriction = classifyForbiddenUpstreamError({
      details: extractGoogleErrorDetails(data),
    });
    if (
      restriction.kind === 'service_disabled' &&
      (restriction.reason === 'TOS_VIOLATION' || restriction.reason === 'ORG_RESTRICTION_VIOLATION')
    ) {
      return new QuotaRestrictionError(restriction.reason);
    }
    if (restriction.kind === 'validation_required') {
      return new QuotaRestrictionError('VALIDATION_REQUIRED', restriction.validationLink);
    }
    return undefined;
  }
}
