import { matchesModelPattern } from '../../../common/model-pattern';
import type { ModelRoutingRules } from '@/modules/config/types';

function normalize(value: string) {
  return value
    .trim()
    .replace(/^models\//i, '')
    .toLowerCase();
}

type Binding = ModelRoutingRules['bindings'][number];

function bestBinding(bindings: Binding[], model: string) {
  let best: Binding | undefined;
  let specificity = -1;
  for (const binding of bindings) {
    if (!binding.enabled || !matchesModelPattern(normalize(binding.pattern), model)) {
      continue;
    }
    const score = normalize(binding.pattern).replace(/[?*]/g, '').length;
    if (
      score > specificity ||
      (score === specificity && binding.policy === 'exclusive' && best?.policy === 'priority')
    ) {
      best = binding;
      specificity = score;
    }
  }
  return best;
}

export function modelAdmission(
  rules: ModelRoutingRules,
  accountId: string,
  requested: string,
  resolved: string,
): 'blocked' | 'preferred' | 'normal' {
  const models = new Set([normalize(requested), normalize(resolved)]);
  const access = rules.accounts.find((entry) => entry.accountId === accountId);
  if (access) {
    const hit = access.patterns.some((pattern) =>
      Array.from(models).some((model) => matchesModelPattern(normalize(pattern), model)),
    );
    if (hit !== (access.mode === 'allow')) {
      return 'blocked';
    }
  }
  let preferred = false;
  for (const model of models) {
    const binding = bestBinding(rules.bindings, model);
    if (!binding) {
      continue;
    }
    const included = binding.accountIds.includes(accountId);
    if (binding.policy === 'exclusive' && !included) {
      return 'blocked';
    }
    if (binding.policy === 'priority' && included) {
      preferred = true;
    }
  }
  return preferred ? 'preferred' : 'normal';
}
