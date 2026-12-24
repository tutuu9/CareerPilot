'use client';
import { ExternalLink, Pencil, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ApplicationForm } from '@/components/application-form';
import { InterviewForm, InterviewList } from '@/components/interviews';
import { ReminderForm, ReminderList } from '@/components/reminders';
import { Button, ButtonLink, DemoTag, Dialog, ErrorNote, Loaded, PageHeader, Panel, Select, Tag, Textarea } from '@/components/ui';
import { api, useAction, useApi } from '@/lib/api';
import { STATUSES } from '@/lib/enums';
import { safeHref, useDates } from '@/lib/text';
import type { ApplicationDetails } from '@/lib/types';

export default function ApplicationPage() {
  const { id } = useParams<{ id: string }>();
  const application = useApi<ApplicationDetails>(`/applications/${id}`);
  return <Loaded query={application}>{(data) => <Details application={data} />}</Loaded>;
}

function Details({ application }: { application: ApplicationDetails }) {
  const t = useTranslations('application');
  const e = useTranslations('enums');
  const dates = useDates();
  const router = useRouter();
  const [dialog, setDialog] = useState<'edit' | 'interview' | 'delete' | null>(null);
  const [note, setNote] = useState('');
  const move = useAction((status: string) => api(`/applications/${application.id}/move`, { method: 'POST', body: { status } }));
  const addNote = useAction(() => api(`/applications/${application.id}/notes`, { method: 'POST', body: { note } }), { onSuccess: () => setNote('') });
  const remove = useAction(() => api(`/applications/${application.id}`, { method: 'DELETE' }), { onSuccess: () => router.push('/applications') });
  const facts: Array<[string, string]> = [
    ['appliedAt', dates.day(application.appliedAt)],
    ['channel', application.channel],
    ['location', application.location],
    ['salary', application.salary],
    ['contact', application.contact],
  ];
  return (
    <>
      <PageHeader
        title={<span className="flex flex-wrap items-center gap-3"><span className="min-w-0 break-words">{application.title}</span>{application.isDemo ? <DemoTag /> : null}</span>}
        lead={application.company}
        actions={
          <>
            {safeHref(application.url) && !application.isDemo ? <ButtonLink href={application.url!} external icon={ExternalLink}>{t('open')}</ButtonLink> : null}
            {application.vacancy ? <ButtonLink href={`/vacancies/${application.vacancy.id}`}>{t('vacancy')}</ButtonLink> : null}
            <Button icon={Pencil} onClick={() => setDialog('edit')}>{t('edit')}</Button>
            <Button look="danger" icon={Trash2} onClick={() => setDialog('delete')}>{t('delete')}</Button>
          </>
        }
      />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <Panel title={t('details')}>
            <label className="mb-4 flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">{t('status')}</span>
              <Select className="!w-auto" value={application.status} disabled={move.isPending} onChange={(event) => move.mutate(event.target.value)}>
                {STATUSES.map((status) => <option key={status} value={status}>{e(`status.${status}`)}</option>)}
              </Select>
            </label>
            <ErrorNote error={move.error} />
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              {facts.map(([key, value]) => value ? (
                <div key={key} className="contents">
                  <dt className="text-muted">{t(key)}</dt>
                  <dd className="break-words">{value}</dd>
                </div>
              ) : null)}
            </dl>
            {application.notes ? <p className="mt-3 whitespace-pre-line break-words border-t border-line pt-3 text-sm">{application.notes}</p> : null}
          </Panel>
          <Panel title={t('interviews')} aside={<Button small onClick={() => setDialog('interview')}>{t('addInterview')}</Button>}>
            <InterviewList items={application.interviews.map((interview) => ({ ...interview, application }))} />
          </Panel>
          <Panel title={t('reminders')}>
            <ReminderList items={application.reminders} />
            <ReminderForm applicationId={application.id} />
          </Panel>
          {application.documents.length > 0 ? (
            <Panel title={t('documents')}>
              <ul className="space-y-1.5">
                {application.documents.map((document) => (
                  <li key={document.id}>
                    <Link href={`/documents/${document.id}`} className="underline underline-offset-2">{e(`document.${document.type}`)}</Link>{' '}
                    <span className="text-sm text-muted">{document.locale.toUpperCase()} · {dates.time(document.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
        </div>
        <div className="space-y-6">
          <Panel title={t('history')}>
            <form
              className="mb-4 space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                addNote.mutate();
              }}
            >
              <Textarea aria-label={t('note')} placeholder={t('note')} rows={2} required maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} />
              <Button type="submit" small busy={addNote.isPending}>{t('addNote')}</Button>
              <ErrorNote error={addNote.error} />
            </form>
            <ol className="space-y-3 border-l-2 border-line pl-4">
              {application.events.map((event) => (
                <li key={event.id} className="text-sm">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{t(`event.${event.type}`)}</span>
                    {event.fromStatus ? <Tag>{e(`status.${event.fromStatus}`)}</Tag> : null}
                    {event.fromStatus ? <span aria-hidden>→</span> : null}
                    {event.toStatus ? <Tag tone="accent">{e(`status.${event.toStatus}`)}</Tag> : null}
                  </p>
                  {event.note ? <p className="whitespace-pre-line break-words">{event.note}</p> : null}
                  <time className="text-xs text-muted" dateTime={event.at}>{dates.time(event.at)}</time>
                </li>
              ))}
            </ol>
          </Panel>
          {application.mails.length > 0 ? (
            <Panel title={t('mails')}>
              <ul className="space-y-3 text-sm">
                {application.mails.map((mail) => (
                  <li key={mail.id}>
                    <p className="font-medium">{mail.subject}</p>
                    <p className="text-muted">{mail.fromText} · {dates.time(mail.receivedAt)}</p>
                    <Tag>{e(`mail.${mail.classification}`)}</Tag>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
        </div>
      </div>
      {dialog === 'edit' ? <Dialog title={t('edit')} onClose={() => setDialog(null)}><ApplicationForm application={application} onSaved={() => setDialog(null)} /></Dialog> : null}
      {dialog === 'interview' ? <Dialog title={t('addInterview')} onClose={() => setDialog(null)}><InterviewForm applicationId={application.id} onSaved={() => setDialog(null)} /></Dialog> : null}
      {dialog === 'delete' ? (
        <Dialog title={t('deleteTitle')} onClose={() => setDialog(null)}>
          <p className="mb-4">{t('deleteText')}</p>
          <ErrorNote error={remove.error} />
          <Button look="danger" busy={remove.isPending} onClick={() => remove.mutate()}>{t('deleteConfirm')}</Button>
        </Dialog>
      ) : null}
    </>
  );
}
