import { createFileRoute } from '@tanstack/react-router';
import { WorkspacesView } from '@/modules/workspace/components/WorkspacesView';
import { SessionActivityView } from '@/modules/workspace/session-activity/SessionActivityView';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/use-toast';
import { getLocalizedErrorMessage } from '@/shared/utils/errorMessages';
import { RefreshCw } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

const tabTriggerClass =
  'text-muted-foreground hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-foreground h-auto rounded-none border-b-2 border-transparent bg-transparent px-3 py-2 data-[state=active]:bg-transparent data-[state=active]:shadow-none';

function WorkspacesRoute() {
  const { t } = useTranslation();
  return (
    <div className="page-shell">
      <Tabs defaultValue="activity" className="space-y-3.5">
        <header className="border-border border-b pb-3">
          <h1 className="text-page-title text-balance">{t('workspace-profile.workspaces')}</h1>
          <p className="text-muted-foreground mt-1 text-sm">{t('workspace-profile.intro')}</p>
        </header>
        <TabsList
          className="border-border h-auto w-full justify-start gap-1 overflow-x-auto overflow-y-hidden rounded-none border-b bg-transparent p-0"
          aria-label={t('workspace-profile.workspaces')}
        >
          <TabsTrigger className={tabTriggerClass} value="activity">
            {t('session-activity.title')}
          </TabsTrigger>
          <TabsTrigger className={tabTriggerClass} value="profiles">
            {t('session-activity.workspace-profiles')}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="activity">
          <SessionActivityView showPageHeader={false} />
        </TabsContent>
        <TabsContent value="profiles">
          <WorkspacesView showPageHeader={false} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function WorkspacesErrorBoundary({ error, reset }: { error: unknown; reset: () => void }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const hasShownToastRef = useRef(false);

  useEffect(() => {
    if (hasShownToastRef.current) {
      return;
    }

    toast({
      error,
      title: t('error.generic', 'An error occurred'),
      description: getLocalizedErrorMessage(error, t),
      variant: 'destructive',
    });
    hasShownToastRef.current = true;
  }, [error, t, toast]);

  return (
    <div className="page-shell">
      <div className="rounded-lg border border-dashed p-8 text-center">
        <div className="text-lg font-semibold">{t('error.generic', 'An error occurred')}</div>
        <div className="text-muted-foreground mt-2 text-sm">
          {getLocalizedErrorMessage(error, t)}
        </div>
        <Button className="mt-4" variant="outline" onClick={() => reset()}>
          <RefreshCw className="mr-2 h-4 w-4" />
          {t('action.retry', 'Retry')}
        </Button>
      </div>
    </div>
  );
}

export const Route = createFileRoute('/workspaces')({
  component: WorkspacesRoute,
  errorComponent: WorkspacesErrorBoundary,
});
