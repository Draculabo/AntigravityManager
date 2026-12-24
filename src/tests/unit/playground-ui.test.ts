import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/localization/en';
import zhCN from '@/localization/zh-CN';
import { buildBenchmarkReport } from '@/modules/proxy-gateway/playground/components/benchmark/benchmark-export';
import { BenchmarkResults } from '@/modules/proxy-gateway/playground/components/benchmark/BenchmarkResults';
import type { PlaygroundExecuteResult } from '@/modules/proxy-gateway/playground/playground.schema';
import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  start: vi.fn(),
  status: vi.fn(),
  toast: vi.fn(),
  cloudAccounts: [] as CloudAccountView[],
  config: { model_visibility: {} as Record<string, boolean>, proxy: { port: 8045 } },
}));
vi.mock('@/ipc/manager', () => ({
  ipc: {
    client: {
      gateway: { playground: { execute: mocks.execute }, start: mocks.start, status: mocks.status },
    },
  },
}));
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('@/modules/cloud-account/hooks/useCloudAccounts', () => ({
  useCloudAccounts: () => ({ data: mocks.cloudAccounts }),
}));
vi.mock('@/modules/config/hooks/useAppConfig', () => ({
  useAppConfig: () => ({ config: mocks.config }),
}));

import { PlaygroundDualView } from '@/modules/proxy-gateway/playground/components/PlaygroundDualView';
import { PlaygroundAccountBenchmark } from '@/modules/proxy-gateway/playground/components/PlaygroundAccountBenchmark';
import { PlaygroundPage } from '@/modules/proxy-gateway/playground/PlaygroundPage';
import { PlaygroundResponseCard } from '@/modules/proxy-gateway/playground/components/PlaygroundResponseCard';
import { PlaygroundCompareView } from '@/modules/proxy-gateway/playground/components/PlaygroundCompareView';

