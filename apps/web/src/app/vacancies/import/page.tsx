'use client';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, ErrorNote, Field, Input, Note, PageHeader, Panel, Textarea } from '@/components/ui';
import { api, useAction } from '@/lib/api';

export default function ImportVacancyPage() {
  const t = useTranslations('importVacancy');
  const router = useRouter();
  const [form, setForm] = useState({ url: '', text: '', title: '', company: '', location: '' });
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value });
  const load = useAction(() => api<{ id: string }>('/vacancies/import', { method: 'POST', body: form }), { onSuccess: ({ id }) => router.push(`/vacancies/${id}`) });
  const pasteNeeded = ['PAGE_REFUSED', 'PAGE_UNREADABLE', 'SITE_FORBIDS_AUTOMATION', 'IMPORT_INCOMPLETE'].includes(load.error?.code ?? '');
  return (
    <>
      <PageHeader title={t('title')} lead={t('lead')} />
      <Panel className="max-w-3xl">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            load.mutate();
          }}
        >
          <Field label={t('url')}>{(id) => <Input id={id} type="url" required placeholder="https://" value={form.url} onChange={set('url')} />}</Field>
          <ErrorNote error={load.error} />
          {pasteNeeded ? <Note>{t('pasteHint')}</Note> : null}
          <Field label={t('text')} hint={t('textHint')}>{(id) => <Textarea id={id} rows={10} value={form.text} onChange={set('text')} />}</Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t('jobTitle')}>{(id) => <Input id={id} value={form.title} onChange={set('title')} />}</Field>
            <Field label={t('company')}>{(id) => <Input id={id} value={form.company} onChange={set('company')} />}</Field>
            <Field label={t('location')}>{(id) => <Input id={id} value={form.location} onChange={set('location')} />}</Field>
          </div>
          <p className="text-sm text-muted">{t('optional')}</p>
          <Button type="submit" look="primary" busy={load.isPending}>{t('submit')}</Button>
        </form>
      </Panel>
    </>
  );
}
