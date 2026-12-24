import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/localization/en';
import type { CloudAccountView } from '@/modules/cloud-account/services/cloud-account-view';
import type { PlaygroundExecuteResult } from '@/modules/proxy-gateway/playground/playground.schema';
import type { BenchmarkModelRow } from '@/modules/proxy-gateway/playground/types';
import { PlaygroundAccountBenchmark } from '@/modules/proxy-gateway/playground/components/PlaygroundAccountBenchmark';
import { PlaygroundCompareView } from '@/modules/proxy-gateway/playground/components/PlaygroundCompareView';
import { PlaygroundControls } from '@/modules/proxy-gateway/playground/components/PlaygroundControls';
import { PlaygroundDualView } from '@/modules/proxy-gateway/playground/components/PlaygroundDualView';
import { PlaygroundResponseCard } from '@/modules/proxy-gateway/playground/components/PlaygroundResponseCard';
import { BenchmarkResults } from '@/modules/proxy-gateway/playground/components/benchmark/BenchmarkResults';
import { buildBenchmarkReport } from '@/modules/proxy-gateway/playground/components/benchmark/benchmark-export';

const mocks = vi.hoisted(() => ({ execute: vi.fn(), toast: vi.fn() }));
vi.mock('@/ipc/manager', () => ({
  ipc: { client: { gateway: { playground: { execute: mocks.execute } } } },
}));
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));

const i18n = createInstance();
const models = [
  { id: 'model-a', name: 'Model A' },
  { id: 'model-b', name: 'Model B' },
];
const account: CloudAccountView = {
  id: 'account-a',
  email: 'fixture@example.com',
  provider: 'google',
  created_at: 1,
  last_used: 1,
  proxy_configured: false,
  quota: { models: { 'model-a': { percentage: 100, resetTime: '' } } },
};
const response: PlaygroundExecuteResult = {
  success: true,
  content: 'Completed response',
  model: 'model-a',
  durationMs: 1000,
  firstTextDeltaMs: 200,
  generationTokensPerSec: 40,
  promptTokens: 10,
  completionTokens: 20,
  status: 200,
};

function localized(element: ReactElement) {
  return <I18nextProvider i18n={i18n}>{element}</I18nextProvider>;
}

beforeAll(async () => {
  await i18n.init({ lng: 'en', resources: { en: { translation: en } } });
});
beforeEach(() => {
  vi.resetAllMocks();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Playground model visibility', () => {
  it.each([true, false])('honors an all-hidden benchmark catalog with the filter %s', (enabled) => {
    render(
      localized(
        <PlaygroundAccountBenchmark
          accounts={[account]}
          onlyVisibleModels={enabled}
          modelVisibility={{ 'model-a': false }}
        />,
      ),
    );
    expect(screen.queryAllByRole('checkbox')).toHaveLength(enabled ? 0 : 1);
    expect(
      screen.getByRole('button', { name: en.playground['run-benchmark'] }).hasAttribute('disabled'),
    ).toBe(enabled);
  });

  it('uses normalized visibility IDs in the benchmark', () => {
    render(
      localized(
        <PlaygroundAccountBenchmark
          accounts={[
            {
              ...account,
              quota: {
                models: {
                  'model-a': { percentage: 100, resetTime: '' },
                  'model-b': { percentage: 100, resetTime: '' },
                },
              },
            },
          ]}
          onlyVisibleModels
          modelVisibility={{ 'models/MODEL-A': false }}
        />,
      ),
    );
    expect(screen.queryByRole('checkbox', { name: 'model-a' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'model-b' })).toBeTruthy();
  });

  it('removes hidden models from an explicit benchmark selection', () => {
    const view = render(localized(<PlaygroundAccountBenchmark accounts={[account]} />));
    fireEvent.click(screen.getByRole('button', { name: en.playground['select-all'] }));
    view.rerender(
      localized(
        <PlaygroundAccountBenchmark
          accounts={[account]}
          onlyVisibleModels
          modelVisibility={{ 'model-a': false }}
        />,
      ),
    );
    expect(
      screen.getByRole('button', { name: en.playground['run-benchmark'] }).hasAttribute('disabled'),
    ).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('0 model(s) × 3 run(s)');
  });

  it('does not run an account comparison without a visible model', () => {
    const compare = vi.fn();
    render(
      localized(
        <PlaygroundCompareView
          accounts={[account]}
          selectedModel="model-a"
          onSelectModel={vi.fn()}
          prompt="Probe"
          onChangePrompt={vi.fn()}
          isLoading={false}
          onRunCompare={compare}
          compareResults={[]}
          baseUrl="http://localhost:8045"
          availableModels={[]}
        />,
      ),
    );
    fireEvent.click(screen.getByRole('checkbox'));
    const run = screen.getByRole('button', { name: en.playground['run-comparison'] });
    expect(run.hasAttribute('disabled')).toBe(true);
    fireEvent.click(run);
    expect(compare).not.toHaveBeenCalled();
  });

  it('reselects visible models when a dual comparison catalog changes', async () => {
    mocks.execute.mockResolvedValue(response);
    const view = render(
      localized(
        <PlaygroundDualView
          accounts={[account]}
          availableModels={models}
          baseUrl="http://localhost:8045"
        />,
      ),
    );
    view.rerender(
      localized(
        <PlaygroundDualView
          accounts={[account]}
          availableModels={[models[1]]}
          baseUrl="http://localhost:8045"
        />,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: en.playground['run-dual'] }));
    await waitFor(() => expect(mocks.execute).toHaveBeenCalledTimes(2));
    expect(mocks.execute.mock.calls.map(([input]) => input.model)).toEqual(['model-b', 'model-b']);
  });

  it('disables dual comparison and its keyboard shortcut when all models are hidden', () => {
    render(
      localized(
        <PlaygroundDualView
          accounts={[account]}
          availableModels={[]}
          baseUrl="http://localhost:8045"
        />,
      ),
    );
    expect(
      screen.getByRole('button', { name: en.playground['run-dual'] }).hasAttribute('disabled'),
    ).toBe(true);
    fireEvent.keyDown(screen.getByRole('textbox', { name: en.playground.prompt }), {
      key: 'Enter',
      ctrlKey: true,
    });
    expect(mocks.execute).not.toHaveBeenCalled();
  });
});

