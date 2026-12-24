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
  counts: { all: number; normal: number; exception: number };
}

export function CloudAccountSearchFilters({
  filter,
  onChange,
  counts,
}: CloudAccountSearchFiltersProps) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative w-80 max-w-full min-w-0 @max-[850px]:w-56">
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
          className="rounded-full pl-9 text-xs"
        />
      </div>
      <div
        className="bg-muted border-border [&_[aria-pressed=true]]:bg-card [&_[aria-pressed=true]]:text-foreground inline-flex h-9 items-center gap-0.5 rounded-full border p-1 [&_[aria-pressed=true]]:shadow-xs"
        role="group"
        aria-label={t('cloud.search.health')}
      >
        {(
          [
            ['all', counts.all],
            ['enabled-normal', counts.normal],
            ['exception', counts.exception],
          ] as const
        ).map(([health, count]) => (
          <Button
            key={health}
            type="button"
            size="xs"
            variant={filter.health === health ? 'secondary' : 'ghost'}
            aria-pressed={filter.health === health}
            className="px-2 text-xs"
            onClick={() => onChange({ ...filter, health })}
          >
            {t(`cloud.search.short-${health}`)}{' '}
            <span className="text-muted-foreground tabular-nums">{count}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}
export function AccountHealthMenu({
  filter,
  onChange,
}: Pick<CloudAccountSearchFiltersProps, 'filter' | 'onChange'>) {
  const { t } = useTranslation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="rounded-md">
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
  );
}
