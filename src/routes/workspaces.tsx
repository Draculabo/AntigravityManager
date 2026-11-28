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

function WorkspacesRoute() {
  const { t } = useTranslation();
  return (
    <div className="container">
      <Tabs defaultValue="activity" className="space-y-4">
        <TabsList aria-label={t('workspace-profile.workspaces')}>
          <TabsTrigger value="activity">{t('session-activity.title')}</TabsTrigger>
          <TabsTrigger value="profiles">{t('session-activity.workspace-profiles')}</TabsTrigger>
        </TabsList>
        <TabsContent value="activity">
          <SessionActivityView />
        </TabsContent>
        <TabsContent value="profiles">
          <WorkspacesView />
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
    <div className="container">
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
