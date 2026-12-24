import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CloudAccountToolbar } from '@/modules/cloud-account/components/CloudAccountToolbar';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string) => {
      const translations: Record<string, string> = {
        'cloud.auto-switch-client': 'Auto-switch client account',
        'cloud.checkQuota': 'Refresh quota',
        'cloud.minimal-mode': 'Minimal mode',
        'cloud.minimal-mode-description': 'Only show key Gemini quota and reset times',
        'cloud.quota-display.title': 'Quota display',
        'cloud.quota-display.description':
          'Choose what appears on account cards. This does not change quota or which account is used for requests.',
        'cloud.quota-display.five-hours-gemini': 'Gemini 5-hour quota',
        'cloud.quota-display.five-hours-claude': 'Claude 5-hour quota',
        'cloud.quota-display.weekly-gemini': 'Gemini weekly quota',
        'cloud.quota-display.weekly-claude': 'Claude weekly quota',
        'cloud.quota-window.label': 'Quota window',
        'cloud.quota-window.both-short': 'Both',
        'cloud.quota-window.five-hours': '5-hour quota',
        'cloud.quota-window.five-hours-short': '5h',
        'cloud.quota-window.weekly': 'Weekly quota',
        'cloud.quota-window.weekly-short': 'Week',
        'cloud.layout.auto': 'Auto',
        'cloud.layout.twoCol': '2 Columns',
        'cloud.layout.threeCol': '3 Columns',
        'cloud.layout.list': 'List',
        'cloud.layout.compact': 'Compact',
        'cloud.sort.recentlyUsed': 'Recently Used',
        'cloud.sort.quotaOverall': 'Overall Quota',
        'cloud.sort.quotaClaude': 'Claude Quota',
        'cloud.sort.quotaPro3': 'Pro3 Quota',
        'cloud.sort.quotaFlash': 'Flash Quota',
      };
      return translations[key] ?? key;
    },
  }),
}));

vi.mock('@/modules/cloud-account/components/CloudAccountLoginDialog', () => ({
  CloudAccountLoginDialog: () => React.createElement('button', { type: 'button' }, 'Add Account'),
}));
vi.mock('@/modules/cloud-account/components/CloudAccountTransferMenu', () => ({
  CloudAccountTransferMenu: () =>
    React.createElement('button', { type: 'button' }, 'Import / Export'),
}));
vi.mock('@/modules/cloud-account/components/CloudAccountSelectAllButton', () => ({
  CloudAccountSelectAllButton: () => null,
}));
vi.mock('@/modules/cloud-account/components/AccountTierFilterDropdown', () => ({
  AccountTierFilterDropdown: () => null,
}));

afterEach(cleanup);

function createBaseProps() {
  return {
    visibleAccountIds: [] as string[],
    autoSwitchEnabled: false,
    isSettingsLoading: false,
    isSetAutoSwitchPending: false,
    isForcePollPending: false,
    tierOptions: [],
    effectiveSelectedTierKeySet: new Set<string>(),
    hasActiveTierFilter: false,
    tierFilterButtonLabel: 'All tiers',
    currentSort: 'recently-used' as const,
    gridLayout: 'auto' as const,
    quotaWindow: 'both' as const,
    quotaGroupVisibility: {
      fiveHour: { gemini: true, claude: true },
      weekly: { gemini: true, claude: true },
    },
    getTierOptionLabel: (_key: string, label: string) => label,
    onToggleAutoSwitch: vi.fn(),
    onForcePoll: vi.fn(),
    onResetTierFilter: vi.fn(),
    onToggleTierFilter: vi.fn(),
    onSortChange: vi.fn(),
    onUpdateGridLayout: vi.fn(),
    onQuotaWindowChange: vi.fn(),
    onQuotaGroupVisibilityChange: vi.fn(),
    onToggleMinimalMode: vi.fn(),
  };
}

