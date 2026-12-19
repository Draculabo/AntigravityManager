// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GatewayUploadBudgetSettings } from '@/modules/proxy-gateway/components/GatewayUploadBudgetSettings';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { seconds: number }) =>
      options ? `${key}:${options.seconds}` : key,
  }),
}));
afterEach(cleanup);

it('updates the estimate while editing and saves valid bandwidth on blur', () => {
  const onChange = vi.fn(async () => {});
  const view = render(<GatewayUploadBudgetSettings value={0.8} onChange={onChange} />);
  const bandwidth = screen.getByLabelText('proxy.upload-budget.bandwidth');
  const example = screen.getByLabelText('proxy.upload-budget.example-size');
  expect(screen.getByText('proxy.upload-budget.example-result:690')).toBeTruthy();
  fireEvent.change(bandwidth, { target: { value: '2' } });
  fireEvent.change(example, { target: { value: '8' } });
  expect(screen.getByText('proxy.upload-budget.example-result:47')).toBeTruthy();
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.blur(bandwidth);
  expect(onChange).toHaveBeenCalledExactlyOnceWith(2);
  view.rerender(<GatewayUploadBudgetSettings value={2} onChange={onChange} />);
  expect(screen.getByText('proxy.upload-budget.example-result:47')).toBeTruthy();
});

it('keeps invalid values out of settings and withholds the estimate', () => {
  const onChange = vi.fn(async () => {});
  render(<GatewayUploadBudgetSettings value={0.8} onChange={onChange} />);
  const bandwidth = screen.getByLabelText('proxy.upload-budget.bandwidth');
  fireEvent.change(bandwidth, { target: { value: '0' } });
  fireEvent.blur(bandwidth);
  expect(screen.getByRole('alert').textContent).toBe('proxy.upload-budget.invalid');
  expect(screen.getByText('proxy.upload-budget.example-unavailable')).toBeTruthy();
  expect(onChange).not.toHaveBeenCalled();
});
