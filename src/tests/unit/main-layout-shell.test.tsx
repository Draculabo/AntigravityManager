// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { useEffect, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MainLayout } from '@/components/layout/MainLayout';

interface MockLocation {
  pathname: string;
  search?: Record<string, unknown>;
  searchStr?: string;
  hash?: string;
}

const { mockUseLocation, outletStats } = vi.hoisted(() => ({
  mockUseLocation: vi.fn<() => MockLocation>(() => ({ pathname: '/' })),
  outletStats: { mounts: 0 },
}));

function MockOutlet() {
  useEffect(() => {
    outletStats.mounts += 1;
  }, []);
  return <div data-testid="route-outlet">outlet</div>;
}

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    children,
    ...props
  }: {
    to: string;
    children: ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  Outlet: MockOutlet,
  useLocation: mockUseLocation,
}));

vi.mock('@/components/layout/StatusBar', () => ({
  StatusBar: ({ isCollapsed }: { isCollapsed?: boolean }) => (
    <div data-testid="status-bar" data-collapsed={String(Boolean(isCollapsed))} />
  ),
}));

vi.mock('@/components/ui/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => {
      const translations: Record<string, string> = {
        'nav.navigation': 'Navigation',
        'nav.accounts': 'Accounts',
        'nav.workspaces': 'Workspaces',
        'nav.proxy': 'API Proxy',
        'nav.playground': 'Playground',
        'nav.traffic': 'Traffic',
        'nav.settings': 'Settings',
        'nav.collapse-sidebar': 'Collapse sidebar',
        'nav.expand-sidebar': 'Expand sidebar',
      };
      return translations[key] ?? fallback ?? key;
    },
  }),
}));

beforeEach(() => {
  localStorage.clear();
  outletStats.mounts = 0;
  mockUseLocation.mockReturnValue({ pathname: '/' });
});

afterEach(cleanup);

describe('MainLayout shell', () => {
  it('marks only the active route link with aria-current="page"', () => {
    mockUseLocation.mockReturnValue({ pathname: '/settings' });
    render(<MainLayout />);

    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Accounts' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('link', { name: 'API Proxy' })).not.toHaveAttribute('aria-current');
    expect(screen.getByTestId('route-outlet')).toBeInTheDocument();
  });

  it('toggles sidebar collapse state and persists it to localStorage', () => {
    render(<MainLayout />);

    const collapseButton = screen.getByRole('button', { name: 'Collapse sidebar' });
    expect(collapseButton).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('status-bar')).toHaveAttribute('data-collapsed', 'false');

    fireEvent.click(collapseButton);

    const expandButton = screen.getByRole('button', { name: 'Expand sidebar' });
    expect(expandButton).toHaveAttribute('aria-expanded', 'false');
    expect(localStorage.getItem('sidebar-collapsed')).toBe('true');
    expect(screen.getByTestId('status-bar')).toHaveAttribute('data-collapsed', 'true');
  });

  it('restores collapsed state from localStorage on initial mount', () => {
    localStorage.setItem('sidebar-collapsed', 'true');
    render(<MainLayout />);

    const expandButton = screen.getByRole('button', { name: 'Expand sidebar' });
    expect(expandButton).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('status-bar')).toHaveAttribute('data-collapsed', 'true');
  });

  it('resets main scroll on top-level pathname change without remounting', () => {
    mockUseLocation.mockReturnValue({
      pathname: '/settings',
      search: {},
      searchStr: '',
      hash: '',
    });
    const { rerender } = render(<MainLayout />);

    const main = screen.getByRole('main');
    const outlet = screen.getByTestId('route-outlet');
    main.scrollTop = 480;
    main.scrollLeft = 24;
    expect(outletStats.mounts).toBe(1);

    mockUseLocation.mockReturnValue({
      pathname: '/proxy',
      search: { view: 'settings' },
      searchStr: '?view=settings',
      hash: '',
    });
    rerender(<MainLayout />);

    expect(screen.getByRole('main')).toBe(main);
    expect(screen.getByTestId('route-outlet')).toBe(outlet);
    expect(outletStats.mounts).toBe(1);
    expect(main.scrollTop).toBe(0);
    expect(main.scrollLeft).toBe(0);
  });

  it('preserves main scroll on same-page query changes', () => {
    mockUseLocation.mockReturnValue({
      pathname: '/proxy',
      search: {},
      searchStr: '',
      hash: '',
    });
    const { rerender } = render(<MainLayout />);

    const main = screen.getByRole('main');
    main.scrollTop = 320;

    mockUseLocation.mockReturnValue({
      pathname: '/proxy',
      search: { view: 'settings' },
      searchStr: '?view=settings',
      hash: '',
    });
    rerender(<MainLayout />);

    expect(main.scrollTop).toBe(320);
  });

  it('preserves scroll for hash anchors and resets on a later pathname change without hash', () => {
    mockUseLocation.mockReturnValue({
      pathname: '/proxy',
      search: {},
      searchStr: '',
      hash: '',
    });
    const { rerender } = render(<MainLayout />);

    const main = screen.getByRole('main');
    main.scrollTop = 260;

    mockUseLocation.mockReturnValue({
      pathname: '/proxy',
      search: {},
      searchStr: '',
      hash: 'records',
    });
    rerender(<MainLayout />);
    expect(main.scrollTop).toBe(260);

    mockUseLocation.mockReturnValue({
      pathname: '/settings',
      search: {},
      searchStr: '',
      hash: '',
    });
    rerender(<MainLayout />);
    main.scrollTop = 410;

    mockUseLocation.mockReturnValue({
      pathname: '/proxy',
      search: { view: 'settings' },
      searchStr: '?view=settings',
      hash: 'gateway-access',
    });
    rerender(<MainLayout />);
    expect(main.scrollTop).toBe(410);

    mockUseLocation.mockReturnValue({
      pathname: '/playground',
      search: {},
      searchStr: '',
      hash: '',
    });
    rerender(<MainLayout />);
    expect(main.scrollTop).toBe(0);
  });
});
