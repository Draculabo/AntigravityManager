import { getStandardUsagePrice } from '@/modules/proxy-gateway/model-reference';
import { sessionPriceModel } from './session-model';

interface SessionRequestUsage {
  model: string;
  role?: string;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
}

function findPrice(model: string) {
  for (let end = model.length; end > 0; end = model.lastIndexOf('-', end - 1)) {
    const price = getStandardUsagePrice(model.slice(0, end));
    if (price) {
      return price;
    }
  }
  return undefined;
}

export function estimateSessionCost(requests: readonly SessionRequestUsage[]): number | null {
  let total: number | null = null;
  for (const request of requests) {
    const price = findPrice(sessionPriceModel(request.model, request.role));
    if (!price) {
      continue;
    }
    const cost =
      (request.inputTokens * price.inputPerMillion +
        request.cacheReadTokens * price.cachedPerMillion +
        request.outputTokens * price.outputPerMillion) /
      1_000_000;
    total = (total ?? 0) + cost;
  }
  return total !== null && Number.isFinite(total) ? total : null;
}