const i18n = createInstance();
const account: CloudAccountView = {
  id: 'account-a',
  email: 'a@example.com',
  provider: 'google',
  created_at: 1,
  last_used: 1,
  proxy_configured: false,
  quota: {
    models: {
      'gemini-3-flash': { percentage: 100, resetTime: '' },
      'claude-sonnet-4-6': { percentage: 100, resetTime: '' },
    },
  },
};
const result = (content: string): PlaygroundExecuteResult => ({
  success: true,
  content,
  model: 'gemini-3-flash',
  durationMs: 1000,
  status: 200,
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function mount(element: ReturnType<typeof createElement>) {
  return render(createElement(I18nextProvider, { i18n }, element));
}
beforeAll(async () => {
  await i18n.init({
    lng: 'en',
    fallbackLng: 'en',
    resources: { en: { translation: en }, 'zh-CN': { translation: zhCN } },
  });
});
beforeEach(async () => {
  vi.resetAllMocks();
  mocks.cloudAccounts = [];
  mocks.config = { model_visibility: {}, proxy: { port: 8045 } };
  localStorage.clear();
  await i18n.changeLanguage('en');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Playground lifecycle', () => {
  it('explains empty account choices in comparison and benchmark tabs', async () => {
    mocks.status.mockResolvedValue({ running: false });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mount(createElement(QueryClientProvider, { client }, createElement(PlaygroundPage)));
    fireEvent.keyDown(screen.getByRole('tab', { name: en.playground['tab-single'] }), {
      key: 'ArrowRight',
    });
    await screen.findByText(en.cloud.list.noAccounts);
    expect(
      screen.getByRole('button', { name: en.playground['select-all'] }).hasAttribute('disabled'),
    ).toBe(true);
    fireEvent.keyDown(screen.getByRole('tab', { name: en.playground['tab-compare'] }), {
      key: 'ArrowRight',
    });
    await screen.findByText(en.cloud.list.noAccounts);
    expect(
      screen
        .getByRole('combobox', { name: en.playground['target-account'] })
        .hasAttribute('disabled'),
    ).toBe(true);
  });

  it.each(['en', 'zh-CN'])(
    'uses %s for default and preset prompts without overwriting edits',
    async (language) => {
      await i18n.changeLanguage(language);
      const copy = language === 'zh-CN' ? zhCN.playground : en.playground;
      mount(
        createElement(PlaygroundDualView, {
          accounts: [account],
          baseUrl: 'http://localhost:8045',
        }),
      );
      const prompt = screen.getByRole('textbox', { name: copy.prompt });
      expect(prompt.getAttribute('value') ?? prompt.textContent).toBe(copy['dual-default-prompt']);
      fireEvent.click(screen.getByRole('button', { name: copy.presets.reasoning }));
      expect(prompt.textContent).toBe(copy['preset-prompts'].reasoning);
      fireEvent.change(prompt, { target: { value: 'My custom prompt' } });
      await act(async () => {
        await i18n.changeLanguage(language === 'zh-CN' ? 'en' : 'zh-CN');
      });
      expect(prompt.textContent).toBe('My custom prompt');
    },
  );

  it('restores the Chinese benchmark prompt and builds a localized report with raw model names', async () => {
    await i18n.changeLanguage('zh-CN');
    mount(createElement(PlaygroundAccountBenchmark, { accounts: [account] }));
    const prompt = screen.getByRole('textbox', { name: '评测提示词' });
    expect(prompt.textContent).toBe(zhCN.playground['benchmark-default-prompt']);
    fireEvent.change(prompt, { target: { value: 'Custom probe' } });
    fireEvent.click(screen.getByRole('button', { name: '恢复默认提示词' }));
    expect(prompt.textContent).toBe(zhCN.playground['benchmark-default-prompt']);
    expect(
      buildBenchmarkReport(
        [
          {
            modelId: 'model-a',
            modelName: 'Model | A',
            status: 'success',
            samples: [
              {
                status: 'success',
                httpStatus: 200,
                firstTextDeltaMs: 250,
                generationTokensPerSec: 40,
                e2eTokensPerSec: 30,
                promptTokens: 10,
                completionTokens: 20,
              },
            ],
            medianFirstTextMs: 250,
            medianGenerationTokensPerSec: 40,
          },
          {
            modelId: 'model-b',
            modelName: 'Model B',
            status: 'error',
            samples: [{ status: 'error', httpStatus: 429 }],
          },
          { modelId: 'model-c', modelName: 'Model C', status: 'skipped', samples: [] },
        ],
        'Test | Account & Co',
        i18n.t,
      ),
    ).toBe(
      [
        '### Test \\| Account & Co 的模型评测结果',
        '**已测模型:** 2 | **成功:** 1 | **失败:** 1',
        '',
        '| 模型 | 状态 | 首段文本中位数 (秒) | 首段文本 P95 (秒) | 生成速度中位数 (tok/s) | 生成速度 P95 (tok/s) | 样本数 | Token 数（输入 / 输出） |',
        '|---|---|---|---|---|---|---|---|',
        '| Model \\| A | HTTP 200 | 0.3 | 至少需要 3 个样本 | 40.0 | 至少需要 3 个样本 | 1/1 | 10 / 20 |',
        '| Model B | HTTP 429 | - | - | - | - | 0/1 | - / - |',
      ].join('\n'),
    );
  });

  it('shows the insufficient-samples state for both p95 benchmark metrics', () => {
    mount(
      createElement(BenchmarkResults, {
        accountName: 'Test account',
        rows: [
          {
            modelId: 'model-a',
            modelName: 'Model A',
            status: 'success',
            samples: [
              {
                status: 'success',
                firstTextDeltaMs: 250,
                generationTokensPerSec: 40,
              },
            ],
            medianFirstTextMs: 250,
            medianGenerationTokensPerSec: 40,
          },
        ],
      }),
    );

    expect(
      screen.getAllByText(i18n.t('playground.insufficient-samples', { count: 3 })),
    ).toHaveLength(2);
  });

  it('limits a comparison to the supported number of accounts', () => {
    const accounts = Array.from({ length: 12 }, (_, index) => ({
      ...account,
      id: 'account-' + index,
      email: 'account-' + index + '@example.com',
    }));
    const compare = vi.fn();
    mount(
      createElement(PlaygroundCompareView, {
        accounts,
        selectedModel: 'gemini-3-flash',
        onSelectModel: vi.fn(),
        prompt: 'Hi',
        onChangePrompt: vi.fn(),
        isLoading: false,
        onRunCompare: compare,
        compareResults: [],
        baseUrl: 'http://localhost:8045',
      }),
    );
    expect(screen.queryAllByRole('checkbox', { checked: true })).toHaveLength(0);
    expect(screen.getByText(/Up to 8 accounts per comparison/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en.playground['select-all'] }));
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(8);
    const overflow = screen.getByRole('checkbox', { name: accounts[10].email });
    expect(overflow.hasAttribute('disabled')).toBe(true);
    fireEvent.click(overflow);
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(8);
    fireEvent.click(screen.getByRole('button', { name: en.playground['run-comparison'] }));
    expect(compare).toHaveBeenLastCalledWith(accounts.slice(0, 8).map((entry) => entry.id));
    fireEvent.click(screen.getByRole('checkbox', { name: accounts[0].email }));
    fireEvent.click(screen.getByRole('button', { name: en.playground['run-comparison'] }));
    expect(compare).toHaveBeenLastCalledWith(accounts.slice(1, 8).map((entry) => entry.id));
    fireEvent.click(screen.getByRole('button', { name: en.playground['clear-all'] }));
    expect(screen.getAllByRole('checkbox', { checked: false })).toHaveLength(12);
    expect(
      screen
        .getByRole('button', { name: en.playground['run-comparison'] })
        .hasAttribute('disabled'),
    ).toBe(true);
  });

  it('toggles each comparison account once through its checkbox or label', () => {
    mount(
      createElement(PlaygroundCompareView, {
        accounts: [account],
        selectedModel: 'gemini-3-flash',
        onSelectModel: vi.fn(),
        prompt: 'Hi',
        onChangePrompt: vi.fn(),
        isLoading: false,
        onRunCompare: vi.fn(),
        compareResults: [],
        baseUrl: 'http://localhost:8045',
      }),
    );
    const checkbox = screen.getByRole('checkbox');
    expect(checkbox.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(checkbox);
    expect(checkbox.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByText(account.email));
    expect(checkbox.getAttribute('aria-checked')).toBe('false');
  });

  it('renders google account avatar images when available', () => {
    const accountWithAvatar: CloudAccountView = {
      ...account,
      avatar_url: 'https://lh3.googleusercontent.com/a/test-avatar',
    };
    mount(
      createElement(PlaygroundResponseCard, {
        result: result('answer with avatar'),
        selectedAccountEmail: accountWithAvatar.email,
        accountAvatarUrl: accountWithAvatar.avatar_url ?? undefined,
        baseUrl: 'http://localhost:8045',
      }),
    );
    const image = screen.getByRole('img');
    expect(image.getAttribute('src')).toBe('https://lh3.googleusercontent.com/a/test-avatar');
  });

  it('cancels an outstanding benchmark jitter timer on unmount', async () => {
    mocks.execute.mockResolvedValue(result('first'));
    const view = mount(createElement(PlaygroundAccountBenchmark, { accounts: [account] }));
    fireEvent.change(screen.getByLabelText(`${en.playground['min-delay']} (ms)`), {
      target: { value: '10000' },
    });
    fireEvent.change(screen.getByLabelText(`${en.playground['max-delay']} (ms)`), {
      target: { value: '10000' },
    });
    const timer = vi.spyOn(globalThis, 'setTimeout');
    const clear = vi.spyOn(globalThis, 'clearTimeout');
    fireEvent.click(screen.getByRole('button', { name: en.playground['run-benchmark'] }));
    await waitFor(() => expect(timer.mock.calls.some((call) => call[1] === 10000)).toBe(true));
    const index = timer.mock.calls.findIndex((call) => call[1] === 10000);
    const handle = timer.mock.results[index].value;
    view.unmount();
    await act(async () => undefined);
    expect(clear).toHaveBeenCalledWith(handle);
    expect(mocks.execute).toHaveBeenCalledTimes(3);
  });

  it('shows an explicit not-measured state instead of inventing a speed', () => {
    mount(
      createElement(PlaygroundResponseCard, {
        result: result('plain answer'),
        baseUrl: 'http://localhost:8045',
      }),
    );
    expect(screen.getByText(en.playground['first-text'])).toBeTruthy();
    expect(screen.getByText(en.playground['first-byte'])).toBeTruthy();
    expect(screen.getAllByText(en.playground['not-measured']).length).toBeGreaterThanOrEqual(4);
  });

  it('ignores old dual responses and finalizers after Stop and a new Run', async () => {
    const oldA = deferred<PlaygroundExecuteResult>();
    const oldB = deferred<PlaygroundExecuteResult>();
    const newA = deferred<PlaygroundExecuteResult>();
    const newB = deferred<PlaygroundExecuteResult>();
    mocks.execute
      .mockReturnValueOnce(oldA.promise)
      .mockReturnValueOnce(oldB.promise)
      .mockReturnValueOnce(newA.promise)
      .mockReturnValueOnce(newB.promise);
    mount(
      createElement(PlaygroundDualView, { accounts: [account], baseUrl: 'http://localhost:8045' }),
    );
    fireEvent.click(screen.getByRole('button', { name: en.playground['run-dual'] }));
    const oldSignal: AbortSignal = mocks.execute.mock.calls[0][1].signal;
    fireEvent.click(screen.getByRole('button', { name: en.playground.stop }));
    expect(oldSignal.aborted).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: en.playground['run-dual'] }));
    await act(async () => {
      oldA.resolve(result('stale A'));
      oldB.resolve(result('stale B'));
    });
    expect(screen.queryByText('stale A')).toBeNull();
    expect(screen.getByRole('button', { name: en.playground.stop })).toBeTruthy();
    await act(async () => {
      newA.resolve(result('current A'));
      newB.resolve(result('current B'));
    });
    expect(screen.getByText('current A')).toBeTruthy();
    expect(screen.getByText('current B')).toBeTruthy();
  });

  it('keeps compare result cards in selected-account order as requests finish', async () => {
    const accounts = ['account-a', 'account-b'].map((id) => ({
      ...account,
      id,
      email: `${id}@example.com`,
    }));
    const first = deferred<PlaygroundExecuteResult>();
    const second = deferred<PlaygroundExecuteResult>();
    mocks.cloudAccounts = accounts;
    mocks.status.mockResolvedValue({
      running: true,
      port: 8045,
      base_url: 'http://localhost:8045',
      active_accounts: 2,
    });
    mocks.execute.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    mount(createElement(QueryClientProvider, { client }, createElement(PlaygroundPage)));
    fireEvent.keyDown(screen.getByRole('tab', { name: en.playground['tab-single'] }), {
      key: 'ArrowRight',
    });
    await screen.findByRole('checkbox', { name: accounts[0].email });
    fireEvent.click(screen.getByRole('checkbox', { name: accounts[0].email }));
    fireEvent.click(screen.getByRole('checkbox', { name: accounts[1].email }));
    fireEvent.click(screen.getByRole('button', { name: en.playground['run-comparison'] }));

    await act(async () => {
      second.resolve({ ...result('second'), attributedAccountId: accounts[1].id });
    });
    await act(async () => {
      first.resolve({ ...result('first'), attributedAccountId: accounts[0].id });
    });

    const firstCardContent = screen.getByText('first');
    const secondCardContent = screen.getByText('second');
    expect(
      firstCardContent.compareDocumentPosition(secondCardContent) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    client.clear();
  });

  it('does not abort a completed dual run when starting another run', async () => {
    mocks.execute.mockResolvedValue(result('completed'));
    mount(
      createElement(PlaygroundDualView, { accounts: [account], baseUrl: 'http://localhost:8045' }),
    );

    fireEvent.click(screen.getByRole('button', { name: en.playground['run-dual'] }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: en.playground.stop })).toBeNull(),
    );
    const completedSignals = mocks.execute.mock.calls.map((call) => call[1].signal as AbortSignal);

    fireEvent.click(screen.getByRole('button', { name: en.playground['run-dual'] }));

    expect(completedSignals.every((signal) => !signal.aborted)).toBe(true);
  });

  it('aborts benchmark on unmount and never dispatches the next model', async () => {
    const pending = deferred<PlaygroundExecuteResult>();
    mocks.execute.mockReturnValue(pending.promise);
    const view = mount(createElement(PlaygroundAccountBenchmark, { accounts: [account] }));
    fireEvent.click(screen.getByRole('button', { name: en.playground['run-benchmark'] }));
    const signal: AbortSignal = mocks.execute.mock.calls[0][1].signal;
    view.unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => pending.resolve(result('late')));
    expect(mocks.execute).toHaveBeenCalledTimes(1);
  });

  it('stops benchmark immediately and marks remaining models skipped', async () => {
    const pending = deferred<PlaygroundExecuteResult>();
    mocks.execute.mockReturnValue(pending.promise);
    mount(createElement(PlaygroundAccountBenchmark, { accounts: [account] }));
    fireEvent.click(screen.getByRole('button', { name: en.playground['run-benchmark'] }));
    fireEvent.click(screen.getByRole('button', { name: en.playground['stop-benchmark'] }));
    expect(mocks.execute.mock.calls[0][1].signal.aborted).toBe(true);
    expect(screen.getAllByText(en.playground.skipped)).toHaveLength(2);
    await act(async () => pending.resolve(result('late')));
    expect(screen.queryByText('late')).toBeNull();
    expect(mocks.execute).toHaveBeenCalledTimes(1);
  });

  it('derives the default model selection when quota arrives after mount', () => {
    const view = mount(
      createElement(PlaygroundAccountBenchmark, { accounts: [{ ...account, quota: undefined }] }),
    );
    view.rerender(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(PlaygroundAccountBenchmark, { accounts: [account] }),
      ),
    );
    expect(
      screen.getByRole('checkbox', { name: 'gemini-3-flash' }).getAttribute('aria-checked'),
    ).toBe('true');
  });

  it('copies the original request even after the result model changes', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(writeText);
    mount(
      createElement(PlaygroundResponseCard, {
        baseUrl: 'http://localhost:8045',
        result: {
          ...result('output'),
          request: {
            model: 'requested-model',
            prompt: 'Original prompt',
            maxTokens: 128,
            temperature: 0.2,
            reasoningEffort: 'off',
          },
        },
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: en.playground['copy-curl'] }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toContain('Original prompt');
    expect(writeText.mock.calls[0][0]).toContain('"max_tokens":128');
    expect(writeText.mock.calls[0][0]).not.toContain('"content":"Hello"');
  });

  it('renders and toggles only-visible-models filter in playground page', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    mocks.status.mockResolvedValue({
      running: true,
      port: 8045,
      base_url: 'http://localhost:8045',
      active_accounts: 1,
    });
    mount(createElement(QueryClientProvider, { client }, createElement(PlaygroundPage)));
    const toggle = screen.getByRole('switch', {
      name: new RegExp(en.playground['only-visible-models']),
    });
    expect(toggle).toBeTruthy();
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
  });

  it('filters hidden model options without restoring them when none are visible', async () => {
    const hiddenAccount: CloudAccountView = {
      ...account,
      quota: {
        models: {
          'gemini-3-flash': { percentage: 100, resetTime: '' },
          'claude-sonnet-4-6-thinking': { percentage: 100, resetTime: '' },
        },
      },
    };
    const allHiddenConfig = {
      model_visibility: {
        'gemini-3-flash': false,
        'claude-sonnet-4-6-thinking': false,
      },
      proxy: { port: 8045 },
    };
    mocks.cloudAccounts = [hiddenAccount];
    mocks.config = allHiddenConfig;
    mocks.status.mockResolvedValue({
      running: true,
      port: 8045,
      base_url: 'http://localhost:8045',
      active_accounts: 1,
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    mount(createElement(QueryClientProvider, { client }, createElement(PlaygroundPage)));

    expect(await screen.findByText('0/2')).toBeTruthy();
    expect(screen.getByRole('button', { name: en.playground.send }).hasAttribute('disabled')).toBe(
      true,
    );
    fireEvent.click(screen.getByRole('combobox', { name: en.playground.model }));
    expect(screen.queryByRole('option', { name: /gemini-3-flash/i })).toBeNull();
    expect(screen.queryByRole('option', { name: /claude-sonnet-4-6/i })).toBeNull();
    client.clear();
  });
});

describe('Playground gateway start', () => {
  it('requires first-use consent and reports an unsuccessful start without a success toast', async () => {
    mocks.status.mockResolvedValue({
      running: false,
      port: 8045,
      base_url: '',
      active_accounts: 0,
    });
    mocks.start.mockResolvedValue({
      success: false,
      reason: 'address-in-use',
      port: 8045,
      message: 'Port unavailable',
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const view = mount(
      createElement(QueryClientProvider, { client }, createElement(PlaygroundPage)),
    );
    fireEvent.click(await screen.findByRole('button', { name: en.playground['start-gateway'] }));
    expect(screen.getByRole('dialog', { name: en.proxy['risk-confirmation'].title })).toBeTruthy();
    expect(mocks.start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: en.proxy['risk-confirmation'].confirm }));
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: en.playground['gateway-start-failed'],
          variant: 'destructive',
        }),
      ),
    );
    expect(mocks.toast).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: en.playground['gateway-started'] }),
    );
    view.unmount();
    client.clear();
  });
});
