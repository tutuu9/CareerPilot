'use client';
import { Download } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import { Button, Dialog, DownloadLink, ErrorNote, Field, Input, Loaded, Note, PageHeader, Panel, Tag } from '@/components/ui';
import { api, useAction, useApi } from '@/lib/api';
import { useDates, useErrorText } from '@/lib/text';
import type { SettingsView } from '@/lib/types';

export default function SettingsPage() {
  const t = useTranslations('settings');
  const settings = useApi<SettingsView>('/settings', { refetchInterval: 15_000 });
  return (
    <>
      <PageHeader title={t('title')} />
      <Suspense><GoogleOutcome /></Suspense>
      <Loaded query={settings}>
        {(data) => (
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
            <div className="space-y-6">
              <Ai data={data} />
              <Password />
              <OwnData />
            </div>
            <div className="space-y-6">
              <Mail data={data} />
              <Google data={data} />
              <Telegram data={data} />
            </div>
            <Audit data={data} />
          </div>
        )}
      </Loaded>
    </>
  );
}

function GoogleOutcome() {
  const t = useTranslations('settings');
  const errorText = useErrorText();
  const outcome = useSearchParams().get('google');
  if (!outcome) return null;
  return <div className="mb-6">{outcome === 'connected' ? <Note tone="good">{t('googleConnected')}</Note> : <Note tone="bad">{errorText(outcome)}</Note>}</div>;
}

const Command = ({ children }: { children: string }) => <pre className="overflow-x-auto rounded-md bg-sunken px-3 py-2 text-sm"><code>{children}</code></pre>;

