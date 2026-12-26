'use client';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api, useAction } from '@/lib/api';
import { STATUSES } from '@/lib/enums';
import type { ApplicationDetails } from '@/lib/types';
import { Button, ErrorNote, Field, Input, Select, Textarea } from './ui';

export function ApplicationForm({ application, onSaved }: { application?: ApplicationDetails; onSaved?: () => void }) {
  const t = useTranslations('applicationForm');
  const e = useTranslations('enums.status');
  const [form, setForm] = useState({
    company: application?.company ?? '',
    title: application?.title ?? '',
    appliedAt: application?.appliedAt?.slice(0, 10) ?? '',
    url: application?.url ?? '',
    channel: application?.channel ?? '',
    location: application?.location ?? '',
    salary: application?.salary ?? '',
    contact: application?.contact ?? '',
    notes: application?.notes ?? '',
  });
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('APPLIED');
  const save = useAction(
    () => api(application ? `/applications/${application.id}` : '/applications', { method: application ? 'PUT' : 'POST', body: { ...form, appliedAt: form.appliedAt || null, ...(application ? {} : { status }) } }),
    { ...(onSaved ? { onSuccess: onSaved } : {}) },
  );
  const input = (key: Exclude<keyof typeof form, 'notes'>, extra: { type?: string; required?: boolean } = {}) => (
    <Field key={key} label={t(key)}>{(id) => <Input id={id} {...extra} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />}</Field>
  );
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {input('company', { required: true })}
        {input('title', { required: true })}
        {application ? null : (
          <Field label={t('status')}>
            {(id) => (
              <Select id={id} value={status} onChange={(event) => setStatus(event.target.value as typeof status)}>
                {STATUSES.map((option) => <option key={option} value={option}>{e(option)}</option>)}
              </Select>
            )}
          </Field>
        )}
        {input('appliedAt', { type: 'date' })}
        {input('url', { type: 'url' })}
        {input('channel')}
        {input('location')}
        {input('salary')}
        {input('contact')}
      </div>
      <Field label={t('notes')}>{(id) => <Textarea id={id} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} />}</Field>
      <ErrorNote error={save.error} />
      <Button type="submit" look="primary" busy={save.isPending}>{t('save')}</Button>
    </form>
  );
}
