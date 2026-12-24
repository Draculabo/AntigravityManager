import type { KeyboardEvent, MouseEvent } from 'react';
import { ArrowUpRight, Copy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useToast } from '@/components/ui/use-toast';
import { FLEWIP_SPONSOR_CODE, getFlewipSponsorUrl } from '../upstream-proxy-sponsor';

export function FlewIPSponsorBanner() {
  const { t } = useTranslation();
  const { toast } = useToast();

  const openSponsor = () => {
    window.electron.openExternalUrl(getFlewipSponsorUrl());
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) {
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openSponsor();
    }
  };

  const copyCode = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(FLEWIP_SPONSOR_CODE);
      toast({ title: t('settings.proxy.flewip.copied', { code: FLEWIP_SPONSOR_CODE }) });
    } catch {
      toast({ title: FLEWIP_SPONSOR_CODE });
    }
  };

  return (
    <aside
      aria-label={t('settings.proxy.flewip.label')}
      role="link"
      tabIndex={0}
      onClick={openSponsor}
      onKeyDown={handleKeyDown}
      className="group relative flex cursor-pointer flex-wrap items-center gap-x-5 gap-y-3 overflow-hidden rounded-xl border border-gray-200 bg-white px-5 py-3.5 transition-colors hover:border-gray-300 dark:border-gray-800 dark:bg-gray-900 dark:hover:border-gray-700"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 dark:hidden"
        style={{
          backgroundImage:
            'linear-gradient(#f0f0f0 1px, transparent 1px), linear-gradient(90deg, #f0f0f0 1px, transparent 1px)',
          backgroundSize: '22px 22px',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 hidden dark:block"
        style={{
          backgroundImage:
            'linear-gradient(rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.04) 1px, transparent 1px)',
          backgroundSize: '22px 22px',
        }}
      />

      <div className="relative flex items-center gap-2 border-gray-200 pr-4 text-[#1b1b1b] sm:border-r dark:border-gray-700 dark:text-white">
        <span
          aria-hidden="true"
          className="flex h-7 w-7 items-center justify-center rounded-full bg-[#ff6b35] text-sm font-black text-white"
        >
          F
        </span>
        <span className="text-lg font-bold tracking-tight">FlewIP</span>
      </div>

      <div className="relative min-w-[240px] flex-1">
        <div className="text-[11px] font-semibold tracking-widest text-gray-500 uppercase dark:text-gray-400">
          {t('settings.proxy.flewip.label')}
        </div>
        <div className="mt-0.5 text-[15px] leading-snug font-bold text-[#1b1b1b] dark:text-white">
          {t('settings.proxy.flewip.title')}
        </div>
        <div className="mt-0.5 text-[12.5px] leading-snug text-gray-500 dark:text-gray-400">
          {t('settings.proxy.flewip.subtitle')}
        </div>
      </div>

      <div className="relative flex items-center gap-2">
        <button
          type="button"
          onClick={copyCode}
          aria-label={t('settings.proxy.flewip.copy', { code: FLEWIP_SPONSOR_CODE })}
          title={t('settings.proxy.flewip.copy', { code: FLEWIP_SPONSOR_CODE })}
          className="flex items-center gap-2 rounded-lg bg-[#1b1b1b] py-2 pr-3 pl-3.5 text-white shadow-sm transition-transform active:scale-95 dark:bg-white dark:text-[#1b1b1b]"
        >
          <span className="text-xs font-medium opacity-75">
            {t('settings.proxy.flewip.discount')}
          </span>
          <span className="text-sm font-black tracking-wide">{FLEWIP_SPONSOR_CODE}</span>
          <Copy className="h-3.5 w-3.5 opacity-65" />
        </button>
        <ArrowUpRight
          aria-hidden="true"
          className="h-4 w-4 text-gray-400 transition-colors group-hover:text-gray-900 dark:group-hover:text-white"
        />
      </div>
    </aside>
  );
}
