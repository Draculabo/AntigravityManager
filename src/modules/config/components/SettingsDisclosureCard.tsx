import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/shared/ui/utils';

interface SettingsDisclosureCardProps {
  title: ReactNode;
  description?: ReactNode;
  summary?: ReactNode;
  defaultOpen?: boolean;
  className?: string;
  contentClassName?: string;
  children: ReactNode;
}

export function SettingsDisclosureCard({
  title,
  description,
  summary,
  defaultOpen = false,
  className,
  contentClassName,
  children,
}: SettingsDisclosureCardProps) {
  return (
    <details
      open={defaultOpen}
      className={cn('bg-card border-border rounded-lg border', className)}
    >
      <summary className="focus-visible:ring-ring hover:bg-muted/30 flex cursor-default list-none items-center justify-between gap-3 rounded-lg px-4 py-3.5 text-sm font-semibold transition-colors duration-150 select-none focus-visible:ring-2 focus-visible:outline-none motion-reduce:transition-none sm:px-5 [&::-webkit-details-marker]:hidden">
        <div className="min-w-0">
          <span className="text-foreground block wrap-anywhere">{title}</span>
          {description ? (
            <span className="text-muted-foreground mt-0.5 block text-xs font-normal wrap-anywhere">
              {description}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          {summary ? (
            <span className="text-muted-foreground max-w-[12rem] truncate text-xs font-normal tabular-nums sm:max-w-[20rem]">
              {summary}
            </span>
          ) : null}
          <ChevronDown
            className="text-muted-foreground size-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none [[open]>summary>div>&]:rotate-180"
            aria-hidden="true"
          />
        </div>
      </summary>
      <div className={cn('border-border border-t px-4 py-4 sm:px-5', contentClassName)}>
        {children}
      </div>
    </details>
  );
}
