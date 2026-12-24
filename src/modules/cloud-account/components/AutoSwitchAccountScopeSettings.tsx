import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { useToast } from '@/components/ui/use-toast';
import { getAutoSwitchScope, setAutoSwitchScope } from '../actions/cloud';
import { useCloudAccounts } from '../hooks/useCloudAccounts';
import {
  CLOUD_AUTO_SWITCH_SCOPE_LIMIT,
  CloudAutoSwitchScopeSchema,
  type CloudAutoSwitchScope,
} from '../services/cloud-account-monitor.schema';
import type { CloudAccountView } from '../services/cloud-account-view';

const scopeKey = ['cloud-account', 'auto-switch-scope'];

export function AutoSwitchAccountScopeSettings() {
  const { t } = useTranslation();
  const accounts = useCloudAccounts();
  const scope = useQuery({ queryKey: scopeKey, queryFn: getAutoSwitchScope });

  return (
    <Card className="border-border rounded-lg shadow-none">
      <CardHeader className="px-4 py-4 sm:px-5">
        <CardTitle>{t('cloud.auto-switch-scope.title')}</CardTitle>
        <CardDescription>{t('cloud.auto-switch-scope.description')}</CardDescription>
      </CardHeader>
      <CardContent className="px-4 pb-4 sm:px-5 sm:pb-5">
        {accounts.isError || scope.isError ? (
          <div className="space-y-3">
            <p role="alert" className="text-destructive text-sm">
              {t('cloud.auto-switch-scope.load-failed')}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => Promise.all([accounts.refetch(), scope.refetch()])}
            >
              {t('action.retry')}
            </Button>
          </div>
        ) : accounts.data && scope.data ? (
          <ScopeForm
            key={JSON.stringify(scope.data)}
            initial={scope.data}
            accounts={accounts.data}
          />
        ) : (
          <p role="status" className="text-muted-foreground text-sm">
            {t('common.loading')}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function ScopeForm({
  initial,
  accounts,
}: {
  initial: CloudAutoSwitchScope;
  accounts: CloudAccountView[];
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [scope, setScope] = useState<CloudAutoSwitchScope>(initial);
  const mutation = useMutation({
    mutationFn: setAutoSwitchScope,
    onSuccess: (_result, savedScope) => {
      queryClient.setQueryData(scopeKey, savedScope);
      toast({ title: t('cloud.auto-switch-scope.saved'), variant: 'success' });
    },
  });
  const accountIds = scope.mode === 'selected' ? scope.accountIds : [];
  const availableIds = new Set(accounts.map((account) => account.id));
  const visibleIds = accountIds.filter((id) => availableIds.has(id));
  const nextScope = scope.mode === 'all' ? scope : { ...scope, accountIds: visibleIds };
  const valid = CloudAutoSwitchScopeSchema.safeParse(nextScope).success;
  const changed = JSON.stringify(nextScope) !== JSON.stringify(initial);

  const change = (next: CloudAutoSwitchScope) => {
    mutation.reset();
    setScope(next);
  };

  return (
    <div className="space-y-3">
      <label className="flex w-fit items-center gap-2 text-sm font-medium">
        <Checkbox
          checked={scope.mode === 'selected'}
          disabled={mutation.isPending}
          onCheckedChange={(checked) =>
            change(checked === true ? { mode: 'selected', accountIds: [] } : { mode: 'all' })
          }
        />
        {t('cloud.auto-switch-scope.selected-only')}
      </label>
      {scope.mode === 'selected' && (
        <fieldset disabled={mutation.isPending} className="space-y-2">
          <legend className="pb-1 text-sm font-medium">
            {t('cloud.auto-switch-scope.accounts')}
          </legend>
          {visibleIds.length === 0 && (
            <p className="text-muted-foreground text-sm">{t('cloud.auto-switch-scope.none')}</p>
          )}
          {accounts.length > 0 && (
            <div className="grid max-h-52 gap-1 overflow-y-auto rounded-md border p-2">
              {accounts.map((account) => {
                const checked = visibleIds.includes(account.id);
                return (
                  <label
                    key={account.id}
                    className="hover:bg-muted/50 flex min-h-8 items-center gap-2 rounded px-2 py-1 text-sm"
                  >
                    <Checkbox
                      checked={checked}
                      disabled={
                        mutation.isPending ||
                        (!checked && visibleIds.length >= CLOUD_AUTO_SWITCH_SCOPE_LIMIT)
                      }
                      onCheckedChange={(value) =>
                        change({
                          mode: 'selected',
                          accountIds:
                            value === true
                              ? [...visibleIds, account.id]
                              : visibleIds.filter((id) => id !== account.id),
                        })
                      }
                    />
                    <span className="min-w-0 wrap-anywhere">{account.email}</span>
                  </label>
                );
              })}
            </div>
          )}
          {(!valid || visibleIds.length >= CLOUD_AUTO_SWITCH_SCOPE_LIMIT) && (
            <p className="text-muted-foreground text-sm">
              {t('cloud.auto-switch-scope.limit', { max: CLOUD_AUTO_SWITCH_SCOPE_LIMIT })}
            </p>
          )}
        </fieldset>
      )}
      {mutation.isError && (
        <p role="alert" className="text-destructive text-sm">
          {t('cloud.auto-switch-scope.save-failed')}
        </p>
      )}
      <Button
        size="sm"
        disabled={!changed || !valid || mutation.isPending}
        onClick={() => mutation.mutate(nextScope)}
      >
        {t('settings.save')}
      </Button>
    </div>
  );
}
