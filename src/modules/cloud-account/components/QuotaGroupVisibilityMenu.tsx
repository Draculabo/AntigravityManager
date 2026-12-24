import { useTranslation } from 'react-i18next';
import {
  DropdownMenuCheckboxItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import type { QuotaGroupVisibility } from '@/modules/cloud-account/utils/quota-group-visibility';

export interface QuotaGroupVisibilityMenuItemsProps {
  value: QuotaGroupVisibility;
  onChange: (value: QuotaGroupVisibility) => void;
}

export function QuotaGroupVisibilityMenuItems({
  value,
  onChange,
}: QuotaGroupVisibilityMenuItemsProps) {
  const { t } = useTranslation();

  return (
    <>
      {(['fiveHour', 'weekly'] as const).map((window) => (
        <DropdownMenuGroup key={window}>
          <DropdownMenuLabel>
            {t(
              window === 'fiveHour' ? 'cloud.quota-window.five-hours' : 'cloud.quota-window.weekly',
            )}
          </DropdownMenuLabel>
          {(['gemini', 'claude'] as const).map((family) => (
            <DropdownMenuCheckboxItem
              key={family}
              checked={value[window][family]}
              aria-label={t(
                `cloud.quota-display.${window === 'fiveHour' ? 'five-hours' : 'weekly'}-${family}`,
              )}
              onSelect={(event) => {
                event.preventDefault();
              }}
              onCheckedChange={(checked) => {
                onChange({
                  ...value,
                  [window]: { ...value[window], [family]: checked === true },
                });
              }}
            >
              {family === 'gemini' ? 'Gemini' : 'Claude'}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
      ))}
      <DropdownMenuSeparator />
      <p className="text-muted-foreground px-2 py-1 text-xs">
        {t('cloud.quota-display.description')}
      </p>
    </>
  );
}
