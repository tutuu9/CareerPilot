import { getRequestConfig } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import { isLocale, LOCALE_COOKIE, type Locale } from '@/lib/locale';

/** The language comes from the choice made in the interface, then from the browser. */
export default getRequestConfig(async () => {
  const chosen = (await cookies()).get(LOCALE_COOKIE)?.value;
  const accepted = ((await headers()).get('accept-language') ?? '').split(',').map((part) => part.trim().slice(0, 2).toLowerCase());
  const locale: Locale = isLocale(chosen) ? chosen : (accepted.find(isLocale) ?? 'pl');
  return {
    locale,
    timeZone: process.env['APP_TIMEZONE'] || 'Europe/Warsaw',
    messages: ((await import(`../../messages/${locale}.json`)) as { default: Record<string, never> }).default,
  };
});
