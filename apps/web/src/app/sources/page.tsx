'use client';
import { ExternalLink, Play } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Check, ErrorNote, Field, Input, Loaded, Note, PageHeader, Panel, Tag, Textarea } from '@/components/ui';
import { api, useAction, useApi } from '@/lib/api';
import { safeHref, useDates, useErrorText } from '@/lib/text';
import type { AdapterView, SourcesView } from '@/lib/types';

export default function SourcesPage() {
  const t = useTranslations('sources');
  const dates = useDates();
  const errorText = useErrorText();
  const sources = useApi<SourcesView>('/sources', { refetchInterval: 10_000 });
  return (
    <>
      <PageHeader title={t('title')} lead={t('lead')} />
      <Loaded query={sources}>
        {(data) => (
          <div className="space-y-8">
            <div className="grid items-start gap-4 lg:grid-cols-2">{data.adapters.map((adapter) => <Adapter key={adapter.key} adapter={adapter} />)}</div>
            <Panel title={t('browserTitle')}>
              <p className="mb-3 max-w-prose">{t('browserLead')}</p>
              <ol className="mb-4 max-w-prose list-decimal space-y-1 pl-5 text-sm">{(['step1', 'step2', 'step3', 'step4'] as const).map((step) => <li key={step}>{t(step)}</li>)}</ol>
              <Note tone="warn">{t('browserWarning')}</Note>
              <ul className="mt-4 divide-y divide-line">{data.browserSites.map((site) => <Site key={site.host} site={site} />)}</ul>
              {data.inbox.length > 0 ? (
                <div className="mt-4 border-t border-line pt-3">
                  <h3 className="mb-1 font-semibold">{t('inbox')}</h3>
                  <ul className="space-y-1 text-sm">
                    {data.inbox.map((file) => (
                      <li key={file.sha256} className="flex flex-wrap gap-x-3">
                        <span className="break-all">{file.name}</span>
                        <span className="text-muted">{dates.time(file.at)}</span>
                        {file.error ? <span className="text-bad">{errorText(file.error)}</span> : <span>{t('inboxImported', { count: file.imported })}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </Panel>
            <Note>{t('linkedin')}</Note>
          </div>
        )}
      </Loaded>
    </>
  );
}

function Site({ site }: { site: SourcesView['browserSites'][number] }) {
  const t = useTranslations('sources');
  const dates = useDates();
  const ack = useAction((acknowledged: boolean) => api(`/sources/browser/${site.host}`, { method: 'PUT', body: { acknowledged } }));
  const key = site.host.replace('.', '_');
  return (
    <li className="py-3">
      <p className="font-medium">
        {site.name}{' '}
        <a href={site.termsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-normal underline underline-offset-2">{t('openSite')} <ExternalLink size={12} aria-hidden /></a>
      </p>
      <p className="text-sm text-muted">{t(`siteNote.${key}`)}</p>
      <Check checked={site.acknowledgedAt !== null} disabled={ack.isPending} onChange={(event) => ack.mutate(event.target.checked)} label={site.acknowledgedAt ? t('acknowledged', { date: dates.day(site.acknowledgedAt) }) : t('acknowledge')} />
      <ErrorNote error={ack.error} />
    </li>
  );
}

const LIST_FIELDS = ['searches', 'keywords'];

function Adapter({ adapter }: { adapter: AdapterView }) {
  const t = useTranslations('sources');
  const dates = useDates();
  const errorText = useErrorText();
  const { policy } = adapter;
  const toggle = useAction((enabled: boolean) => api(`/sources/${adapter.key}`, { method: 'PUT', body: { enabled } }));
  const run = useAction(() => api(`/sources/${adapter.key}/run`, { method: 'POST' }));
  const last = adapter.runs[0];
  const terms = safeHref(policy.termsUrl);
  return (
    <Panel
      title={<span className="flex items-center gap-2">{policy.name} {adapter.enabled ? <Tag tone="good">{t('on')}</Tag> : <Tag>{t('off')}</Tag>}</span>}
      aside={<Button small icon={Play} busy={run.isPending} disabled={!adapter.enabled} onClick={() => run.mutate()}>{t('run')}</Button>}
    >
      <p className="text-sm">{t(`note.${adapter.key}`)}</p>
      <p className="mt-1 text-sm text-muted">
        {t('limits', { max: policy.maxRequestsPerDay, used: adapter.requestsToday })}{' '}
        {terms ? <a href={terms} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2">{t('terms', { date: dates.day(policy.termsCheckedAt) })} <ExternalLink size={12} aria-hidden /></a> : null}
      </p>
      <div className="my-3 space-y-2">
        {adapter.missingEnv.length > 0 ? <Note tone="warn">{t('needsKey', { names: adapter.missingEnv.join(', ') })}</Note> : null}
        <Check checked={adapter.enabled} disabled={toggle.isPending || (!adapter.enabled && adapter.missingEnv.length > 0)} onChange={(event) => toggle.mutate(event.target.checked)} label={t('enable')} />
        <ErrorNote error={toggle.error ?? run.error} />
        {run.isSuccess ? <Note tone="good">{t('started')}</Note> : null}
      </div>
      {last ? (
        <p className="text-sm">
          <span className="text-muted">{t('lastRun', { date: dates.time(last.startedAt) })}</span>{' '}
          {last.finishedAt === null ? t('runningNow') : last.ok ? t('runResult', { fetched: last.fetched, created: last.created, updated: last.updated, duplicates: last.duplicates }) : <span className="text-bad">{errorText(last.error)}</span>}
        </p>
      ) : (
        <p className="text-sm text-muted">{t('neverRun')}</p>
      )}
      <details className="mt-3">
        <summary className="text-sm font-medium">{t('settings')}</summary>
        <AdapterSettings adapter={adapter} />
      </details>
    </Panel>
  );
}

type Feed = { name: string; url: string };

function AdapterSettings({ adapter }: { adapter: AdapterView }) {
  const t = useTranslations('sources');
  const [config, setConfig] = useState<Record<string, unknown>>(adapter.config);
  const [feeds, setFeeds] = useState(() => ((adapter.config['feeds'] as Feed[] | undefined) ?? []).map((feed) => `${feed.name} | ${feed.url}`).join('\n'));
  const [lists, setLists] = useState<Record<string, string>>(() => Object.fromEntries(LIST_FIELDS.map((key) => [key, ((adapter.config[key] as string[] | undefined) ?? []).join('\n')])));
  const lines = (text: string) => text.split('\n').map((line) => line.trim()).filter(Boolean);
  const save = useAction(() => {
    const next: Record<string, unknown> = { ...config };
    for (const key of LIST_FIELDS) if (key in config) next[key] = lines(lists[key] ?? '');
    if ('feeds' in config) {
      next['feeds'] = lines(feeds).map((line) => {
        const at = line.lastIndexOf('|');
        const url = line.slice(at + 1).trim();
        return { name: (at > 0 ? line.slice(0, at).trim() : url.replace(/^https?:\/\/([^/]+).*$/, '$1')).slice(0, 80), url };
      });
    }
    return api(`/sources/${adapter.key}`, { method: 'PUT', body: { config: next } });
  });
  return (
    <form
      className="mt-3 space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      {Object.entries(config).map(([key, value]) => {
        if (key === 'feeds') return <Field key={key} label={t('config.feeds')} hint={t('config.feedsHint')}>{(id) => <Textarea id={id} value={feeds} placeholder="Example | https://example.com/jobs.rss" onChange={(event) => setFeeds(event.target.value)} />}</Field>;
        if (LIST_FIELDS.includes(key)) return <Field key={key} label={t(`config.${key}`)} hint={t('config.listHint')}>{(id) => <Textarea id={id} rows={3} value={lists[key]} onChange={(event) => setLists({ ...lists, [key]: event.target.value })} />}</Field>;
        if (typeof value === 'boolean') return <Check key={key} checked={value} onChange={(event) => setConfig({ ...config, [key]: event.target.checked })} label={t(`config.${key}`)} />;
        return <Field key={key} label={t(`config.${key}`)}>{(id) => <Input id={id} value={String(value ?? '')} onChange={(event) => setConfig({ ...config, [key]: event.target.value })} />}</Field>;
      })}
      <ErrorNote error={save.error} />
      <div className="flex items-center gap-3">
        <Button type="submit" small busy={save.isPending}>{t('save')}</Button>
        {save.isSuccess ? <span role="status" className="text-sm text-good">{t('saved')}</span> : null}
      </div>
    </form>
  );
}
