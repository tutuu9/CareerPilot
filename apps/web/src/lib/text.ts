'use client';
import { useFormatter, useTranslations } from 'next-intl';
import { ApiError } from './api';

/** Turns a stored or returned error into a sentence in the chosen language. */
export function useErrorText(): (error: unknown) => string {
  const t = useTranslations('errors');
  return (error) => {
    const raw = error instanceof ApiError ? error.code : String(error ?? '');
    const code = raw.match(/[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+|OFFLINE|INTERNAL|VALIDATION/)?.[0];
    if (code && t.has(code)) return t(code);
    return raw && !(error instanceof ApiError) ? raw : t('INTERNAL');
  };
}

export function useDates() {
  const format = useFormatter();
  const parse = (value: string | null | undefined) => (value ? new Date(value) : null);
  return {
    day: (value: string | null | undefined) => (parse(value) ? format.dateTime(parse(value)!, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'),
    time: (value: string | null | undefined) => (parse(value) ? format.dateTime(parse(value)!, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'),
    hour: (value: string) => format.dateTime(new Date(value), { hour: '2-digit', minute: '2-digit' }),
    relative: (value: string | null | undefined) => (parse(value) ? format.relativeTime(parse(value)!, new Date()) : '—'),
  };
}

interface SalaryLike {
  min: number | null;
  max: number | null;
  currency: string;
  period: string;
}

export function useSalary(): (salary: unknown) => string | null {
  const t = useTranslations('enums.period');
  const format = useFormatter();
  return (value) => {
    const salary = value as SalaryLike | null;
    if (!salary || (salary.min === null && salary.max === null)) return null;
    const number = (amount: number) => format.number(amount, { maximumFractionDigits: 2 });
    const range = salary.min !== null && salary.max !== null && salary.min !== salary.max ? `${number(salary.min)}–${number(salary.max)}` : number((salary.max ?? salary.min)!);
    return `${range} ${salary.currency} ${t(salary.period)}`;
  };
}

/** Only web addresses become links: a source could send `javascript:` instead. */
export const safeHref = (url: string | null | undefined): string | undefined => (url && /^https?:\/\//i.test(url) ? url : undefined);

/** Value for <input type="datetime-local"> in the browser's own time zone. */
export function toLocalInput(value: string | Date): string {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
