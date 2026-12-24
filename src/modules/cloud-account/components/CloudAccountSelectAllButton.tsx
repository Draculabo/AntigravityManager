import { CheckSquare, Square, SquareMinus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useAccountSelection } from '../stores/AccountSelectionProvider';

export function CloudAccountSelectAllButton({
  visibleAccountIds,
  iconOnly = false,
}: {
  visibleAccountIds: string[];
  iconOnly?: boolean;
}) {
  const { t } = useTranslation();
  const allVisibleSelected = useAccountSelection(
    (state) =>
      visibleAccountIds.length > 0 && visibleAccountIds.every((id) => state.selectedIds.has(id)),
  );
  const someVisibleSelected = useAccountSelection((state) =>
    visibleAccountIds.some((id) => state.selectedIds.has(id)),
  );
  const Icon = allVisibleSelected ? CheckSquare : someVisibleSelected ? SquareMinus : Square;
  const toggleVisible = useAccountSelection((state) => state.toggleVisible);
  return (
    <Button
      variant="ghost"
      size={iconOnly ? 'icon-xs' : 'xs'}
      aria-pressed={allVisibleSelected}
      aria-label={t('cloud.batch.selectAll')}
      onClick={() => toggleVisible(visibleAccountIds)}
      title={t('cloud.batch.selectAll')}
      className={iconOnly ? '-ml-1.5 cursor-pointer' : 'cursor-pointer gap-2 has-[>svg]:px-3'}
    >
      <Icon className={`h-4 w-4 ${allVisibleSelected ? 'text-primary fill-primary/20' : ''}`} />
      {!iconOnly && t('cloud.batch.selectAll')}
    </Button>
  );
}
