'use client';
import { RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { AiJob } from '@/components/ai-job';
import { Button, ButtonLink, Empty, ErrorNote, Loaded, Note, PageHeader, Panel, Select, Tag, type Tone } from '@/components/ui';
import { api, useAction, useApi } from '@/lib/api';
import { STATUSES } from '@/lib/enums';
import { useDates } from '@/lib/text';
import type { BoardItem, MailItem } from '@/lib/types';

const TONE: Record<string, Tone> = { REJECTION: 'bad', INTERVIEW_INVITE: 'good', OFFER: 'good', TASK: 'accent', QUESTION: 'accent' };

export default function MailPage() {
  const t = useTranslations('mail');
  const dates = useDates();
  const mail = useApi<{ messages: MailItem[]; lastSync: string | null; provider: string }>('/mail');
  const [jobId, setJobId] = useState<string | null>(null);
  const [showAlerts, setShowAlerts] = useState(false);
  const sync = useAction(() => api<{ jobId: string }>('/mail/sync', { method: 'POST' }), { onSuccess: (result) => setJobId(result.jobId) });
  const off = mail.data?.provider === 'off';
  return (
    <>
      <PageHeader title={t('title')} lead={t('lead')} actions={off ? null : <Button look="primary" icon={RefreshCw} busy={sync.isPending} onClick={() => sync.mutate()}>{t('sync')}</Button>} />
      <div className="space-y-4">
        {off ? <Note actions={<ButtonLink href="/settings#mail" small>{t('how')}</ButtonLink>}>{t('off')}</Note> : null}
        <ErrorNote error={sync.error} />
        <AiJob id={jobId} />
        <Loaded query={mail}>
          {({ messages, lastSync }) => {
            const visible = messages.filter((message) => showAlerts || !['JOB_ALERT', 'OTHER'].includes(message.classification));
            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
                  <span>{lastSync ? t('lastSync', { date: dates.time(lastSync) }) : t('never')}</span>
                  <Button small aria-pressed={showAlerts} onClick={() => setShowAlerts(!showAlerts)}>{t(showAlerts ? 'hideOther' : 'showOther', { count: messages.length - messages.filter((message) => !['JOB_ALERT', 'OTHER'].includes(message.classification)).length })}</Button>
                </div>
                {visible.length === 0 ? <Empty title={t('empty')}>{t('emptyHint')}</Empty> : visible.map((message) => <Message key={message.id} message={message} />)}
              </>
            );
          }}
        </Loaded>
      </div>
    </>
  );
}

function Message({ message }: { message: MailItem }) {
  const t = useTranslations('mail');
  const e = useTranslations('enums');
  const dates = useDates();
  const board = useApi<BoardItem[]>('/applications');
  const [applicationId, setApplicationId] = useState(message.applicationId ?? '');
  const [status, setStatus] = useState<string>(message.suggestedStatus ?? '');
  const accept = useAction(() => api(`/mail/${message.id}/accept`, { method: 'POST', body: { applicationId, status: status || null } }));
  const dismiss = useAction(() => api(`/mail/${message.id}/dismiss`, { method: 'POST' }));
  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-2">
        <Tag tone={TONE[message.classification] ?? 'neutral'}>{e(`mail.${message.classification}`)}</Tag>
        <h2 className="min-w-0 break-words font-semibold">{message.subject}</h2>
      </div>
      <p className="text-sm text-muted">{message.fromText} · {dates.time(message.receivedAt)}</p>
      <p className="mt-2 max-w-[72ch] break-words text-sm">{message.snippet}</p>
      <p className="mt-1 text-xs text-muted">
        {t('reason', { engine: message.engine === 'AI' ? 'AI' : t('rules'), percent: Math.round(message.confidence * 100), reason: message.reason || '—' })}
        {message.interviewAt ? ` · ${t('interviewAt', { date: dates.time(message.interviewAt) })}` : ''}
      </p>
      {message.accepted === null && message.classification !== 'JOB_ALERT' ? (
        <div className="mt-3 space-y-2 border-t border-line pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <Select aria-label={t('application')} className="!w-auto min-w-0 max-w-full flex-1 basis-60" value={applicationId} onChange={(event) => setApplicationId(event.target.value)}>
              <option value="">{t('chooseApplication')}</option>
              {board.data?.filter((item) => !item.isDemo).map((item) => <option key={item.id} value={item.id}>{item.company}, {item.title} ({e(`status.${item.status}`)})</option>)}
            </Select>
            <Select aria-label={t('status')} className="!w-auto" value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="">{t('keepStatus')}</option>
              {STATUSES.map((item) => <option key={item} value={item}>{e(`status.${item}`)}</option>)}
            </Select>
            <Button look="primary" busy={accept.isPending} disabled={!applicationId} onClick={() => accept.mutate()}>{t('accept')}</Button>
            <Button look="quiet" busy={dismiss.isPending} onClick={() => dismiss.mutate()}>{t('dismiss')}</Button>
          </div>
          <ErrorNote error={accept.error ?? dismiss.error} />
        </div>
      ) : message.application ? (
        <p className="mt-2 text-sm"><Link className="underline underline-offset-2" href={`/applications/${message.application.id}`}>{message.application.company}, {message.application.title}</Link></p>
      ) : null}
    </Panel>
  );
}
