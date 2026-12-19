import type { TFunction } from 'i18next';
import type { ComponentProps } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { ProxyExampleModel } from './proxy-example-models';

export function tokenModelSummary(t: TFunction, hasRules: boolean, count?: number): string {
  if (hasRules) {
    return t('proxy.user-tokens.patterns-active');
  }
  if (count === undefined) {
    return t('proxy.user-tokens.all-models');
  }
  return t('proxy.user-tokens.model-count', { count });
}

export function GatewayUserTokenModelPicker({
  options,
  models,
  busy,
  validation,
  onAdd,
  onRemove,
}: {
  options: readonly ProxyExampleModel[];
  models: readonly string[];
  busy: boolean;
  validation: Pick<ComponentProps<typeof SelectTrigger>, 'aria-invalid' | 'aria-describedby'>;
  onAdd(model: string): void;
  onRemove(model: string): void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      {options.length > 0 ? (
        <Select value="" disabled={busy} onValueChange={onAdd}>
          <SelectTrigger
            aria-label={t('proxy.user-tokens.add-model')}
            className="w-full"
            {...validation}
          >
            <SelectValue placeholder={t('proxy.user-tokens.add-model')} />
          </SelectTrigger>
          <SelectContent>
            {options.map((model) => (
              <SelectItem key={model.id} value={model.id} disabled={models.includes(model.id)}>
                {model.id === model.name ? model.id : `${model.name} · ${model.id}`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <p className="text-muted-foreground text-xs">{t('proxy.user-tokens.no-model-options')}</p>
      )}
      {models.length > 0 && (
        <ul
          aria-label={t('proxy.user-tokens.models')}
          className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto"
        >
          {models.map((model) => (
            <li
              key={model}
              className="bg-muted text-foreground flex max-w-full min-w-0 items-center gap-1 rounded-md ps-2 text-xs"
            >
              <span className="min-w-0 truncate font-mono" title={model}>
                {model}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t('proxy.user-tokens.remove-model', { model })}
                onClick={() => onRemove(model)}
              >
                <X className="size-3" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