describe('Benchmark partial results', () => {
  it('retains and exports completed samples when stopped during the next iteration', async () => {
    let resolvePending!: (value: PlaygroundExecuteResult) => void;
    const pending = new Promise<PlaygroundExecuteResult>((resolve) => {
      resolvePending = resolve;
    });
    mocks.execute
      .mockResolvedValueOnce(response)
      .mockResolvedValueOnce(response)
      .mockReturnValueOnce(pending);
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    render(localized(<PlaygroundAccountBenchmark accounts={[account]} />));
    fireEvent.click(screen.getByRole('button', { name: en.playground['run-benchmark'] }));
    await waitFor(() => expect(mocks.execute).toHaveBeenCalledTimes(3));
    fireEvent.click(screen.getByRole('button', { name: en.playground['stop-benchmark'] }));
    expect(mocks.execute.mock.calls[2][1].signal.aborted).toBe(true);
    expect(screen.getByText('2/2')).toBeTruthy();
    expect(screen.getAllByText('40.0 tok/s').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: en.playground['copy-markdown'] }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toContain('| 2/2 | 10 / 20 |');
    await act(async () => resolvePending({ ...response, content: 'Cancelled result' }));
    expect(screen.queryByText('Cancelled result')).toBeNull();
    expect(mocks.execute).toHaveBeenCalledTimes(3);
  });

  it('uses the same final sample status and token counts in the table and export', () => {
    const row: BenchmarkModelRow = {
      modelId: 'model-a',
      modelName: 'Model A',
      status: 'success',
      samples: [
        { status: 'success', httpStatus: 200, promptTokens: 10, completionTokens: 20 },
        { status: 'error', httpStatus: 429, error: 'Quota exhausted' },
        { status: 'error', httpStatus: 429, error: 'Quota exhausted' },
      ],
    };
    render(localized(<BenchmarkResults rows={[row]} accountName="Fixture" />));
    expect(screen.getByText('HTTP 429')).toBeTruthy();
    const report = buildBenchmarkReport([row], 'Fixture', i18n.t);
    expect(report).toContain('| Model A | HTTP 429 |');
    expect(report).toContain('| 1/3 | - / - |');
  });
});

