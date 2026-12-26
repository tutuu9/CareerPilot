'use client';
import { AlertTriangle, CheckCircle2, Info, LoaderCircle, X, XCircle, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import type { ApiError } from '@/lib/api';
import { useErrorText } from '@/lib/text';

export const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' ');

/* ---------- Actions ---------- */

const BUTTON = {
  primary: 'bg-accent text-accent-ink hover:opacity-90',
  plain: 'border border-line bg-surface text-ink hover:bg-sunken',
  quiet: 'text-accent hover:bg-accent-soft',
  danger: 'border border-bad text-bad hover:bg-bad-soft',
} as const;
type Look = keyof typeof BUTTON;
const buttonClass = (look: Look, small?: boolean) =>
  cx('inline-flex items-center justify-center gap-2 rounded-md font-medium transition disabled:cursor-not-allowed disabled:opacity-50', small ? 'min-h-8 px-2.5 text-sm' : 'min-h-10 px-4', BUTTON[look]);

export function Button({ look = 'plain', small, busy, icon: Icon, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: Look; small?: boolean; busy?: boolean; icon?: LucideIcon }) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || busy} aria-busy={busy || undefined} className={cx(buttonClass(look, small), className)}>
      {busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden /> : Icon ? <Icon size={16} aria-hidden /> : null}
      {children}
    </button>
  );
}

export function ButtonLink({ href, look = 'plain', small, icon: Icon, external, children }: { href: string; look?: Look; small?: boolean; icon?: LucideIcon; external?: boolean; children: ReactNode }) {
  const content = (
    <>
      {Icon ? <Icon size={16} aria-hidden /> : null}
      {children}
    </>
  );
  /* Links to a source keep the referrer and are not nofollow: some sources require that. */
  return external ? (
    <a href={href} target="_blank" rel="noopener" className={buttonClass(look, small)}>
      {content}
    </a>
  ) : (
    <Link href={href} className={buttonClass(look, small)}>
      {content}
    </Link>
  );
}

/** Files come from the API, so they are plain links and not client-side navigation. */
export const DownloadLink = ({ href, icon: Icon, children }: { href: string; icon?: LucideIcon; children: ReactNode }) => (
  <a href={`/api${href}`} className={buttonClass('plain', true)}>
    {Icon ? <Icon size={16} aria-hidden /> : null}
    {children}
  </a>
);

/* ---------- Layout ---------- */