function Ai({ data: { ai } }: { data: SettingsView }) {
  const t = useTranslations('settings');
  const j = useTranslations('ai');
  const dates = useDates();
  const errorText = useErrorText();
  return (
    <Panel id="ai" title={t('ai')} aside={ai.online ? <Tag tone={ai.heartbeat?.problem ? 'bad' : 'good'}>{t(ai.heartbeat?.problem ? 'aiProblem' : 'aiOnline')}</Tag> : <Tag tone="warn">{t('aiOffline')}</Tag>}>
      <div className="space-y-3">
        {ai.heartbeat?.problem ? <Note tone="bad">{errorText(ai.heartbeat.problem)}</Note> : null}
        {!ai.online ? (
          <>
            <p>{t('aiStart')}</p>
            <Command>pnpm agent</Command>
          </>
        ) : null}
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted">{t('provider')}</dt>
          <dd>{ai.heartbeat?.provider ?? ai.provider} {ai.heartbeat?.version}</dd>
          <dt className="text-muted">{t('models')}</dt>
          <dd>{t('modelsValue', ai.models)}</dd>
          <dt className="text-muted">{t('usage')}</dt>
          <dd>{t('usageValue', { used: ai.usedToday, limit: ai.dailyLimit, queued: ai.queued })}</dd>
        </dl>
        <Note>{t('aiPrivacy')}</Note>
        {ai.recent.length > 0 ? (
          <details>
            <summary className="text-sm font-medium">{t('aiJobs')}</summary>
            <ul className="mt-2 divide-y divide-line text-sm">
              {ai.recent.map((job) => (
                <li key={job.id} className="py-1.5">
                  <span className="font-medium">{j(`type.${job.type}`)}</span> <Tag tone={job.status === 'DONE' ? 'good' : job.status === 'FAILED' ? 'bad' : 'neutral'}>{j(`status.${job.status}`)}</Tag>{' '}
                  <span className="text-muted">{[dates.time(job.createdAt), job.model].filter(Boolean).join(' · ')}</span>
                  {job.error ? <span className="block text-bad">{errorText(job.error)}</span> : null}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </Panel>
  );
}

function Mail({ data }: { data: SettingsView }) {
  const t = useTranslations('settings');
  return (
    <Panel id="mail" title={t('mail')} aside={data.mailProvider === 'off' ? <Tag>{t('disabled')}</Tag> : <Tag tone="good">{t('enabled')}</Tag>}>
      <div className="space-y-2 text-sm">
        <p>{t(`mailMode.${data.mailProvider}`)}</p>
        <p className="text-muted">{t('mailStored')}</p>
        {data.mailProvider === 'off' ? <Command>MAIL_PROVIDER=claude-cli</Command> : null}
      </div>
    </Panel>
  );
}

function Google({ data: { google } }: { data: SettingsView }) {
  const t = useTranslations('settings');
  const dates = useDates();
  const connect = useAction((feature: 'gmail' | 'calendar') => api<{ url: string }>('/google/connect', { method: 'POST', body: { feature } }), { onSuccess: ({ url }) => window.location.assign(url) });
  const disconnect = useAction(() => api('/google/disconnect', { method: 'POST' }));
  return (
    <Panel title="Google" aside={google.connected ? <Tag tone={google.needsReauth ? 'warn' : 'good'}>{t(google.needsReauth ? 'needsReauth' : 'connected')}</Tag> : <Tag>{t('notConnected')}</Tag>}>
      <div className="space-y-3 text-sm">
        {!google.configured ? (
          <>
            <p>{t('googleSetup')}</p>
            <Command>{google.redirectUri}</Command>
          </>
        ) : (
          <>
            <p>{t('googleLead')}</p>
            {google.connectedAt ? <p className="text-muted">{t('connectedAt', { date: dates.time(google.connectedAt) })}</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button small busy={connect.isPending} onClick={() => connect.mutate('calendar')}>{t(google.calendar ? 'calendarAgain' : 'calendarConnect')}</Button>
              <Button small busy={connect.isPending} onClick={() => connect.mutate('gmail')}>{t(google.gmail ? 'gmailAgain' : 'gmailConnect')}</Button>
              {google.connected ? <Button small look="danger" busy={disconnect.isPending} onClick={() => disconnect.mutate()}>{t('disconnect')}</Button> : null}
            </div>
          </>
        )}
        <ErrorNote error={connect.error ?? disconnect.error} />
      </div>
    </Panel>
  );
}

function Telegram({ data }: { data: SettingsView }) {
  const t = useTranslations('settings');
  const dates = useDates();
  const [preview, setPreview] = useState<string | null>(null);
  const load = useAction(() => api<{ content: string }>('/report/preview'), { onSuccess: ({ content }) => setPreview(content) });
  const test = useAction(() => api('/report/test', { method: 'POST' }));
  const last = data.reports[0];
  return (
    <Panel title={t('telegram')} aside={data.telegram ? <Tag tone="good">{t('configured')}</Tag> : <Tag>{t('notConfigured')}</Tag>}>
      <div className="space-y-3 text-sm">
        <p>{data.telegram ? t('telegramOn', { time: data.reportTime, timezone: data.timezone }) : t('telegramSetup')}</p>
        {last ? <p className="text-muted">{last.sentAt ? t('reportSent', { date: dates.time(last.sentAt) }) : t('reportStored', { date: last.date })}</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button small busy={load.isPending} onClick={() => load.mutate()}>{t('preview')}</Button>
          <Button small disabled={!data.telegram} busy={test.isPending} onClick={() => test.mutate()}>{t('sendTest')}</Button>
        </div>
        {test.isSuccess ? <Note tone="good">{t('testSent')}</Note> : null}
        <ErrorNote error={load.error ?? test.error} />
        {preview !== null ? <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-md bg-sunken p-3">{plain(preview)}</pre> : null}
      </div>
    </Panel>
  );
}

/** Shown as text: the report's own markup never becomes HTML on this page. */
const plain = (html: string) => new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';

function Password() {
  const t = useTranslations('settings');
  const [form, setForm] = useState({ current: '', next: '' });
  const change = useAction(() => api('/auth/password', { method: 'POST', body: form }), { onSuccess: () => setForm({ current: '', next: '' }) });
  return (
    <Panel title={t('password')}>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          change.mutate();
        }}
      >
        <Field label={t('currentPassword')}>{(id) => <Input id={id} type="password" required autoComplete="current-password" value={form.current} onChange={(event) => setForm({ ...form, current: event.target.value })} />}</Field>
        <Field label={t('newPassword')} hint={t('passwordHint')}>{(id) => <Input id={id} type="password" required minLength={10} autoComplete="new-password" value={form.next} onChange={(event) => setForm({ ...form, next: event.target.value })} />}</Field>
        <ErrorNote error={change.error} />
        {change.isSuccess ? <Note tone="good">{t('passwordChanged')}</Note> : null}
        <Button type="submit" busy={change.isPending}>{t('changePassword')}</Button>
      </form>
    </Panel>
  );
}

function OwnData() {
  const t = useTranslations('settings');
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState('');
  const wipe = useAction(() => api('/data/wipe', { method: 'POST', body: { password } }), { onSuccess: () => router.push('/') });
  return (
    <Panel title={t('data')}>
      <div className="space-y-3 text-sm">
        <p>{t('dataLead')}</p>
        <div className="flex flex-wrap gap-2">
          <DownloadLink href="/data/export" icon={Download}>{t('export')}</DownloadLink>
          <Button small look="danger" onClick={() => setAsking(true)}>{t('wipe')}</Button>
        </div>
      </div>
      {asking ? (
        <Dialog title={t('wipeTitle')} onClose={() => setAsking(false)}>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              wipe.mutate();
            }}
          >
            <p>{t('wipeText')}</p>
            <Field label={t('currentPassword')}>{(id) => <Input id={id} type="password" required autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />}</Field>
            <ErrorNote error={wipe.error} />
            <Button type="submit" look="danger" busy={wipe.isPending}>{t('wipeConfirm')}</Button>
          </form>
        </Dialog>
      ) : null}
    </Panel>
  );
}

function Audit({ data }: { data: SettingsView }) {
  const t = useTranslations('settings');
  const a = useTranslations('audit');
  const dates = useDates();
  return (
    <Panel title={t('audit')} className="lg:col-span-2">
      <p className="mb-2 text-sm text-muted">{t('auditLead')}</p>
      <div className="max-h-96 overflow-auto">
        <table className="w-full text-left text-sm">
          <thead><tr className="border-b border-line text-muted"><th className="py-1.5 pr-3 font-medium">{t('when')}</th><th className="py-1.5 pr-3 font-medium">{t('who')}</th><th className="py-1.5 font-medium">{t('what')}</th></tr></thead>
          <tbody>
            {data.audit.map((row) => {
              const key = row.action.replace('.', '_');
              return (
                <tr key={row.id} className="border-b border-line last:border-b-0">
                  <td className="whitespace-nowrap py-1.5 pr-3 text-muted">{dates.time(row.at)}</td>
                  <td className="py-1.5 pr-3">{a(`actor.${row.actor}`)}</td>
                  <td className="py-1.5">{a.has(key) ? a(key) : row.action}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
