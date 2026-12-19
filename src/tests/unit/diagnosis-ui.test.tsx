import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, it, vi, expect } from 'vitest';
import { CopyDiagnosisPrompt, DiagnosisButton } from '@/modules/app-shell/DiagnosisButton';
const toast = vi.hoisted(() => vi.fn());
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast }) }));
const diagnosis = vi.hoisted(() => ({
  skillPath: vi.fn(),
  preview: vi.fn(),
  create: vi.fn(),
  list: vi.fn(),
  open: vi.fn(),
  exportZip: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('@/modules/app-shell/diagnosis/actions', () => ({ diagnosis }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { path: string }) =>
      key === 'diagnosis.prompt' ? 'Read ' + options?.path : key,
  }),
}));
const bundle = { id: 'case-123', instruction: 'Read the local skill', createdAt: 1000 };
const writeText = vi.fn();
const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
beforeEach(() => {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  diagnosis.preview.mockResolvedValue({
    id: bundle.id,
    sections: [
      { key: 'error', text: 'Hidden user' },
      { key: 'logs', text: 'No entries' },
    ],
    redactions: ['email'],
  });
  diagnosis.create.mockResolvedValue(bundle);
  diagnosis.list.mockResolvedValue([bundle]);
  diagnosis.remove.mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  if (clipboard) {
    Object.defineProperty(navigator, 'clipboard', clipboard);
  } else {
    Reflect.deleteProperty(navigator, 'clipboard');
  }
  vi.resetAllMocks();
});
async function click(name: string) {
  const button = await screen.findByRole('button', { name: 'diagnosis.' + name });
  await act(async () => {
    fireEvent.click(button);
  });
}
it('copies the installed Skill path without collecting a report or requiring text', async () => {
  render(<CopyDiagnosisPrompt />);
  const path = '/Applications/Antigravity Manager/diagnosis/SKILL.md';
  diagnosis.skillPath.mockResolvedValue(path);
  await click('copy');
  expect(writeText).toHaveBeenCalledExactlyOnceWith('Read ' + path);
  expect(toast).toHaveBeenCalledWith({ title: 'diagnosis.paste', variant: 'success' });
  expect(diagnosis.preview).not.toHaveBeenCalled();
  expect(diagnosis.create).not.toHaveBeenCalled();
});

it('keeps the shortcut available when the installed Skill cannot be located', async () => {
  render(<CopyDiagnosisPrompt />);
  diagnosis.skillPath.mockRejectedValueOnce(new Error('private location'));
  await click('copy');
  expect(writeText).not.toHaveBeenCalled();
  expect(toast).toHaveBeenCalledExactlyOnceWith({
    title: 'diagnosis.failed',
    variant: 'destructive',
  });
  diagnosis.skillPath.mockResolvedValueOnce('/local/SKILL.md');
  await click('copy');
  expect(writeText).toHaveBeenCalledExactlyOnceWith('Read /local/SKILL.md');
});

it('previews a sanitized description and saves only checked sections before handing off instructions', async () => {
  render(<DiagnosisButton source="settings" />);
  await click('title');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'My report' } });
  await click('preview');
  await screen.findByText('Hidden user');
  expect(diagnosis.preview).toHaveBeenCalledWith({ source: 'settings', details: 'My report' });
  expect(diagnosis.create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox', { name: 'diagnosis.logs' }));
  await click('create');
  await screen.findByText(bundle.instruction);
  expect(diagnosis.create).toHaveBeenCalledWith({
    id: bundle.id,
    keys: ['error'],
    reproduction: '',
  });
  expect(writeText).not.toHaveBeenCalled();
  await click('copy');
  await screen.findByText('diagnosis.copied');
  expect(writeText).toHaveBeenCalledWith(bundle.instruction);
});
it('retries preview, resumes a saved package and confirms before removal', async () => {
  diagnosis.preview.mockRejectedValueOnce(new Error('private'));
  render(<DiagnosisButton source="accounts" details="Load failed" />);
  await click('title');
  await screen.findByRole('alert');
  expect(screen.queryByText('private')).toBeNull();
  await click('preview');
  await screen.findByText('Hidden user');
  await click('saved');
  fireEvent.click(await screen.findByRole('button', { name: /case-123/ }));
  await screen.findByText(bundle.instruction);
  await click('saved');
  await click('delete');
  expect(diagnosis.remove).not.toHaveBeenCalled();
  diagnosis.list.mockResolvedValue([]);
  await click('delete');
  await waitFor(() => expect(diagnosis.remove).toHaveBeenCalledWith(bundle.id));
  await screen.findByText('diagnosis.empty');
});
