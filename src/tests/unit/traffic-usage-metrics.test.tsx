import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TrafficUsageMetrics } from '@/modules/proxy-gateway/traffic-monitor/components/TrafficUsageMetrics';
import type { UsageOverviewMetrics } from '@/modules/proxy-gateway/audit/usage-overview.schema';

const i18nState = vi.hoisted(() => ({
  language: 'en-US' as 'en-US' | 'zh-CN',
}));

const labels: Record<'en-US' | 'zh-CN', Record<string, string>> = {
  'en-US': {
    'traffic.usage-api-cost': 'Estimated API cost (USD)',
    'traffic.usage-observed-tokens': 'Observed tokens',
    'traffic.usage-cache-reads': 'Cache read tokens',
    'traffic.usage-reasoning': 'Reasoning tokens',
    'traffic.usage-requests': 'Requests',
  },
  'zh-CN': {
    'traffic.usage-api-cost': 'API 费用估算（美元）',
    'traffic.usage-observed-tokens': '已观测 Token',
    'traffic.usage-cache-reads': '缓存读取 Token',
    'traffic.usage-reasoning': '推理 Token',
    'traffic.usage-requests': '请求',
  },
};

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: i18nState.language },
    t: (key: string) => labels[i18nState.language][key] ?? key,
  }),
}));

const baseTotals: UsageOverviewMetrics = {
  requests: 63,
  attempts: 63,
  retriedRequests: 2,
  failedRequests: 1,
  incompleteRequests: 0,
  inputTokens: 126_000,
  peakInputTokens: 126_000,
  outputTokens: 6_300,
  cacheReadTokens: 94_500,
  cacheInputTokens: 126_000,
  cacheMeasuredAttempts: 63,
  reasoningTokens: 0,
  reasoningMeasuredAttempts: 0,
  estimatedCostUsd: 0.039375,
  pricedAttempts: 63,
};

beforeEach(() => {
  i18nState.language = 'en-US';
});

afterEach(() => {
  cleanup();
});

it.each([
  {
    language: 'en-US' as const,
    costLabel: 'Estimated API cost (USD)',
    expectedCost: '$0.039375',
  },
  {
    language: 'zh-CN' as const,
    costLabel: 'API 费用估算（美元）',
    expectedCost: 'US$0.039375',
  },
])(
  'keeps $expectedCost intact on one line and allows copy wrapping in $language',
  ({ language, costLabel, expectedCost }) => {
    i18nState.language = language;
    const { container } = render(
      <TrafficUsageMetrics totals={baseTotals} context={false} drill={vi.fn()} />,
    );

    const wrapper = container.firstElementChild;
    expect(wrapper?.classList.contains('@container')).toBe(true);

    const grid = container.querySelector('dl');
    expect(grid?.classList.contains('@[420px]:grid-cols-2')).toBe(true);
    expect(grid?.classList.contains('@[600px]:grid-cols-3')).toBe(true);
    expect(grid?.classList.contains('@[980px]:grid-cols-5')).toBe(true);
    expect(grid?.classList.contains('lg:grid-cols-5')).toBe(false);

    const dt = screen.getByText(costLabel, { selector: 'dt' });
    expect(dt.classList.contains('break-words')).toBe(true);

    const card = dt.parentElement;
    expect(card?.classList.contains('@container')).toBe(true);
    expect(card?.classList.contains('@[420px]:col-span-2')).toBe(true);
    expect(card?.classList.contains('@[980px]:col-span-1')).toBe(true);
    expect(card?.classList.contains('@[600px]:col-span-1')).toBe(false);

    const valueEl = card?.querySelector('dd');
    expect(valueEl?.textContent).toBe(expectedCost);
    expect(valueEl?.classList.contains('whitespace-nowrap')).toBe(true);
    expect(valueEl?.classList.contains('tabular-nums')).toBe(true);
    expect(valueEl?.classList.contains('break-words')).toBe(false);
    expect(valueEl?.classList.contains('truncate')).toBe(false);

    const detailEl = card?.querySelectorAll('dd')[1];
    expect(detailEl?.classList.contains('break-words')).toBe(true);
  },
);

it.each([
  {
    estimatedCostUsd: 0.00001234,
    expectedText: 'US$0.00001234',
    expectedSizeClass: 'text-lg',
  },
  {
    estimatedCostUsd: 1234.56789,
    expectedText: 'US$1,234.56789',
    expectedSizeClass: 'text-base',
  },
  {
    estimatedCostUsd: 1234.56789012,
    expectedText: 'US$1,234.56789012',
    expectedSizeClass: 'text-sm',
  },
])(
  'steps down font size for $expectedText while preserving full precision',
  ({ estimatedCostUsd, expectedText, expectedSizeClass }) => {
    i18nState.language = 'zh-CN';
    render(
      <TrafficUsageMetrics
        totals={{ ...baseTotals, estimatedCostUsd }}
        context={false}
        drill={vi.fn()}
      />,
    );

    const dt = screen.getByText('API 费用估算（美元）', { selector: 'dt' });
    const valueEl = dt.parentElement?.querySelector('dd');
    expect(valueEl?.textContent).toBe(expectedText);
    expect(valueEl?.classList.contains(expectedSizeClass)).toBe(true);
    expect(valueEl?.classList.contains('whitespace-nowrap')).toBe(true);
    expect(valueEl?.classList.contains('truncate')).toBe(false);
  },
);

it('renders four container-adaptive cards in context mode and preserves overview drill actions', () => {
  const drill = vi.fn();
  const { container, rerender } = render(
    <TrafficUsageMetrics totals={baseTotals} context drill={drill} />,
  );

  const contextGrid = container.querySelector('dl');
  expect(contextGrid?.querySelectorAll('dt')).toHaveLength(4);
  expect(contextGrid?.classList.contains('@[760px]:grid-cols-4')).toBe(true);
  expect(screen.queryByText('Estimated API cost (USD)', { selector: 'dt' })).toBeNull();

  rerender(<TrafficUsageMetrics totals={baseTotals} context={false} drill={drill} />);
  expect(container.querySelectorAll('dt')).toHaveLength(5);

  fireEvent.click(screen.getByRole('button', { name: 'traffic.usage-retry-count' }));
  expect(drill).toHaveBeenCalledWith('retried');

  fireEvent.click(screen.getByRole('button', { name: 'traffic.usage-failed-count' }));
  expect(drill).toHaveBeenCalledWith('failed');
});
