import { ChevronDown, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { CloudAccountListFilter } from '../hooks/useCloudAccountListView';

const HEALTH_FILTERS = [
  'all',
  'enabled-normal',
  'disabled',
  'exception',
  'unknown',
  'rate-limited',
] as const satisfies readonly CloudAccountListFilter['health'][];

interface CloudAccountSearchFiltersProps {
  filter: CloudAccountListFilter;
  onChange: (filter: CloudAccountListFilter) => void;
}

export function CloudAccountSearchFilters({ filter, onChange }: CloudAccountSearchFiltersProps) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-0 flex-[1_1_13rem] sm:max-w-72">
        <Search
          aria-hidden="true"
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
        />
        <Input
          type="search"
          aria-label={t('cloud.search.email')}
          placeholder={t('cloud.search.email')}
          value={filter.email}
          onChange={(event) => onChange({ ...filter, email: event.currentTarget.value })}
          className="pl-9"
        />
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">
            {t(`cloud.search.${filter.health}`)}
            <ChevronDown aria-hidden="true" className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuLabel>{t('cloud.search.health')}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={filter.health}
            onValueChange={(value) => {
              const health = HEALTH_FILTERS.find((option) => option === value);
              if (health) {
                onChange({ ...filter, health });
              }
            }}
          >
            {HEALTH_FILTERS.map((health) => (
              <DropdownMenuRadioItem key={health} value={health}>
                {t(`cloud.search.${health}`)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
