'use client';
import { ExternalLink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api, useAction, useApi } from '@/lib/api';
import { useDates } from '@/lib/text';
import type { EmployerView } from '@/lib/types';
import { Button, ErrorNote, Field, Input, Panel } from './ui';

const FIELDS = ['name', 'legalForm', 'statusVat', 'nip', 'krs', 'regon', 'city', 'website', 'registeredOn', 'lastEntryOn', 'stateOn'] as const;

export function EmployerPanel({ name }: { name: string }) {
  const t = useTranslations('employer');
  const dates = useDates();
  const found = useApi<{ employer: EmployerView }>(`/employers?name=${encodeURIComponent(name)}`);
  const [nip, setNip] = useState('');
  const [krs, setKrs] = useState('');
  const check = useAction(() => api('/employers/check', { method: 'POST', body: { name, nip, krs } }));
  const checks = found.data?.employer?.checks ?? [];
  const latest = ['KRS', 'VAT'].flatMap((registry) => checks.find((entry) => entry.registry === registry) ?? []);
  return (
    <Panel title={t('title')}>
      <p className="mb-3 text-sm text-muted">{t('lead')}</p>
      {latest.map((entry) => {
        const result = entry.result as Record<string, unknown>;
        return (
          <div key={entry.id} className="mb-4 text-sm">
            <h3 className="font-semibold">{t(`registry.${entry.registry}`)}</h3>
            {entry.found ? (
              <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                {FIELDS.map((field) =>
                  result[field] ? (
                    <div key={field} className="contents">
                      <dt className="text-muted">{t(`field.${field}`)}</dt>
                      <dd className="break-words">{String(result[field])}</dd>
                    </div>
                  ) : null,
                )}
              </dl>
            ) : (
              <p className="text-warn">{t('notFound', { query: entry.query })}</p>
            )}
            <p className="mt-1 text-xs text-muted">
              <a href={entry.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2">
                {t('source')} <ExternalLink size={12} aria-hidden />
              </a>{' '}
              · {dates.time(entry.fetchedAt)}
            </p>
          </div>
        );
      })}
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          check.mutate();
        }}
      >
        <div className="grid grid-cols-2 gap-2">
          <Field label="NIP">{(id) => <Input id={id} inputMode="numeric" value={nip} placeholder={found.data?.employer?.nip ?? ''} onChange={(event) => setNip(event.target.value)} />}</Field>
          <Field label="KRS">{(id) => <Input id={id} inputMode="numeric" value={krs} placeholder={found.data?.employer?.krs ?? ''} onChange={(event) => setKrs(event.target.value)} />}</Field>
        </div>
        <ErrorNote error={check.error} />
        <Button type="submit" small busy={check.isPending} disabled={!nip && !krs}>{t('check')}</Button>
      </form>
    </Panel>
  );
}
