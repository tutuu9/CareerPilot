'use client';
import { Bookmark, Bot, EyeOff, Eye, ExternalLink, FileText, MailPlus, MessagesSquare, Send } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { AiJob } from '@/components/ai-job';
import { EmployerPanel } from '@/components/employer';
import { AiScore, RuleScore } from '@/components/score';
import { Button, ButtonLink, DemoTag, ErrorNote, Loaded, Note, PageHeader, Panel, ScoreDial, Select } from '@/components/ui';
import { Conditions, SourceLink, useSourceName } from '@/components/vacancy-bits';
import { api, useAction, useApi } from '@/lib/api';
import { LOCALE_NAMES, LOCALES, type Locale } from '@/lib/locale';
import { safeHref, useDates, useSalary } from '@/lib/text';
import type { AiJobView, VacancyDetails } from '@/lib/types';

export default function VacancyPage() {
  const { id } = useParams<{ id: string }>();
  /* A score from AI may arrive while the page is open. */
  const vacancy = useApi<VacancyDetails>(`/vacancies/${id}`, { refetchInterval: 10_000 });
  return <Loaded query={vacancy}>{(data) => <Vacancy vacancy={data} />}</Loaded>;
}

interface Change {
  field: string;
  before: string;
  after: string;
}

function Vacancy({ vacancy }: { vacancy: VacancyDetails }) {
  const t = useTranslations('vacancy');
  const dates = useDates();
  const sourceName = useSourceName();
  const application = vacancy.applications[0];
  const track = useAction((status: 'SAVED' | 'APPLIED') => api('/applications', { method: 'POST', body: { vacancyId: vacancy.id, status } }));
  const hide = useAction(() => api(`/vacancies/${vacancy.id}/hidden`, { method: 'PUT', body: { hidden: vacancy.status !== 'HIDDEN' } }));
  const unlink = useAction((id: string) => api(`/vacancies/${id}/unlink`, { method: 'POST' }));
  const href = vacancy.isDemo ? undefined : safeHref(vacancy.url);
  const ai = vacancy.scores.find((score) => score.engine === 'AI');
  const rules = vacancy.scores.find((score) => score.engine === 'RULES');

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            <ScoreDial score={vacancy.score} engine={vacancy.scoreEngine} size={64} />
            <span className="min-w-0 break-words">{vacancy.title}</span>
            {vacancy.isDemo ? <DemoTag /> : null}
          </span>
        }
        lead={vacancy.company || t('noCompany')}
        actions={
          <>
            {href ? <ButtonLink href={href} external icon={ExternalLink}>{t('open')}</ButtonLink> : null}
            {application ? (
              <ButtonLink href={`/applications/${application.id}`} look="primary">{t('openApplication')}</ButtonLink>
            ) : (
              <>
                <Button icon={Bookmark} busy={track.isPending} onClick={() => track.mutate('SAVED')}>{t('save')}</Button>
                <Button look="primary" icon={Send} busy={track.isPending} onClick={() => track.mutate('APPLIED')}>{t('applied')}</Button>
              </>
            )}
            <Button look="quiet" icon={vacancy.status === 'HIDDEN' ? Eye : EyeOff} busy={hide.isPending} onClick={() => hide.mutate()}>
              {t(vacancy.status === 'HIDDEN' ? 'show' : 'hide')}
            </Button>
          </>
        }
      />
      <div className="mb-6 space-y-3">
        <ErrorNote error={track.error ?? hide.error ?? unlink.error} />
        {vacancy.isDemo ? <Note>{t('demo')}</Note> : null}
        {vacancy.status === 'EXPIRED' ? <Note tone="warn">{t('expired', { date: dates.day(vacancy.lastSeenAt) })}</Note> : null}
        {vacancy.duplicateOf ? (
          <Note actions={<Button small onClick={() => unlink.mutate(vacancy.id)}>{t('notDuplicate')}</Button>}>
            {t('duplicateOf')} <Link className="underline" href={`/vacancies/${vacancy.duplicateOf.id}`}>{vacancy.duplicateOf.title}</Link>
          </Note>
        ) : null}
        {!application ? <p className="text-sm text-muted">{t('applyYourself')}</p> : null}
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-6">
          <ScorePanel vacancy={vacancy} ai={ai} rules={rules} />
          <Panel title={t('description')}>
            <div className="mb-4">
              <Conditions vacancy={vacancy} />
            </div>
            {vacancy.description ? <div className="max-w-[72ch] whitespace-pre-line break-words">{vacancy.description}</div> : <p className="text-muted">{t('noDescription')}</p>}
          </Panel>
          {vacancy.versions.length > 0 ? (
            <Panel title={t('changes')}>
              <ul className="space-y-4">
                {vacancy.versions.map((version) => (
                  <li key={version.id}>
                    <p className="text-sm font-medium">{dates.time(version.seenAt)}</p>
                    <ul className="mt-1 space-y-1 text-sm">
                      {(version.changes as unknown as Change[]).map((change, index) => (
                        <li key={index} className="break-words">
                          <span className="text-muted">{t.has(`field.${change.field}`) ? t(`field.${change.field}`) : change.field}:</span> <del className="text-muted"><Changed field={change.field} value={change.before} /></del> → <ins className="no-underline"><Changed field={change.field} value={change.after} /></ins>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
        </div>
        <div className="min-w-0 space-y-6">
          <Generate vacancy={vacancy} />
          <Panel title={t('source')}>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-muted">{t('from')}</dt>
              <dd><SourceLink vacancy={vacancy} /></dd>
              <dt className="text-muted">{t('postedAt')}</dt>
              <dd>{vacancy.postedAt ? dates.day(vacancy.postedAt) : t('unknown')}</dd>
              <dt className="text-muted">{t('firstSeen')}</dt>
              <dd>{dates.time(vacancy.firstSeenAt)}</dd>
              <dt className="text-muted">{t('lastSeen')}</dt>
              <dd>{dates.time(vacancy.lastSeenAt)}</dd>
              {vacancy.changedAt ? (
                <>
                  <dt className="text-muted">{t('changedAt')}</dt>
                  <dd>{dates.time(vacancy.changedAt)}</dd>
                </>
              ) : null}
            </dl>
            {vacancy.duplicates.length > 0 ? (
              <div className="mt-4 border-t border-line pt-3">
                <h3 className="mb-1 text-sm font-semibold">{t('alsoPublished')}</h3>
                <ul className="space-y-1.5 text-sm">
                  {vacancy.duplicates.map((copy) => (
                    <li key={copy.id} className="flex items-center justify-between gap-2">
                      {safeHref(copy.url) ? <a href={copy.url} target="_blank" rel="noopener" className="underline underline-offset-2">{sourceName(copy.sourceKey, copy.origin)}</a> : sourceName(copy.sourceKey, copy.origin)}
                      <Button small look="quiet" onClick={() => unlink.mutate(copy.id)}>{t('notDuplicate')}</Button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Panel>
          {vacancy.company && !vacancy.isDemo ? <EmployerPanel name={vacancy.company} /> : null}
          {vacancy.similar.length > 0 ? (
            <Panel title={t('similar')}>
              <ul className="space-y-2 text-sm">
                {vacancy.similar.map((item) => (
                  <li key={item.id}>
                    <Link href={`/vacancies/${item.id}`} className="font-medium hover:underline">{item.title}</Link>
                    <p className="text-muted">{item.company}</p>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
        </div>
      </div>
    </>
  );
}

/** Lists and pay are stored as JSON text; people see words. */
function Changed({ field, value }: { field: string; value: string }) {
  const e = useTranslations('enums');
  const salary = useSalary();
  if (!value) return '—';
  if (field === 'workMode') return e(`workMode.${value}`);
  if (field === 'employmentType') return e(`employment.${value}`);
  if (!['locations', 'contractTypes', 'salary'].includes(field)) return value;
  const parsed: unknown = JSON.parse(value);
  if (field === 'salary') return salary(parsed) ?? '—';
  return (parsed as string[]).map((item) => (field === 'contractTypes' ? e(`contract.${item}`) : item)).join(', ') || '—';
}

type Score = VacancyDetails['scores'][number];

function ScorePanel({ vacancy, ai, rules }: { vacancy: VacancyDetails; ai: Score | undefined; rules: Score | undefined }) {
  const t = useTranslations('score');
  const [jobId, setJobId] = useState<string | null>(null);
  const ask = useAction(() => api<{ jobId: string }>(`/vacancies/${vacancy.id}/score`, { method: 'POST' }), { onSuccess: (result) => setJobId(result.jobId) });
  return (
    <Panel title={t('title')} aside={<Button small icon={Bot} busy={ask.isPending} onClick={() => ask.mutate()}>{t(ai ? 'again' : 'ask')}</Button>}>
      <div className="space-y-5">
        <ErrorNote error={ask.error} />
        <AiJob id={jobId} />
        {ai ? <AiScore score={ai} /> : <p className="text-sm text-muted">{t('noAi')}</p>}
        {rules ? <RuleScore score={rules} open={!ai} /> : null}
        <p className="border-t border-line pt-3 text-xs text-muted">{t('disclaimer')}</p>
      </div>
    </Panel>
  );
}

function Generate({ vacancy }: { vacancy: VacancyDetails }) {
  const t = useTranslations('generate');
  const router = useRouter();
  const [locale, setLocale] = useState<Locale>(useLocale() as Locale);
  const [jobId, setJobId] = useState<string | null>(null);
  const start = useAction((type: 'CV' | 'LETTER' | 'INTERVIEW_PREP') => api<{ jobId: string }>('/documents', { method: 'POST', body: { type, vacancyId: vacancy.id, locale } }), { onSuccess: (result) => setJobId(result.jobId) });
  const open = useCallback((job: AiJobView) => (job.status === 'DONE' && job.resultId ? router.push(`/documents/${job.resultId}`) : undefined), [router]);
  return (
    <Panel title={t('title')}>
      <p className="mb-3 text-sm text-muted">{t('lead')}</p>
      <label className="mb-3 flex items-center gap-2 text-sm">
        {t('language')}
        <Select className="!w-auto" value={locale} onChange={(event) => setLocale(event.target.value as Locale)}>
          {LOCALES.map((item) => <option key={item} value={item}>{LOCALE_NAMES[item]}</option>)}
        </Select>
      </label>
      <div className="grid gap-2">
        <Button icon={FileText} busy={start.isPending} onClick={() => start.mutate('CV')}>{t('CV')}</Button>
        <Button icon={MailPlus} busy={start.isPending} onClick={() => start.mutate('LETTER')}>{t('LETTER')}</Button>
        <Button icon={MessagesSquare} busy={start.isPending} onClick={() => start.mutate('INTERVIEW_PREP')}>{t('INTERVIEW_PREP')}</Button>
      </div>
      <div className="mt-3 space-y-2">
        <ErrorNote error={start.error} />
        <AiJob id={jobId} onDone={open} />
        <p className="text-xs text-muted">{t('privacy')}</p>
      </div>
    </Panel>
  );
}
