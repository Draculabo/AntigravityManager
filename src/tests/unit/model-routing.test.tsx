// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ModelRoutingDialog } from '@/modules/cloud-account/components/ModelRoutingDialog';
import { modelAdmission } from '@/server/gateway/modules/account-lease/policies/model-routing-rules';
import { ModelRoutingRulesSchema } from '@/modules/config/types';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
afterEach(cleanup);

it('matches normalized aliases, respects denied targets, and resolves ties in favor of exclusive bindings', () => {
  const rules = ModelRoutingRulesSchema.parse({
    accounts: [{ accountId: 'a', mode: 'deny', patterns: ['claude-*'] }],
    bindings: [
      { pattern: 'gemini-*', enabled: true, policy: 'priority', accountIds: ['b'] },
      { pattern: 'gemini-?*', enabled: true, policy: 'exclusive', accountIds: ['a'] },
      { pattern: 'gemini-flash', enabled: false, policy: 'exclusive', accountIds: ['b'] },
    ],
  });
  expect(modelAdmission(rules, 'b', 'alias', 'models/Gemini-Flash')).toBe('blocked');
  expect(modelAdmission(rules, 'a', 'alias', 'gemini-flash')).toBe('normal');
  expect(modelAdmission(rules, 'a', 'alias', 'claude-opus')).toBe('blocked');
  expect(modelAdmission(rules, 'b', 'gemini-flash', 'alias')).toBe('blocked');
});

it('requires a binding target and persists both directions in one save', async () => {
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(<ModelRoutingDialog accounts={[{ id: 'a', email: 'a@example.test' }]} onSave={onSave} />);
  const button = (name: string) =>
    screen.getByRole('button', { name: 'cloud.card.routing-' + name });
  fireEvent.click(button('title'));
  fireEvent.click(button('add-access'));
  fireEvent.change(screen.getByLabelText('cloud.card.routing-patterns'), {
    target: { value: 'gemini-*, claude-?' },
  });
  fireEvent.click(button('add-binding'));
  fireEvent.change(screen.getByLabelText('cloud.card.routing-pattern'), {
    target: { value: 'gemini-*' },
  });
  expect(button('save').hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: 'a@example.test' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'cloud.card.routing-bindings' }), {
    target: { value: 'exclusive' },
  });
  fireEvent.click(button('save'));
  await waitFor(() =>
    expect(onSave).toHaveBeenCalledWith({
      accounts: [{ accountId: 'a', mode: 'allow', patterns: ['gemini-*', 'claude-?'] }],
      bindings: [{ enabled: true, pattern: 'gemini-*', accountIds: ['a'], policy: 'exclusive' }],
    }),
  );
});
