import { useId, useState } from 'react';
import { Code2, Copy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { isImageProxyExampleModel, type ProxyExampleModel } from './proxy-example-models';

const USER_TOKEN_PLACEHOLDER = 'YOUR_USER_TOKEN';
type Protocol = 'openai' | 'anthropic';
type Language = 'curl' | 'python';

function curlExample(baseUrl: string, modelId: string, protocol: Protocol) {
  const anthropic = protocol === 'anthropic';
  const image = !anthropic && isImageProxyExampleModel(modelId);
  const payload = {
    model: modelId,
    ...(anthropic && { max_tokens: 1024 }),
    ...(image && { size: '1024x1024' }),
    messages: [{ role: 'user', content: image ? 'Draw a futuristic city' : 'Hello' }],
  };
  const headers = anthropic
    ? '  -H "x-api-key: ' + USER_TOKEN_PLACEHOLDER + '" \\\n  -H "anthropic-version: 2023-06-01" \\'
    : '  -H "Authorization: Bearer ' + USER_TOKEN_PLACEHOLDER + '" \\';
  const body = JSON.stringify(payload, null, 2).replaceAll("'", "'\"'\"'");

  return [
    'curl ' + baseUrl + (anthropic ? '/v1/messages' : '/v1/chat/completions') + ' \\',
    '  -H "Content-Type: application/json" \\',
    headers,
    "  -d '" + body + "'",
  ].join('\n');
}

function pythonExample(baseUrl: string, modelId: string, protocol: Protocol) {
  const model = JSON.stringify(modelId);
  if (protocol === 'anthropic') {
    return [
      'from anthropic import Anthropic',
      '',
      'client = Anthropic(base_url="' + baseUrl + '", api_key="' + USER_TOKEN_PLACEHOLDER + '")',
      '',
      'response = client.messages.create(',
      '    model=' + model + ',',
      '    max_tokens=1024,',
      '    messages=[{"role": "user", "content": "Hello"}],',
      ')',
      'print(response.content[0].text)',
    ].join('\n');
  }

  const image = isImageProxyExampleModel(modelId);
  const prompt = image ? 'Draw a futuristic city' : 'Hello';
  return [
    'from openai import OpenAI',
    '',
    'client = OpenAI(base_url="' + baseUrl + '/v1", api_key="' + USER_TOKEN_PLACEHOLDER + '")',
    '',
    'response = client.chat.completions.create(',
    '    model=' + model + ',',
    '    messages=[{"role": "user", "content": "' + prompt + '"}],',
    ...(image ? ['    extra_body={"size": "1024x1024"},'] : []),
    ')',
    'print(response.choices[0].message.content)',
  ].join('\n');
}

export function GatewayCallExamples({
  baseUrl,
  models,
}: {
  baseUrl: string;
  models: readonly ProxyExampleModel[];
}) {
  const { t } = useTranslation();

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          <Code2 aria-hidden="true" />
          {t('proxy.examples.title')}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('proxy.examples.title')}</DialogTitle>
          <DialogDescription>
            {t('proxy.examples.description', { placeholder: USER_TOKEN_PLACEHOLDER })}
          </DialogDescription>
        </DialogHeader>
        <ExamplePicker baseUrl={baseUrl} models={models} />
      </DialogContent>
    </Dialog>
  );
}

function ExamplePicker({
  baseUrl,
  models,
}: {
  baseUrl: string;
  models: readonly ProxyExampleModel[];
}) {
  const { t } = useTranslation();
  const id = useId();
  const [protocol, setProtocol] = useState<Protocol>('openai');
  const [language, setLanguage] = useState<Language>('curl');
  const [selectedModel, setSelectedModel] = useState('');
  const [copyResult, setCopyResult] = useState<{ code: string; copied: boolean } | null>(null);
  const choices =
    protocol === 'anthropic' ? models.filter(({ id }) => !isImageProxyExampleModel(id)) : models;
  const model = choices.find(({ id }) => id === selectedModel) ?? choices[0];
  const modelId = model?.id ?? 'MODEL_ID';
  const code =
    language === 'curl'
      ? curlExample(baseUrl, modelId, protocol)
      : pythonExample(baseUrl, modelId, protocol);

  async function copyExample() {
    try {
      await navigator.clipboard.writeText(code);
      setCopyResult({ code, copied: true });
    } catch {
      setCopyResult({ code, copied: false });
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="grid gap-3 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-end">
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-medium">{t('proxy.examples.protocol')}</legend>
          <div className="flex flex-wrap gap-1.5">
            {(['openai', 'anthropic'] as const).map((option) => (
              <Button
                key={option}
                type="button"
                variant="outline"
                aria-pressed={protocol === option}
                onClick={() => {
                  setProtocol(option);
                  setCopyResult(null);
                }}
              >
                {option === 'openai' ? 'OpenAI' : 'Anthropic'}
              </Button>
            ))}
          </div>
        </fieldset>
        <div className="min-w-0 space-y-2">
          <Label htmlFor={id}>{t('playground.model')}</Label>
          <Select
            value={model?.id ?? ''}
            disabled={!choices.length}
            onValueChange={(value) => {
              setSelectedModel(value);
              setCopyResult(null);
            }}
          >
            <SelectTrigger id={id} className="w-full">
              <SelectValue placeholder={t('proxy.examples.model-placeholder')} />
            </SelectTrigger>
            <SelectContent>
              {choices.map(({ id, name }) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border">
        <div className="bg-muted/40 flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
          <div className="flex gap-1" role="group" aria-label={t('proxy.examples.language')}>
            {(['curl', 'python'] as const).map((option) => (
              <Button
                key={option}
                type="button"
                variant="ghost"
                size="xs"
                aria-pressed={language === option}
                onClick={() => {
                  setLanguage(option);
                  setCopyResult(null);
                }}
              >
                {option === 'curl' ? 'cURL' : 'Python'}
              </Button>
            ))}
          </div>
          <Button type="button" variant="ghost" size="xs" onClick={copyExample}>
            <Copy aria-hidden="true" />
            {t('proxy.examples.copy')}
          </Button>
        </div>
        <pre className="bg-muted/20 max-h-64 overflow-auto p-3 text-xs">
          <code>{code}</code>
        </pre>
      </div>
      {copyResult?.code === code && (
        <p role="status" className="text-muted-foreground text-xs">
          {t(copyResult.copied ? 'proxy.copied' : 'proxy.examples.copy-failed')}
        </p>
      )}
    </div>
  );
}
