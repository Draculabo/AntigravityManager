import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { builtinCodingTools } from '../connection-profiles/builtin-coding-tools';
import { GatewayToolRow } from './GatewayToolRow';

export function GatewayTools({
  baseUrl,
  quickModels,
  hasGatewayKey,
  trafficRecordingEnabled,
}: {
  baseUrl: string;
  quickModels: readonly string[];
  hasGatewayKey: boolean;
  trafficRecordingEnabled: boolean;
}) {
  const { t } = useTranslation();

  return (
    <Card className="border-border gap-0 overflow-hidden rounded-xl shadow-none">
      <CardHeader
        className={
          quickModels.length && hasGatewayKey ? 'sr-only' : 'border-border border-b px-4 py-2.5'
        }
      >
        <CardTitle className="text-sm font-semibold">{t('client-config.tools-title')}</CardTitle>
        {!quickModels.length && (
          <p className="text-muted-foreground text-xs">{t('client-config.quick-no-models')}</p>
        )}
        {!hasGatewayKey && (
          <Link
            className="text-primary focus-visible:ring-ring w-fit rounded-sm text-xs underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:outline-none"
            to="/proxy"
            search={{ view: 'settings' }}
          >
            {t('client-config.config-key-missing')}
          </Link>
        )}
      </CardHeader>
      <CardContent className="divide-border divide-y p-0">
        {builtinCodingTools.map(({ id }) => (
          <GatewayToolRow
            key={id}
            tool={id}
            baseUrl={baseUrl}
            models={quickModels}
            hasGatewayKey={hasGatewayKey}
            trafficRecordingEnabled={trafficRecordingEnabled}
          />
        ))}
      </CardContent>
    </Card>
  );
}
