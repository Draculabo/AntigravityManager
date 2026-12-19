import { useQueries } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ConnectionProfileView } from '../connection-profiles/connection-profiles.schema';
import type { NativeToolStatus } from './gateway-tool-native-connection';
import { previewToolProfile } from './gateway-tool-profiles';

function ConnectionFields({
  name,
  baseUrl,
  model,
  paths = [],
  pathStatus,
}: {
  name?: string;
  baseUrl?: string | null;
  model?: string | null;
  paths?: readonly string[];
  pathStatus?: 'loading' | 'unavailable';
}) {
  const { t } = useTranslation();
  const unavailable = t('client-config.tool-field-unavailable');
  const fields = [
    { label: t('agent-tools.address'), values: baseUrl ? [baseUrl] : [] },
    { label: t('client-config.default-model'), values: model ? [model] : [] },
    { label: t('client-config.tool-config-file'), values: paths, status: pathStatus },
  ];

  return (
    <div className="min-w-0 rounded-md border">
      {name && <h4 className="border-b px-3 py-2 font-medium break-words">{name}</h4>}
      <dl className="divide-border divide-y">
        {fields.map(({ label, values, status }) => (
          <div
            key={label}
            className="grid gap-x-3 gap-y-0.5 px-3 py-2 sm:grid-cols-[8rem_minmax(0,1fr)]"
          >
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="min-w-0 text-xs">
              {values.length ? (
                values.map((value) => (
                  <span key={value} className="block font-mono break-all">
                    {value}
                  </span>
                ))
              ) : status === 'loading' ? (
                <span role="status" className="text-muted-foreground">
                  {t('agent-tools.loading')}
                </span>
              ) : (
                <span className="text-muted-foreground">
                  {status === 'unavailable'
                    ? t('client-config.tool-config-file-unavailable')
                    : unavailable}
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function GatewayToolSettings({
  native,
  profiles,
  baseUrl,
  model,
  state,
}: {
  native: NativeToolStatus | undefined;
  profiles: readonly ConnectionProfileView[];
  baseUrl: string;
  model: string | undefined;
  state: 'loading' | 'unavailable' | 'ready';
}) {
  const { t } = useTranslation();
  const fileProfiles = [
    ...new Map(profiles.map((profile) => [profile.dshProfile, profile])).values(),
  ];
  const profilePreviews = useQueries({
    queries: fileProfiles.map(({ id, revision }) => ({
      queryKey: ['gateway', 'tool-profile-files', id, revision],
      queryFn: () => previewToolProfile(id, 'remove'),
      retry: false,
    })),
  });
  const previewsByScope = new Map(
    fileProfiles.map(({ dshProfile }, index) => [dshProfile, profilePreviews[index]]),
  );
  const current = native?.connected || profiles.length > 0;
  const nativePaths = native?.configPaths ?? (native?.configPath ? [native.configPath] : []);
  const showProfileNames = profiles.length > 1 || native?.connected;

  return (
    <div className="min-w-0 space-y-3">
      {state === 'loading' && <p role="status">{t('agent-tools.loading')}</p>}
      {state === 'unavailable' && <p role="alert">{t('client-config.tool-status-unavailable')}</p>}
      {current && (
        <section className="space-y-2">
          <h3 className="font-medium">{t('client-config.tool-current-config')}</h3>
          {native?.connected && (
            <ConnectionFields baseUrl={native.baseUrl} model={native.model} paths={nativePaths} />
          )}
          {profiles.map((profile) => {
            const preview = previewsByScope.get(profile.dshProfile);
            const paths = new Set<string>();
            if (preview?.data?.configPath) {
              paths.add(preview.data.configPath);
            }
            if (preview?.data?.additionalConfigPath) {
              paths.add(preview.data.additionalConfigPath);
            }
            return (
              <ConnectionFields
                key={profile.id}
                name={showProfileNames ? profile.name : undefined}
                baseUrl={profile.baseUrl}
                model={profile.activateModel}
                paths={[...paths]}
                pathStatus={
                  preview?.isPending ? 'loading' : preview?.isError ? 'unavailable' : undefined
                }
              />
            );
          })}
        </section>
      )}
      {!current && state === 'ready' && (
        <section className="space-y-2">
          <h3 className="font-medium">{t('client-config.tool-planned-config')}</h3>
          <ConnectionFields baseUrl={baseUrl} model={model} paths={nativePaths} />
        </section>
      )}
    </div>
  );
}
