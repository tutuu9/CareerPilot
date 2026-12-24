'use client';
import { CalendarPlus, Download, Pencil, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api, useAction, useApi } from '@/lib/api';
import { toLocalInput, useDates } from '@/lib/text';
import type { BoardItem, ConfirmationView, GoogleStatus, InterviewItem } from '@/lib/types';
import { Button, DemoTag, Dialog, DownloadLink, ErrorNote, Field, Input, Note, Select, Tag, Textarea } from './ui';

type Row = Omit<InterviewItem, 'application'> & { application: { id: string; company: string; title: string; isDemo: boolean } };

export function InterviewList({ items, linked = false }: { items: readonly Row[]; linked?: boolean }) {
  const t = useTranslations('interviews');
  const e = useTranslations('enums.interview');
  const dates = useDates();
  const google = useApi<GoogleStatus>('/google');
  const [editing, setEditing] = useState<Row | null>(null);
  const [confirmation, setConfirmation] = useState<ConfirmationView | null>(null);
  const remove = useAction((id: string) => api(`/interviews/${id}`, { method: 'DELETE' }));
  const propose = useAction((id: string) => api<ConfirmationView>(`/interviews/${id}/google`, { method: 'POST' }), { onSuccess: setConfirmation });
  if (items.length === 0) return <p className="text-sm text-muted">{t('none')}</p>;
  return (
    <>
      <ErrorNote error={propose.error ?? remove.error} />
      <ul className="divide-y divide-line">
        {items.map((item) => (
          <li key={item.id} className="py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{dates.time(item.startsAt)}–{dates.hour(item.endsAt)}</span>
              <Tag>{e(item.format)}</Tag>
              {item.googleEventId ? <Tag tone="good">{t('inGoogle')}</Tag> : null}
              {item.application.isDemo ? <DemoTag /> : null}
            </div>
            {linked ? <Link href={`/applications/${item.application.id}`} className="underline underline-offset-2">{item.application.company}, {item.application.title}</Link> : null}
            {item.location ? <p className="break-words text-sm text-muted">{item.location}</p> : null}
            {item.notes ? <p className="whitespace-pre-line break-words text-sm">{item.notes}</p> : null}
            <div className="mt-2 flex flex-wrap gap-1">
              <DownloadLink href={`/interviews/${item.id}/event.ics`} icon={Download}>.ics</DownloadLink>
              {google.data?.calendar && !item.googleEventId ? <Button small icon={CalendarPlus} busy={propose.isPending} onClick={() => propose.mutate(item.id)}>{t('toGoogle')}</Button> : null}
              <Button small look="quiet" icon={Pencil} onClick={() => setEditing(item)}>{t('edit')}</Button>
              <Button small look="quiet" icon={Trash2} busy={remove.isPending} onClick={() => remove.mutate(item.id)}>{t('remove')}</Button>
            </div>
          </li>
        ))}
      </ul>
      {editing ? <Dialog title={t('edit')} onClose={() => setEditing(null)}><InterviewForm interview={editing} applicationId={editing.application.id} onSaved={() => setEditing(null)} /></Dialog> : null}
      {confirmation ? <ConfirmCalendar confirmation={confirmation} onClose={() => setConfirmation(null)} /> : null}
    </>
  );
}

interface CalendarPayload {
  event: { summary: string; location: string; description: string; start: { dateTime: string; timeZone: string }; end: { dateTime: string } };
}

