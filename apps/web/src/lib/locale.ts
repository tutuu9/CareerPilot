export const LOCALES = ['pl', 'ru', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
export const LOCALE_COOKIE = 'cp_locale';
export const LOCALE_NAMES: Record<Locale, string> = { pl: 'Polski', ru: 'Русский', en: 'English' };
export const isLocale = (value: string | undefined): value is Locale => (LOCALES as readonly string[]).includes(value ?? '');

export function rememberLocale(locale: Locale): void {
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; samesite=lax`;
}
