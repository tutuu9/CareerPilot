'use client';
import { Check as CheckIcon, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api, useAction } from '@/lib/api';
import { toLocalInput, useDates } from '@/lib/text';
import type { ReminderItem } from '@/lib/types';
import { Button, ErrorNote, Input } from './ui';

export function useReminderText(): (text: string) => string {
  const t = useTranslations('reminders');
  return (text) => (text === 'FOLLOW_UP' || text === 'INTERVIEW_SOON' ? t(text) : text);
}

type Row = Pick<ReminderItem, 'id' | 'text' | 'dueAt' | 'doneAt'> & { application?: ReminderItem['application'] };

export function ReminderList({ items }: { items: readonly Row[] }) {
  const t = useTranslations('reminders');
  const text = useReminderText();
  const dates = useDates();
  const done = useAction((id: string) => api(`/reminders/${id}`, { method: 'PUT', body: { done: true } }));
  const remove = useAction((id: string) => api(`/reminders/${id}`, { method: 'DELETE' }));
  if (items.length === 0) return <p className="text-sm text-muted">{t('none')}</p>;
  return (
    <ul className="divide-y divide-line">
      {items.map((item) => {
        const late = !item.doneAt && new Date(item.dueAt) < new Date();
        return (
          <li key={item.id} className="flex items-start justify-between gap-3 py-2.5">
            <div className={`min-w-0 ${item.doneAt ? 'text-muted line-through' : ''}`}>
              <p className="break-words font-medium">{text(item.text)}</p>
              <p className="text-sm text-muted">
                <span className={late ? 'font-semibold text-warn' : ''}>{dates.time(item.dueAt)}</span>
                {item.application ? (
                  <>
                    {' · '}
                    <Link href={`/applications/${item.application.id}`} className="underline underline-offset-2">
                      {item.application.company}, {item.application.title}
                    </Link>
                  </>
                ) : null}
              </p>
            </div>
            <div className="flex shrink-0 gap-1">
              {item.doneAt ? null : <Button small icon={CheckIcon} aria-label={t('done')} title={t('done')} onClick={() => done.mutate(item.id)} />}
              <Button small look="quiet" icon={Trash2} aria-label={t('remove')} title={t('remove')} onClick={() => remove.mutate(item.id)} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function ReminderForm({ applicationId = null }: { applicationId?: string | null }) {
  const t = useTranslations('reminders');
  const tomorrow = () => {
    const date = new Date(Date.now() + 86_400_000);
    date.setHours(10, 0, 0, 0);
    return toLocalInput(date);
  };
  const [text, setText] = useState('');
  const [dueAt, setDueAt] = useState(tomorrow);
  const add = useAction(() => api('/reminders', { method: 'POST', body: { applicationId, text, dueAt: new Date(dueAt).toISOString() } }), { onSuccess: () => setText('') });
  return (
    <form
      className="mt-3 space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        add.mutate();
      }}
    >
      <div className="flex flex-wrap gap-2">
        <Input aria-label={t('text')} placeholder={t('text')} required maxLength={500} className="!w-auto min-w-40 flex-1" value={text} onChange={(event) => setText(event.target.value)} />
        <Input aria-label={t('when')} type="datetime-local" required className="!w-auto" value={dueAt} onChange={(event) => setDueAt(event.target.value)} />
        <Button type="submit" busy={add.isPending}>{t('add')}</Button>
      </div>
      <ErrorNote error={add.error} />
    </form>
  );
}
