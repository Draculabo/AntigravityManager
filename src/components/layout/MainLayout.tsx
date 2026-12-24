import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { Link, Outlet, useLocation } from '@tanstack/react-router';
import { cn } from '@/shared/ui/utils';
import { StatusBar } from '@/components/layout/StatusBar';
import {
  LayoutDashboard,
  Settings,
  Network,
  Rocket,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Activity,
  FlaskConical,
  Boxes,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { ErrorBoundary } from 'react-error-boundary';
import { useToast } from '@/components/ui/use-toast';
import { getLocalizedErrorMessage } from '@/shared/utils/errorMessages';

export const MainLayout: React.FC = () => {
  const location = useLocation();
  const { t } = useTranslation();
  const { toast } = useToast();
  const hasShownRouteErrorToastRef = useRef(false);
  const contentRef = useRef<HTMLElement>(null);
  const previousPathnameRef = useRef(location.pathname);

  useLayoutEffect(() => {
    const previousPathname = previousPathnameRef.current;
    previousPathnameRef.current = location.pathname;
    if (previousPathname === location.pathname) {
      return;
    }
    const hasAnchor = Boolean(location.hash && location.hash.replace(/^#/, '').length > 0);
    if (hasAnchor) {
      return;
    }
    const content = contentRef.current;
    if (!content) {
      return;
    }
    content.scrollTop = 0;
    content.scrollLeft = 0;
  }, [location.pathname, location.hash]);

  // Initialize state from localStorage if available, default to false (expanded)
  const [isCollapsed, setIsCollapsed] = useState(() => {
    const saved = localStorage.getItem('sidebar-collapsed');
    return saved ? JSON.parse(saved) : false;
  });

  // Persist state changes
  useEffect(() => {
    localStorage.setItem('sidebar-collapsed', JSON.stringify(isCollapsed));
  }, [isCollapsed]);

  const navItems = [
    {
      to: '/',
      icon: LayoutDashboard,
      label: t('nav.accounts'),
    },
    {
      to: '/workspaces',
      icon: Boxes,
      label: t('nav.workspaces', 'Workspaces'),
    },
    {
      to: '/proxy',
      icon: Network,
      label: t('nav.proxy'),
    },
    {
      to: '/playground',
      icon: FlaskConical,
      label: t('nav.playground'),
    },
    {
      to: '/traffic',
      icon: Activity,
      label: t('nav.traffic'),
    },
    {
      to: '/settings',
      icon: Settings,
      label: t('nav.settings'),
    },
  ];

  return (
    <div className="bg-background text-foreground flex h-screen flex-col overflow-hidden">
      <div className="flex flex-1 overflow-hidden">
        {/* Sidebar */}
        <aside
          data-slot="app-sidebar"
          className={cn(
            'bg-sidebar text-sidebar-foreground border-sidebar-border flex shrink-0 flex-col border-r select-none [@media(max-width:760px)]:w-16',
            isCollapsed ? 'w-16' : 'w-[196px]',
          )}
        >
          <div
            className={cn(
              'flex flex-col px-[18px] py-[18px] [@media(max-width:760px)]:px-3',
              isCollapsed && 'items-center',
            )}
          >
            <div className="flex items-center gap-2.5 overflow-hidden whitespace-nowrap">
              <div className="bg-card text-foreground border-border flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border">
                <Rocket className="h-4 w-4" aria-hidden="true" />
              </div>
              <div
                className={cn(
                  'min-w-0 overflow-hidden [@media(max-width:760px)]:hidden',
                  isCollapsed && 'hidden',
                )}
              >
                <div className="truncate text-sm font-semibold tracking-tight">Antigravity</div>
                <div className="text-muted-foreground truncate text-xs">Manager</div>
              </div>
            </div>
          </div>

          <nav
            aria-label={t('nav.navigation')}
            className="flex-1 space-y-[3px] px-3 [@media(max-width:760px)]:px-2"
          >
            <TooltipProvider>
              {navItems.map((item) => {
                const isActive = location.pathname === item.to;

                if (isCollapsed) {
                  return (
                    <Tooltip key={item.to} delayDuration={0}>
                      <TooltipTrigger asChild>
                        <Link
                          to={item.to}
                          aria-current={isActive ? 'page' : undefined}
                          className={cn(
                            'focus-visible:ring-sidebar-ring mx-auto flex h-9 w-9 cursor-default items-center justify-center rounded-md border text-sm font-medium transition-[background-color,border-color,color] duration-150 ease-out outline-none focus-visible:ring-2 motion-reduce:transition-none [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10',
                            isActive
                              ? 'bg-sidebar-accent text-sidebar-accent-foreground border-sidebar-border font-semibold'
                              : 'text-muted-foreground hover:bg-foreground/[0.045] hover:text-foreground border-transparent',
                          )}
                        >
                          <item.icon
                            className={cn(
                              'size-4 shrink-0 [@media(max-width:760px)]:size-5',
                              isActive ? 'text-primary' : 'text-muted-foreground',
                            )}
                            aria-hidden="true"
                          />
                          <span className="sr-only">{item.label}</span>
                        </Link>
                      </TooltipTrigger>
                      <TooltipContent side="right">{item.label}</TooltipContent>
                    </Tooltip>
                  );
                }

                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    aria-label={item.label}
                    aria-current={isActive ? 'page' : undefined}
                    className={cn(
                      'focus-visible:ring-sidebar-ring flex h-9 cursor-default items-center gap-2.5 rounded-[7px] border px-2.5 text-[13.5px] font-medium transition-[background-color,border-color,color] duration-150 ease-out outline-none focus-visible:ring-2 motion-reduce:transition-none [@media(max-width:760px)]:justify-center [@media(max-width:760px)]:gap-0 [@media(max-width:760px)]:p-0 [@media(pointer:coarse)]:h-10',
                      isActive
                        ? 'bg-sidebar-accent text-sidebar-accent-foreground border-sidebar-border font-semibold'
                        : 'text-muted-foreground hover:bg-foreground/[0.045] hover:text-foreground border-transparent',
                    )}
                  >
                    <item.icon
                      className={cn(
                        'size-4 shrink-0 [@media(max-width:760px)]:size-5',
                        isActive ? 'text-primary' : 'text-muted-foreground',
                      )}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate [@media(max-width:760px)]:hidden">
                      {item.label}
                    </span>
                  </Link>
                );
              })}
            </TooltipProvider>
          </nav>

          <div className="border-sidebar-border space-y-1.5 border-t p-2.5 [@media(max-width:760px)]:hidden">
            <Button
              variant="ghost"
              className={cn(
                'text-muted-foreground hover:bg-foreground/[0.045] hover:text-foreground h-8 min-h-8 w-full justify-start gap-2 rounded-md px-2.5 text-xs',
                isCollapsed && 'justify-center px-0',
              )}
              aria-label={t(isCollapsed ? 'nav.expand-sidebar' : 'nav.collapse-sidebar')}
              aria-expanded={!isCollapsed}
              title={t(isCollapsed ? 'nav.expand-sidebar' : 'nav.collapse-sidebar')}
              onClick={() => setIsCollapsed(!isCollapsed)}
            >
              {isCollapsed ? (
                <ChevronRight aria-hidden="true" />
              ) : (
                <ChevronLeft aria-hidden="true" />
              )}
              {!isCollapsed && <span className="truncate">{t('nav.collapse-sidebar')}</span>}
            </Button>
            <StatusBar isCollapsed={isCollapsed} />
          </div>
        </aside>

        {/* Content Area */}
        <main ref={contentRef} data-slot="app-content" className="min-w-0 flex-1 overflow-auto">
          <ErrorBoundary
            resetKeys={[location.pathname]}
            onReset={() => {
              hasShownRouteErrorToastRef.current = false;
            }}
            onError={(error) => {
              if (hasShownRouteErrorToastRef.current) {
                return;
              }

              toast({
                error,
                title: t('error.generic'),
                description: getLocalizedErrorMessage(error, t),
                variant: 'destructive',
              });
              hasShownRouteErrorToastRef.current = true;
            }}
            fallbackRender={({ resetErrorBoundary }) => (
              <div className="mx-auto max-w-3xl p-6">
                <div className="rounded-lg border border-dashed p-8 text-center">
                  <div className="text-lg font-semibold">{t('error.generic')}</div>
                  <div className="text-muted-foreground mt-2 text-sm">{t('action.retry')}</div>
                  <Button className="mt-4" variant="outline" onClick={resetErrorBoundary}>
                    <RefreshCw className="mr-2 h-4 w-4" />
                    {t('action.retry')}
                  </Button>
                </div>
              </div>
            )}
          >
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
};
