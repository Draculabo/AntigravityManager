import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ServiceProxySchema } from '@/modules/config/service-config.schema';
import { calculateUploadAllowanceMs, MEBIBYTE } from '@/shared/network/upload-budget';

export function GatewayUploadBudgetSettings({
  value,
  onChange,
}: {
  value: number;
  onChange: (value: number) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [previousValue, setPreviousValue] = useState(value);
  const [bandwidth, setBandwidth] = useState(String(value));
  const [exampleSize, setExampleSize] = useState('47');
  if (previousValue !== value) {
    setPreviousValue(value);
    setBandwidth(String(value));
  }

  const parsed = ServiceProxySchema.shape.min_upload_mbps.safeParse(Number(bandwidth));
  const size = Number(exampleSize);
  const validSize = Number.isFinite(size) && size > 0 && size <= 1024;
  const seconds =
    parsed.success && validSize
      ? calculateUploadAllowanceMs(Math.ceil(size * MEBIBYTE), parsed.data) / 1000
      : undefined;

  return (
    <div className="space-y-3 border-t pt-4">
      <div className="space-y-2">
        <Label htmlFor="gateway-upload-mbps">{t('proxy.upload-budget.bandwidth')}</Label>
        <Input
          id="gateway-upload-mbps"
          type="number"
          min={0.1}
          max={1000}
          step="any"
          value={bandwidth}
          onChange={(event) => setBandwidth(event.target.value)}
          onBlur={() => {
            if (parsed.success && parsed.data !== value) {
              return onChange(parsed.data);
            }
          }}
          aria-invalid={!parsed.success}
          aria-describedby="gateway-upload-help"
        />
        <p id="gateway-upload-help" className="text-muted-foreground text-xs">
          {t('proxy.upload-budget.help')}
        </p>
        {!parsed.success && (
          <p role="alert" className="text-destructive text-xs">
            {t('proxy.upload-budget.invalid')}
          </p>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-2 sm:items-end">
        <div className="space-y-2">
          <Label htmlFor="gateway-upload-example">{t('proxy.upload-budget.example-size')}</Label>
          <Input
            id="gateway-upload-example"
            type="number"
            min={0.01}
            max={1024}
            step="any"
            value={exampleSize}
            onChange={(event) => setExampleSize(event.target.value)}
            aria-invalid={!validSize}
          />
        </div>
        <p aria-live="polite" className="text-muted-foreground pb-2 text-xs tabular-nums">
          {seconds === undefined
            ? t('proxy.upload-budget.example-unavailable')
            : t('proxy.upload-budget.example-result', { seconds })}
        </p>
      </div>
    </div>
  );
}