describe('Playground on-demand disclosures', () => {
  it('collapses thinking process by default and reveals it on toggle', () => {
    render(
      localized(
        <PlaygroundResponseCard
          result={{ ...response, thinkingContent: 'Step-by-step reasoning trace' }}
          sideLabel={en.playground['model-a']}
          baseUrl="http://localhost:8045"
        />,
      ),
    );
    const toggle = screen.getByRole('button', {
      name: new RegExp(en.playground['thinking-process']),
    });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Step-by-step reasoning trace')).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Step-by-step reasoning trace')).toBeTruthy();
  });

  it('keeps dual model selectors visible and toggles advanced parameters on demand', () => {
    const { container } = render(
      localized(
        <PlaygroundDualView
          accounts={[account]}
          availableModels={models}
          baseUrl="http://localhost:8045"
        />,
      ),
    );
    const modelASelector = container.querySelector('#model-a');
    const modelBSelector = container.querySelector('#model-b');
    expect(modelASelector).not.toBeNull();
    expect(modelBSelector).not.toBeNull();
    expect(modelASelector?.closest('.lg\\:grid-cols-2')).toBe(
      modelBSelector?.closest('.lg\\:grid-cols-2'),
    );
    const advanced = screen.getByRole('button', { name: en.playground['advanced-settings'] });
    expect(advanced.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByLabelText(en.playground['system-prompt'])).toBeNull();
    fireEvent.click(advanced);
    expect(advanced.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByLabelText(en.playground['system-prompt'])).toBeTruthy();
  });
});

