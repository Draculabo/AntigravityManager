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
    <Card className="gap-0 shadow-none">
      <CardHeader className="border-b p-4">
        <CardTitle>{t('client-config.tools-title')}</CardTitle>
        {!quickModels.length && (
          <p className="text-muted-foreground text-sm">{t('client-config.quick-no-models')}</p>
        )}
        {!hasGatewayKey && (
          <Link
            className="text-primary w-fit text-sm underline-offset-4 hover:underline"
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
