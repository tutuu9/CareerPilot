'use client';
import { Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, ButtonLink, Check, ErrorNote, Field, Input, Loaded, Note, PageHeader, Panel, Select } from '@/components/ui';
import { api, useAction, useApi } from '@/lib/api';
import { useDates, useErrorText } from '@/lib/text';
import type { ApplyOptions } from '@/lib/types';

const WAYS = ['shops', 'jobs', 'letters'] as const;
type Way = (typeof WAYS)[number];
/** Boards that usually have such jobs. The owner can tick the others too. */
const USUAL: Record<Way, readonly string[]> = { shops: ['olx.pl', 'pracuj.pl'], jobs: ['pracuj.pl', 'justjoin.it', 'nofluffjobs.com'], letters: [] };
const MAX = 20;

export default function ApplyPage() {
  const t = useTranslations('apply');
  const options = useApi<ApplyOptions>('/apply', { refetchInterval: 3_000 });
  return (
    <>
      <PageHeader title={t('title')} lead={t('lead')} />
      <Loaded query={options}>{(data) => <Launcher options={data} />}</Loaded>
    </>
  );
}

function Launcher({ options }: { options: ApplyOptions }) {
  const t = useTranslations('apply');
  const [way, setWay] = useState<Way>('shops');
  const [cv, setCv] = useState('');
  const [ticked, setTicked] = useState<Partial<Record<Way, string[]>>>({});
  const [send, setSend] = useState<'cv' | 'cv-message'>('cv-message');
  const [count, setCount] = useState('10');
  const allowed: string[] = options.sites.filter((site) => site.allowed).map((site) => site.host);
  const sites = (ticked[way] ?? USUAL[way]).filter((host) => allowed.includes(host));
  const start = useAction(() => api('/apply', { method: 'POST', body: { way, cv, sites, send: way === 'letters' ? 'cv-message' : send, count: Number(count) } }));
  const number = Number(count);
  const ready = options.agentOnline && cv !== '' && (way === 'letters' || sites.length > 0) && Number.isInteger(number) && number >= 1 && number <= Math.min(MAX, options.leftToday);
  return (
    <div className="space-y-4">
      {options.agentOnline ? null : <Note tone="warn">{t('agentOff')}</Note>}
      <LastRun last={options.last} />
      <Panel title={t('formTitle')}>
        <form
          className="max-w-2xl space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            start.mutate();
          }}
        >
          <Field label={t('way')} hint={t(`wayHint.${way}`)}>
            {(id) => (
              <Select id={id} value={way} onChange={(event) => setWay(event.target.value as Way)}>
                {WAYS.map((item) => <option key={item} value={item}>{t(`ways.${item}`)}</option>)}
              </Select>
            )}
          </Field>
          <Field label={t('cv')} hint={t('cvHint')}>
            {(id) => (
              <Select id={id} value={cv} required onChange={(event) => setCv(event.target.value)}>
                <option value="">{t('cvChoose')}</option>
                {options.cvs.map((item) => <option key={item.name} value={item.name}>{`${item.name}: ${item.file}`}</option>)}
              </Select>
            )}
          </Field>
          {way === 'letters' ? null : (
            <>
              <fieldset>
                <legend className="mb-1 text-sm font-medium">{t('sites')}</legend>
                {options.sites.map((site) => (
                  <Check
                    key={site.host}
                    checked={sites.includes(site.host)}
                    disabled={!site.allowed}
                    onChange={(event) => setTicked({ ...ticked, [way]: event.target.checked ? [...sites, site.host] : sites.filter((host) => host !== site.host) })}
                    label={site.allowed ? site.name : t('siteOff', { name: site.name })}
                  />
                ))}
                {allowed.length < options.sites.length ? <ButtonLink href="/sources" small>{t('allowSites')}</ButtonLink> : null}
                <p className="mt-1 text-xs text-muted">{t('linkedin')}</p>
              </fieldset>
              <Field label={t('send')}>
                {(id) => (
                  <Select id={id} value={send} onChange={(event) => setSend(event.target.value as typeof send)}>
                    <option value="cv-message">{t('sendCvMessage')}</option>
                    <option value="cv">{t('sendCv')}</option>
                  </Select>
                )}
              </Field>
            </>
          )}
          <Field label={t('count')} hint={t('left', { sent: options.sentToday, left: options.leftToday })}>
            {(id) => <Input id={id} type="number" min={1} max={Math.min(MAX, options.leftToday)} required value={count} onChange={(event) => setCount(event.target.value)} className="max-w-32" />}
          </Field>
          <ErrorNote error={start.error} />
          <Button type="submit" look="primary" icon={Send} busy={start.isPending} disabled={!ready}>{t('start')}</Button>
          <p className="text-sm text-muted">{t('nothingYet')}</p>
        </form>
      </Panel>
    </div>
  );
}

function LastRun({ last }: { last: ApplyOptions['last'] }) {
  const t = useTranslations('apply');
  const dates = useDates();
  const errorText = useErrorText();
  if (!last) return null;
  if (last.error) return <Note tone="bad">{errorText(last.error)}</Note>;
  if (last.openedAt) return <Note tone="good">{t('opened', { date: dates.time(last.openedAt), command: last.command })}</Note>;
  return last.expired ? <Note tone="warn">{t('expired')}</Note> : <Note>{t('waiting')}</Note>;
}