describe('Benchmark empty-account and copy-state regressions', () => {
  it('renders fallback models without crashing when no accounts exist', () => {
    render(localized(<PlaygroundAccountBenchmark accounts={[]} availableModels={models} />));
    expect(screen.getByLabelText(en.playground['target-account'])).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Model A' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.getByRole('checkbox', { name: 'Model B' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    const run = screen.getByRole('button', { name: en.playground['run-benchmark'] });
    expect(run.hasAttribute('disabled')).toBe(true);
    fireEvent.click(run);
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('stays safe when accounts become empty after an explicit selection', () => {
    const view = render(localized(<PlaygroundAccountBenchmark accounts={[account]} />));
    fireEvent.click(screen.getByRole('button', { name: en.playground['clear-all'] }));
    view.rerender(localized(<PlaygroundAccountBenchmark accounts={[]} availableModels={models} />));
    expect(
      screen.getByRole('button', { name: en.playground['run-benchmark'] }).hasAttribute('disabled'),
    ).toBe(true);
    expect(screen.getByRole('checkbox', { name: 'Model A' }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('renders safely with no accounts and no available models', () => {
    render(localized(<PlaygroundAccountBenchmark accounts={[]} />));
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(
      screen.getByRole('button', { name: en.playground['run-benchmark'] }).hasAttribute('disabled'),
    ).toBe(true);
  });

  it('clears the copied state immediately when a subsequent report copy fails', async () => {
    const row: BenchmarkModelRow = {
      modelId: 'model-a',
      modelName: 'Model A',
      status: 'success',
      samples: [{ status: 'success', httpStatus: 200, promptTokens: 10, completionTokens: 20 }],
    };
    const writeText = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Clipboard unavailable'));
    render(localized(<BenchmarkResults rows={[row]} accountName="Fixture" />));

    fireEvent.click(screen.getByRole('button', { name: en.playground['copy-markdown'] }));
    const copiedButton = await screen.findByRole('button', {
      name: en.playground['report-copied'],
    });
    expect(screen.queryByRole('alert')).toBeNull();

    fireEvent.click(copiedButton);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(en.playground['request-error']);
    expect(screen.queryByRole('button', { name: en.playground['report-copied'] })).toBeNull();
    expect(screen.getByRole('button', { name: en.playground['copy-markdown'] })).toBeTruthy();
    expect(writeText).toHaveBeenCalledTimes(2);
  });
});

describe('Playground searchable model picker and advanced parameters', () => {
  const catalog = Array.from({ length: 22 }, (_, index) => ({
    id: `vendor-model-${String(index + 1).padStart(2, '0')}`,
    name: index === 14 ? 'Gemini Special 15' : `Model Option ${String(index + 1).padStart(2, '0')}`,
  }));

  function renderControls(
    overrides: {
      selectedModel?: string;
      onSelectModel?: (model: string) => void;
      availableModels?: Array<{ id: string; name: string }>;
    } = {},
  ) {
    return render(
      localized(
        <PlaygroundControls
          accounts={[account]}
          selectedAccountId="auto"
          onSelectAccount={vi.fn()}
          selectedModel={overrides.selectedModel ?? catalog[2].id}
          onSelectModel={overrides.onSelectModel ?? vi.fn()}
          prompt="Hello"
          onChangePrompt={vi.fn()}
          systemPrompt=""
          onChangeSystemPrompt={vi.fn()}
          temperature={0.7}
          onChangeTemperature={vi.fn()}
          maxTokens={2048}
          onChangeMaxTokens={vi.fn()}
          reasoningEffort="default"
          onChangeReasoningEffort={vi.fn()}
          isLoading={false}
          onRun={vi.fn()}
          availableModels={overrides.availableModels ?? catalog}
        />,
      ),
    );
  }

  it('preserves catalog order, highlights selected model, clamps popup height, and filters by name or ID', () => {
    const onSelectModel = vi.fn();
    renderControls({ onSelectModel });

    const trigger = screen.getByRole('combobox', { name: en.playground.model });
    fireEvent.click(trigger);

    const listbox = screen.getByRole('listbox', { name: en.playground.model });
    expect(listbox.className).toContain('overflow-y-auto');
    const popup = listbox.parentElement;
    expect(popup).not.toBeNull();
    const maxHeight = Number.parseFloat(popup?.style.maxHeight ?? '0');
    expect(maxHeight).toBeGreaterThan(0);
    expect(maxHeight).toBeLessThanOrEqual(320);

    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(22);
    expect(options.map((el) => el.textContent)).toEqual(
      catalog.map((item) => `${item.name}${item.id}`),
    );
    expect(options[2].getAttribute('aria-selected')).toBe('true');

    const search = screen.getByRole('textbox', {
      name: en.settings.autoSwitchModels.searchPlaceholder,
    });
    expect(document.activeElement).toBe(search);

    fireEvent.change(search, { target: { value: 'gemini special' } });
    const byName = screen.getAllByRole('option');
    expect(byName).toHaveLength(1);
    expect(byName[0].textContent).toContain('Gemini Special 15');

    fireEvent.change(search, { target: { value: 'vendor-model-2' } });
    const byId = screen.getAllByRole('option');
    expect(byId.map((el) => el.textContent)).toEqual([
      `${catalog[19].name}${catalog[19].id}`,
      `${catalog[20].name}${catalog[20].id}`,
      `${catalog[21].name}${catalog[21].id}`,
    ]);

    const clearButton = screen.getByRole('button', {
      name: en['session-activity']['clear-search'],
    });
    fireEvent.click(clearButton);
    expect((search as HTMLInputElement).value).toBe('');
    expect(document.activeElement).toBe(search);
    expect(screen.getAllByRole('option')).toHaveLength(22);

    fireEvent.change(search, { target: { value: 'does-not-exist' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText(en.settings.autoSwitchModels.noModelsFound)).toBeTruthy();
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onSelectModel).not.toHaveBeenCalled();
  });

  it('supports keyboard navigation, Enter selection, Escape dismissal, and restores focus to trigger', () => {
    const onSelectModel = vi.fn();
    renderControls({ onSelectModel });

    const trigger = screen.getByRole('combobox', { name: en.playground.model });
    fireEvent.click(trigger);

    const search = screen.getByRole('textbox', {
      name: en.settings.autoSwitchModels.searchPlaceholder,
    });
    fireEvent.change(search, { target: { value: 'vendor-model-0' } });
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(9);
    expect(search.getAttribute('aria-activedescendant')).toBe(options[0].id);

    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(search.getAttribute('aria-activedescendant')).toBe(options[1].id);
    fireEvent.keyDown(search, { key: 'ArrowUp' });
    expect(search.getAttribute('aria-activedescendant')).toBe(options[0].id);
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'Enter' });

    expect(onSelectModel).toHaveBeenCalledWith(catalog[1].id);
    expect(screen.queryByRole('listbox', { name: en.playground.model })).toBeNull();
    expect(document.activeElement).toBe(trigger);

    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const reopenedSearch = screen.getByRole('textbox', {
      name: en.settings.autoSwitchModels.searchPlaceholder,
    });
    fireEvent.change(reopenedSearch, { target: { value: 'gemini' } });
    fireEvent.keyDown(reopenedSearch, { key: 'Escape' });

    expect(onSelectModel).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('listbox', { name: en.playground.model })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('filters and selects models in Compare and independently in Dual views', async () => {
    const onSelectCompareModel = vi.fn();
    const compareView = render(
      localized(
        <PlaygroundCompareView
          accounts={[account]}
          selectedModel={catalog[0].id}
          onSelectModel={onSelectCompareModel}
          prompt="Probe"
          onChangePrompt={vi.fn()}
          isLoading={false}
          onRunCompare={vi.fn()}
          compareResults={[]}
          baseUrl="http://localhost:8045"
          availableModels={catalog}
        />,
      ),
    );
    fireEvent.click(screen.getByRole('combobox', { name: en.playground.model }));
    fireEvent.change(
      screen.getByRole('textbox', { name: en.settings.autoSwitchModels.searchPlaceholder }),
      { target: { value: 'vendor-model-15' } },
    );
    fireEvent.click(screen.getByRole('option', { name: /Gemini Special 15/ }));
    expect(onSelectCompareModel).toHaveBeenCalledWith(catalog[14].id);
    compareView.unmount();

    mocks.execute.mockResolvedValue(response);
    const { container } = render(
      localized(
        <PlaygroundDualView
          accounts={[account]}
          availableModels={catalog}
          baseUrl="http://localhost:8045"
        />,
      ),
    );
    const modelATrigger = container.querySelector('#model-a') as HTMLButtonElement;
    const modelBTrigger = container.querySelector('#model-b') as HTMLButtonElement;

    fireEvent.click(modelATrigger);
    fireEvent.change(
      screen.getByRole('textbox', { name: en.settings.autoSwitchModels.searchPlaceholder }),
      { target: { value: 'vendor-model-15' } },
    );
    fireEvent.click(screen.getByRole('option', { name: /Gemini Special 15/ }));

    fireEvent.click(modelBTrigger);
    fireEvent.change(
      screen.getByRole('textbox', { name: en.settings.autoSwitchModels.searchPlaceholder }),
      { target: { value: 'vendor-model-22' } },
    );
    fireEvent.click(screen.getByRole('option', { name: /Model Option 22/ }));

    fireEvent.click(screen.getByRole('button', { name: en.playground['run-dual'] }));
    await waitFor(() => expect(mocks.execute).toHaveBeenCalledTimes(2));
    expect(mocks.execute.mock.calls.map(([input]) => input.model)).toEqual([
      catalog[14].id,
      catalog[21].id,
    ]);
  });

  it('reveals scrollable advanced parameter trays without adding protocol or streaming controls', () => {
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;

    try {
      const controlsView = renderControls();
      const controlsToggle = screen.getByRole('button', {
        name: en.playground['advanced-settings'],
      });
      fireEvent.click(controlsToggle);

      const controlsTrayId = controlsToggle.getAttribute('aria-controls');
      expect(controlsTrayId).toBeTruthy();
      const controlsTray = document.getElementById(controlsTrayId ?? '');
      expect(controlsTray).not.toBeNull();
      expect(controlsTray?.className).toContain('overflow-y-auto');
      expect(screen.getByLabelText(en.playground['system-prompt'])).toBeTruthy();
      expect(screen.getByLabelText(new RegExp(en.playground.temperature))).toBeTruthy();
      expect(screen.getByLabelText(en.playground['max-tokens'])).toBeTruthy();
      expect(screen.getByLabelText(en.playground['reasoning-level'])).toBeTruthy();
      expect(screen.queryByText(/OpenAI|Anthropic|\/v1\/chat\/completions|Streaming/i)).toBeNull();
      expect(scrollIntoView).toHaveBeenCalled();
      controlsView.unmount();

      scrollIntoView.mockClear();
      render(
        localized(
          <PlaygroundDualView
            accounts={[account]}
            availableModels={catalog}
            baseUrl="http://localhost:8045"
          />,
        ),
      );
      const dualToggle = screen.getByRole('button', { name: en.playground['advanced-settings'] });
      fireEvent.click(dualToggle);

      const dualTrayId = dualToggle.getAttribute('aria-controls');
      expect(dualTrayId).toBeTruthy();
      const dualTray = document.getElementById(dualTrayId ?? '');
      expect(dualTray).not.toBeNull();
      expect(dualTray?.className).toContain('overflow-y-auto');
      expect(screen.getByLabelText(en.playground['system-prompt'])).toBeTruthy();
      expect(screen.getByLabelText(new RegExp(en.playground.temperature))).toBeTruthy();
      expect(screen.getByLabelText(en.playground['max-tokens'])).toBeTruthy();
      expect(screen.getByLabelText(en.playground['reasoning-level'])).toBeTruthy();
      expect(screen.queryByText(/OpenAI|Anthropic|\/v1\/chat\/completions|Streaming/i)).toBeNull();
      expect(scrollIntoView).toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView;
    }
  });
});
