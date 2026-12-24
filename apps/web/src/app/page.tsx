'use client';
import { Bell, Bot, CalendarDays, Copy, Mail, Upload } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useReminderText } from '@/components/reminders';
import { ButtonLink, Empty, Loaded, Note, PageHeader, Panel } from '@/components/ui';
import { VacancyRow } from '@/components/vacancy-bits';
import { useApi } from '@/lib/api';
import { useDates, useErrorText } from '@/lib/text';
import type { Dashboard } from '@/lib/types';

export default function DashboardPage() {
  const t = useTranslations('dashboard');
  const dashboard = useApi<Dashboard>('/dashboard', { refetchInterval: 60_000 });
  return (
    <>
      <PageHeader title={t('title')} />
      <Loaded query={dashboard}>{(data) => <Overview data={data} />}</Loaded>
    </>
  );
}

function Overview({ data }: { data: Dashboard }) {
  const t = useTranslations('dashboard');
  const dates = useDates();
  const errorText = useErrorText();
  const reminderText = useReminderText();
  const figures: Array<[string, number, string]> = [
    ['newVacancies', data.newVacancies, '/vacancies?state=new'],
    ['updatedVacancies', data.updatedVacancies, '/vacancies?state=updated'],
    ['activeApplications', data.activeApplications, '/applications'],
    ['mailToReview', data.mailToReview, '/mail'],
  ];
  return (
    <div className="space-y-6">
      {data.confirmedFacts === 0 ? (
        <Note tone="warn" actions={<ButtonLink href="/profile" small icon={Upload}>{t('openProfile')}</ButtonLink>}>
          {data.unconfirmedFacts > 0 ? t('confirmFacts', { count: data.unconfirmedFacts }) : t('emptyProfile')}
        </Note>
      ) : null}
      {!data.ai.online ? (
        <Note tone="warn" actions={<ButtonLink href="/settings#ai" small icon={Bot}>{t('aiHow')}</ButtonLink>}>
          {t('aiOffline', { count: data.ai.queued })}
        </Note>
      ) : data.ai.problem ? (
        <Note tone="bad" actions={<ButtonLink href="/settings#ai" small icon={Bot}>{t('aiHow')}</ButtonLink>}>{errorText(data.ai.problem)}</Note>
      ) : null}
      {data.demo ? <Note>{t('demo')}</Note> : null}

      <dl className="grid grid-cols-2 overflow-hidden rounded-lg border border-line bg-surface lg:grid-cols-4">
        {figures.map(([key, value, href]) => (
          <Link key={key} href={href} className="border-line p-4 odd:border-r hover:bg-sunken max-lg:nth-[-n+2]:border-b lg:border-r lg:last:border-r-0">
            <dt className="text-sm text-muted">{t(key)}</dt>
            <dd className="font-display text-3xl font-semibold">{value}</dd>
          </Link>
        ))}
      </dl>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Panel title={t('top')} aside={<ButtonLink href="/vacancies?state=new" look="quiet" small>{t('allNew')}</ButtonLink>}>
          {data.top.length === 0 ? (
            <Empty title={t('noNew')}>
              <p>{t('noNewHint')}</p>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <ButtonLink href="/vacancies/import" small>{t('importLink')}</ButtonLink>
                <ButtonLink href="/sources" small>{t('openSources')}</ButtonLink>
              </div>
            </Empty>
          ) : (
            data.top.map((vacancy) => <VacancyRow key={vacancy.id} vacancy={vacancy} />)
          )}
        </Panel>
        <div className="space-y-6">
          <Panel title={t('interviews')}>
            {data.interviews.length === 0 ? <p className="text-sm text-muted">{t('noInterviews')}</p> : null}
            <ul className="space-y-3">
              {data.interviews.map((interview) => (
                <li key={interview.id} className="flex gap-3">
                  <CalendarDays size={18} className="mt-0.5 shrink-0 text-accent" aria-hidden />
                  <Link href={`/applications/${interview.application.id}`} className="min-w-0 hover:underline">
                    <span className="block font-medium">{dates.time(interview.startsAt)}</span>
                    <span className="text-sm text-muted">{interview.application.company}, {interview.application.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title={t('reminders')} aside={<ButtonLink href="/calendar" look="quiet" small>{t('all')}</ButtonLink>}>
            {data.reminders.length === 0 ? <p className="text-sm text-muted">{t('noReminders')}</p> : null}
            <ul className="space-y-3">
              {data.reminders.map((reminder) => (
                <li key={reminder.id} className="flex gap-3">
                  <Bell size={18} className="mt-0.5 shrink-0 text-accent" aria-hidden />
                  <div className="min-w-0">
                    <p className="font-medium">{reminderText(reminder.text)}</p>
                    {reminder.application ? (
                      <Link href={`/applications/${reminder.application.id}`} className="text-sm text-muted hover:underline">
                        {reminder.application.company}, {reminder.application.title}
                      </Link>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
          {data.duplicatesToReview > 0 || data.mailToReview > 0 ? (
            <Panel title={t('decisions')}>
              <ul className="space-y-2">
                {data.duplicatesToReview > 0 ? (
                  <li>
                    <Link href="/vacancies?view=duplicates" className="flex gap-3 hover:underline">
                      <Copy size={18} className="mt-0.5 shrink-0 text-accent" aria-hidden /> {t('duplicates', { count: data.duplicatesToReview })}
                    </Link>
                  </li>
                ) : null}
                {data.mailToReview > 0 ? (
                  <li>
                    <Link href="/mail" className="flex gap-3 hover:underline">
                      <Mail size={18} className="mt-0.5 shrink-0 text-accent" aria-hidden /> {t('mails', { count: data.mailToReview })}
                    </Link>
                  </li>
                ) : null}
              </ul>
            </Panel>
          ) : null}
        </div>
      </div>
    </div>
  );
}
