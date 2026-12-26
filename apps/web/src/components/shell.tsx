'use client';
import { BarChart3, Briefcase, CalendarDays, FileText, Gauge, KanbanSquare, LogOut, Mail, Menu, Rss, Send, Settings, UserRound, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { api, useAction, useApi } from '@/lib/api';
import { isLocale, LOCALE_NAMES, LOCALES, rememberLocale } from '@/lib/locale';
import type { AuthState } from '@/lib/types';
import { SignIn } from './sign-in';
import { cx, Loaded } from './ui';

const NAV: ReadonlyArray<[string, string, LucideIcon]> = [
  ['/', 'dashboard', Gauge],
  ['/vacancies', 'vacancies', Briefcase],
  ['/applications', 'applications', KanbanSquare],
  ['/apply', 'apply', Send],
  ['/calendar', 'calendar', CalendarDays],
  ['/mail', 'mail', Mail],
  ['/documents', 'documents', FileText],
  ['/profile', 'profile', UserRound],
  ['/analytics', 'analytics', BarChart3],
  ['/sources', 'sources', Rss],
  ['/settings', 'settings', Settings],
];

export function LocaleSwitch({ save }: { save: boolean }) {
  const t = useTranslations('common');
  const locale = useLocale();
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="sr-only">{t('language')}</span>
      <select
        value={locale}
        aria-label={t('language')}
        className="min-h-9 w-full rounded-md border border-line bg-surface px-2"
        onChange={async (event) => {
          const next = event.target.value;
          if (!isLocale(next)) return;
          rememberLocale(next);
          /* Reports and documents use the language saved on the server. */
          if (save) await api('/auth/locale', { method: 'PUT', body: { locale: next } }).catch(() => undefined);
          window.location.reload();
        }}
      >
        {LOCALES.map((item) => (
          <option key={item} value={item}>
            {LOCALE_NAMES[item]}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const auth = useApi<AuthState>('/auth/state');
  return (
    <Loaded query={auth}>
      {(state) => (state.authenticated ? <Frame>{children}</Frame> : <SignIn needsSetup={state.needsSetup} />)}
    </Loaded>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const t = useTranslations('nav');
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const logout = useAction(() => api('/auth/logout', { method: 'POST' }));
  useEffect(() => setOpen(false), [path]);
  const active = (href: string) => (href === '/' ? path === '/' : path.startsWith(href));

  return (
    <div className="lg:grid lg:min-h-dvh lg:grid-cols-[14rem_1fr]">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-surface focus:p-2">
        {t('skip')}
      </a>
      <div className="sticky top-0 z-20 border-b border-line bg-surface lg:h-dvh lg:border-b-0 lg:border-r">
        <div className="flex h-14 items-center justify-between px-4">
          <Link href="/" className="font-display text-lg font-bold tracking-tight">
            CareerPilot
          </Link>
          <button type="button" className="rounded p-2 hover:bg-sunken lg:hidden" aria-expanded={open} aria-controls="nav" aria-label={t('menu')} onClick={() => setOpen(!open)}>
            <Menu size={20} aria-hidden />
          </button>
        </div>
        <nav id="nav" aria-label={t('menu')} className={cx('max-h-[calc(100dvh-3.5rem)] flex-col justify-between overflow-y-auto px-2 pb-4 lg:flex lg:h-[calc(100dvh-3.5rem)]', open ? 'flex' : 'hidden')}>
          <ul>
            {NAV.map(([href, key, Icon]) => (
              <li key={href}>
                <Link href={href} aria-current={active(href) ? 'page' : undefined} className={cx('flex min-h-10 items-center gap-3 rounded-md px-3', active(href) ? 'bg-accent-soft font-semibold text-accent' : 'hover:bg-sunken')}>
                  <Icon size={18} aria-hidden /> {t(key)}
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-6 space-y-2 px-1">
            <LocaleSwitch save />
            <button type="button" onClick={() => logout.mutate()} className="flex min-h-9 w-full items-center gap-3 rounded-md px-2 text-sm text-muted hover:bg-sunken">
              <LogOut size={16} aria-hidden /> {t('logout')}
            </button>
          </div>
        </nav>
      </div>
      <main id="main" className="mx-auto w-full min-w-0 max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        {children}
      </main>
    </div>
  );
}