/** Shows exactly what will be written. The server runs only the content shown here. */
function ConfirmCalendar({ confirmation, onClose }: { confirmation: ConfirmationView; onClose: () => void }) {
  const t = useTranslations('interviews.confirm');
  const dates = useDates();
  const { event } = confirmation.payload as unknown as CalendarPayload;
  const execute = useAction(() => api(`/confirmations/${confirmation.id}/execute`, { method: 'POST', body: { payloadHash: confirmation.payloadHash } }), { onSuccess: onClose });
  const cancel = useAction(() => api(`/confirmations/${confirmation.id}/cancel`, { method: 'POST' }), { onSuccess: onClose });
  const rows: Array<[string, string]> = [
    ['summary', event.summary],
    ['time', `${dates.time(event.start.dateTime)} – ${dates.hour(event.end.dateTime)} (${event.start.timeZone})`],
    ['location', event.location],
    ['description', event.description],
  ];
  return (
    <Dialog title={t('title')} onClose={onClose}>
      <p className="mb-3">{t('lead')}</p>
      <dl className="mb-4 space-y-2 rounded-md bg-sunken p-3 text-sm">
        {rows.map(([key, value]) => value ? (
          <div key={key}>
            <dt className="text-muted">{t(key)}</dt>
            <dd className="whitespace-pre-line break-words font-medium">{value}</dd>
          </div>
        ) : null)}
      </dl>
      <Note>{t('noInvites')}</Note>
      <div className="mt-4 space-y-3">
        <ErrorNote error={execute.error} />
        <div className="flex gap-2">
          <Button look="primary" busy={execute.isPending} onClick={() => execute.mutate()}>{t('execute')}</Button>
          <Button busy={cancel.isPending} onClick={() => cancel.mutate()}>{t('cancel')}</Button>
        </div>
      </div>
    </Dialog>
  );
}

export function InterviewForm({ interview, applicationId, startsAt, onSaved }: { interview?: Row; applicationId?: string; startsAt?: Date; onSaved: () => void }) {
  const t = useTranslations('interviews');
  const e = useTranslations('enums.interview');
  const board = useApi<BoardItem[]>(applicationId ? null : '/applications');
  const initial = () => {
    const date = startsAt ?? new Date(Date.now() + 86_400_000);
    date.setHours(startsAt ? date.getHours() : 10, 0, 0, 0);
    return toLocalInput(interview?.startsAt ?? date);
  };
  const [form, setForm] = useState({
    applicationId: applicationId ?? '',
    startsAt: initial(),
    minutes: interview ? Math.round((new Date(interview.endsAt).getTime() - new Date(interview.startsAt).getTime()) / 60_000) : 60,
    format: interview?.format ?? 'ONLINE',
    location: interview?.location ?? '',
    notes: interview?.notes ?? '',
  });
  const save = useAction(
    () => {
      const start = new Date(form.startsAt);
      const { minutes, ...rest } = form;
      return api(interview ? `/interviews/${interview.id}` : '/interviews', { method: interview ? 'PUT' : 'POST', body: { ...rest, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + minutes * 60_000).toISOString() } });
    },
    { onSuccess: onSaved },
  );
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      {applicationId ? null : (
        <Field label={t('application')}>
          {(id) => (
            <Select id={id} required value={form.applicationId} onChange={(event) => setForm({ ...form, applicationId: event.target.value })}>
              <option value="">—</option>
              {board.data?.map((item) => <option key={item.id} value={item.id}>{item.company}, {item.title}</option>)}
            </Select>
          )}
        </Field>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('startsAt')}>{(id) => <Input id={id} type="datetime-local" required value={form.startsAt} onChange={(event) => setForm({ ...form, startsAt: event.target.value })} />}</Field>
        <Field label={t('minutes')}>{(id) => <Input id={id} type="number" min={5} max={600} required value={form.minutes} onChange={(event) => setForm({ ...form, minutes: Number(event.target.value) })} />}</Field>
        <Field label={t('format')}>
          {(id) => (
            <Select id={id} value={form.format} onChange={(event) => setForm({ ...form, format: event.target.value })}>
              {['ONLINE', 'PHONE', 'ONSITE'].map((option) => <option key={option} value={option}>{e(option)}</option>)}
            </Select>
          )}
        </Field>
      </div>
      <Field label={t('location')} hint={t('locationHint')}>{(id) => <Input id={id} value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })} />}</Field>
      <Field label={t('notes')}>{(id) => <Textarea id={id} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} />}</Field>
      <ErrorNote error={save.error} />
      <Button type="submit" look="primary" busy={save.isPending}>{t('save')}</Button>
    </form>
  );
}