describe('CloudAccountToolbar minimal mode and display menu', () => {
  it('renders auto-switch row and puts layout, minimal mode, and quota options in the display menu', () => {
    const props = createBaseProps();
    render(React.createElement(CloudAccountToolbar, { ...props, isMinimalMode: false }));

    expect(screen.getByText('Auto-switch client account')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Minimal mode' })).toBeNull();

    const displayTrigger = screen.getByRole('button', { name: 'Quota display' });
    fireEvent.keyDown(displayTrigger, { key: 'ArrowDown' });

    expect(screen.getByRole('menuitemradio', { name: 'Auto' })).not.toBeNull();
    expect(screen.getByRole('menuitemradio', { name: '2 Columns' })).not.toBeNull();
    expect(screen.getByRole('menuitemradio', { name: '3 Columns' })).not.toBeNull();
    expect(screen.getByRole('menuitemradio', { name: 'List' })).not.toBeNull();

    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Compact' }));
    expect(props.onUpdateGridLayout).toHaveBeenCalledWith('compact');

    fireEvent.keyDown(displayTrigger, { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Gemini 5-hour quota' }));
    expect(props.onQuotaGroupVisibilityChange).toHaveBeenCalledWith({
      fiveHour: { gemini: false, claude: true },
      weekly: { gemini: true, claude: true },
    });

    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Minimal mode' }));
    expect(props.onToggleMinimalMode).toHaveBeenCalledWith(true);
  });

  it('hides auto-switch row, keeps switch history reachable, and offers a direct exit chip when minimal mode is on', () => {
    const props = createBaseProps();
    render(
      React.createElement(CloudAccountToolbar, {
        ...props,
        isMinimalMode: true,
        switchHistoryControl: React.createElement('button', { type: 'button' }, 'Recent switches'),
      }),
    );

    expect(screen.queryByText('Auto-switch client account')).toBeNull();
    expect(screen.getByRole('button', { name: 'Recent switches' })).not.toBeNull();

    const exitChip = screen.getByRole('button', { name: 'Minimal mode' });
    expect(exitChip.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(exitChip);
    expect(props.onToggleMinimalMode).toHaveBeenCalledWith(false);
  });

  it('updates quota window and reflects aria-pressed on the segmented buttons', () => {
    const props = createBaseProps();
    render(
      React.createElement(CloudAccountToolbar, {
        ...props,
        isMinimalMode: false,
        quotaWindow: '5h',
      }),
    );

    expect(screen.getByRole('button', { name: 'Both' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: '5h' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Week' }).getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: 'Week' }));
    expect(props.onQuotaWindowChange).toHaveBeenCalledWith('weekly');
  });

  it('keeps the auto-switch control unbreakable and retains all header actions', () => {
    const props = createBaseProps();
    const { container } = render(
      React.createElement(CloudAccountToolbar, {
        ...props,
        isMinimalMode: false,
        title: React.createElement('h1', null, 'Accounts'),
        routingControl: React.createElement('button', { type: 'button' }, 'Model access'),
        switchHistoryControl: React.createElement('button', { type: 'button' }, 'Recent switches'),
      }),
    );

    const autoSwitchGroup = container.querySelector('[data-slot="auto-switch-control"]');
    expect(autoSwitchGroup).not.toBeNull();
    expect(autoSwitchGroup?.className).toContain('flex-nowrap');
    expect(autoSwitchGroup?.className).not.toContain('flex-wrap');
    expect(autoSwitchGroup?.querySelector('svg')).not.toBeNull();
    expect(autoSwitchGroup?.querySelector('label[for="auto-switch"]')).not.toBeNull();
    expect(autoSwitchGroup?.querySelector('#auto-switch')).not.toBeNull();

    const leftColumn = autoSwitchGroup?.parentElement;
    expect(leftColumn?.className).not.toContain('flex-1');

    fireEvent.click(screen.getByRole('switch', { name: 'Auto-switch client account' }));
    expect(props.onToggleAutoSwitch).toHaveBeenCalledWith(true);

    expect(screen.getByRole('button', { name: 'Model access' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Recent switches' })).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh quota' }));
    expect(props.onForcePoll).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Import / Export' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Add Account' })).not.toBeNull();
  });

  it('toggles all four quota group visibility checkboxes inside the display menu without closing it', async () => {
    const onQuotaGroupVisibilityChange = vi.fn();
    function ControlledToolbar() {
      const [visibility, setVisibility] = React.useState({
        fiveHour: { gemini: true, claude: true },
        weekly: { gemini: true, claude: true },
      });
      const props = createBaseProps();
      return React.createElement(CloudAccountToolbar, {
        ...props,
        isMinimalMode: false,
        quotaGroupVisibility: visibility,
        onQuotaGroupVisibilityChange: (next) => {
          onQuotaGroupVisibilityChange(next);
          setVisibility(next);
        },
      });
    }

    render(React.createElement(ControlledToolbar));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Quota display' }), {
      key: 'ArrowDown',
    });

    for (const label of [
      'Gemini 5-hour quota',
      'Claude weekly quota',
      'Gemini weekly quota',
      'Claude 5-hour quota',
    ]) {
      const item = await screen.findByRole('menuitemcheckbox', { name: label });
      expect(item.getAttribute('aria-checked')).toBe('true');
      fireEvent.click(item);
      expect(item.getAttribute('aria-checked')).toBe('false');
    }

    expect(onQuotaGroupVisibilityChange.mock.calls.map(([value]) => value)).toEqual([
      { fiveHour: { gemini: false, claude: true }, weekly: { gemini: true, claude: true } },
      { fiveHour: { gemini: false, claude: true }, weekly: { gemini: true, claude: false } },
      { fiveHour: { gemini: false, claude: true }, weekly: { gemini: false, claude: false } },
      { fiveHour: { gemini: false, claude: false }, weekly: { gemini: false, claude: false } },
    ]);
  });
});