export function PageHeader({ title, lead, actions }: { title: ReactNode; lead?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0 max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
        {lead ? <p className="mt-1 text-muted">{lead}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </header>
  );
}

export function Panel({ title, aside, children, className, id }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={cx('min-w-0 rounded-lg border border-line bg-surface p-4 sm:p-5', className)}>
      {title ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{title}</h2>
          {aside}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/* ---------- Status ---------- */

const TONES = {
  neutral: 'bg-sunken text-ink',
  accent: 'bg-accent-soft text-accent',
  good: 'bg-good-soft text-good',
  warn: 'bg-warn-soft text-warn',
  bad: 'bg-bad-soft text-bad',
} as const;
export type Tone = keyof typeof TONES;

export const Tag = ({ tone = 'neutral', children, title }: { tone?: Tone; children: ReactNode; title?: string }) => (
  <span title={title} className={cx('inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium', TONES[tone])}>
    {children}
  </span>
);

/** Invented data must be recognisable everywhere it appears. */
export function DemoTag() {
  const t = useTranslations('common');
  return (
    <span title={t('demoHint')} className="inline-flex rounded border border-dashed border-demo px-1.5 text-xs font-bold tracking-wide text-demo">
      DEMO
    </span>
  );
}

const NOTE_ICONS: Record<Exclude<Tone, 'neutral'>, LucideIcon> = { accent: Info, good: CheckCircle2, warn: AlertTriangle, bad: XCircle };
export function Note({ tone = 'accent', children, actions }: { tone?: Exclude<Tone, 'neutral'>; children: ReactNode; actions?: ReactNode }) {
  const Icon = NOTE_ICONS[tone];
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={cx('flex flex-wrap items-start gap-x-3 gap-y-2 rounded-md px-3 py-2.5 text-sm', TONES[tone])}>
      <Icon size={18} className="mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 basis-60 break-words">{children}</div>
      {actions}
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  const text = useErrorText();
  return error ? <Note tone="bad">{text(error)}</Note> : null;
}

export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="rounded-lg border border-dashed border-line px-6 py-10 text-center">
    <p className="font-medium">{title}</p>
    {children ? <div className="mx-auto mt-2 max-w-prose text-sm text-muted">{children}</div> : null}
  </div>
);

export function Loaded<T>({ query, children }: { query: UseQueryResult<T, ApiError>; children: (data: T) => ReactNode }) {
  const t = useTranslations('common');
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.error) return <ErrorNote error={query.error} />;
  return (
    <p className="flex items-center gap-2 py-8 text-muted" role="status">
      <LoaderCircle size={18} className="animate-spin" aria-hidden /> {t('loading')}
    </p>
  );
}

/** The match score as an instrument dial. One hue: the number carries the meaning. */
export function ScoreDial({ score, engine, size = 52 }: { score: number | null; engine?: string | null; size?: number }) {
  const t = useTranslations('score');
  const radius = 20;
  const arc = Math.PI * radius;
  const label = score === null ? t('none') : t('label', { score, engine: engine === 'AI' ? 'AI' : t('rules') });
  return (
    <span role="img" aria-label={label} title={label} className="inline-flex shrink-0 flex-col items-center" style={{ width: size }}>
      <svg viewBox="0 0 48 30" width={size} aria-hidden>
        <path d="M4 26a20 20 0 0 1 40 0" fill="none" stroke="var(--line)" strokeWidth="4" strokeLinecap="round" />
        {score !== null && score > 0 ? <path d="M4 26a20 20 0 0 1 40 0" fill="none" stroke="var(--accent)" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${(arc * score) / 100} ${arc}`} /> : null}
        <text x="24" y="26" textAnchor="middle" fontSize="15" fontWeight="700" fill="var(--ink)" style={{ fontFamily: 'var(--font-display)' }}>
          {score ?? '–'}
        </text>
      </svg>
      <span aria-hidden className="text-[0.65rem] font-medium uppercase tracking-wide text-muted">
        {score === null ? '' : engine === 'AI' ? 'AI' : t('rulesShort')}
      </span>
    </span>
  );
}

/* ---------- Forms ---------- */

const CONTROL = 'min-h-10 w-full min-w-0 rounded-md border border-line bg-surface px-3 py-2 text-ink placeholder:text-muted disabled:opacity-60';

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      {children(id)}
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}
export const Input = ({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) => <input {...rest} className={cx(CONTROL, className)} />;
export const Textarea = ({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea rows={4} {...rest} className={cx(CONTROL, className)} />;
export const Select = ({ className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) => <select {...rest} className={cx(CONTROL, 'pr-8', className)} />;

export function Check({ label, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) {
  return (
    <label className="flex min-h-8 items-start gap-2 text-sm">
      <input type="checkbox" {...rest} className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" />
      <span className="min-w-0">{label}</span>
    </label>
  );
}

/** Several values out of a fixed set. */
export function Choices<T extends string>({ legend, options, value, onChange, label }: { legend: string; options: readonly T[]; value: readonly T[]; onChange: (value: T[]) => void; label: (option: T) => string }) {
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => {
          const on = value.includes(option);
          return (
            <button key={option} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((item) => item !== option) : [...value, option])} className={cx('min-h-8 rounded-full border px-3 text-sm', on ? 'border-accent bg-accent text-accent-ink' : 'border-line hover:bg-sunken')}>
              {label(option)}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const t = useTranslations('common');
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onClose={onClose} className={cx('m-auto max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg border border-line bg-surface p-5 text-ink', wide ? 'max-w-3xl' : 'max-w-lg')}>
      <div className="mb-4 flex items-start justify-between gap-4">
        <h2 id={titleId} className="text-lg font-semibold">
          {title}
        </h2>
        <button type="button" aria-label={t('close')} onClick={() => ref.current?.close()} className="rounded p-1 text-muted hover:bg-sunken">
          <X size={20} aria-hidden />
        </button>
      </div>
      {children}
    </dialog>
  );
}
