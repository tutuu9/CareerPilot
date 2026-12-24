'use client';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { safeHref, useDates, useSalary } from '@/lib/text';
import type { VacancyItem } from '@/lib/types';
import { DemoTag, ScoreDial, Tag } from './ui';

const SOURCE_NAMES: Record<string, string> = { remotive: 'Remotive', remoteok: 'Remote OK', arbeitnow: 'Arbeitnow', adzuna: 'Adzuna', jooble: 'Jooble', rss: 'RSS' };

export function useSourceName(): (key: string, origin?: string | null) => string {
  const t = useTranslations('sources.channels');
  return (key, origin) => {
    const name = SOURCE_NAMES[key] ?? (t.has(key) ? t(key) : key);
    return origin && origin !== name ? `${origin} (${name})` : name;
  };
}

/** Names the source and links to it. Several sources require exactly this. */
export function SourceLink({ vacancy }: { vacancy: Pick<VacancyItem, 'sourceKey' | 'origin' | 'url' | 'isDemo'> }) {
  const name = useSourceName()(vacancy.sourceKey, vacancy.origin);
  const href = vacancy.isDemo ? undefined : safeHref(vacancy.url);
  if (!href) return <span>{name}</span>;
  return (
    <a href={href} target="_blank" rel="noopener" className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-accent">
      {vacancy.sourceKey === 'adzuna' ? 'Jobs by Adzuna' : name}
      <ExternalLink size={12} aria-hidden />
    </a>
  );
}

export function Conditions({ vacancy }: { vacancy: Pick<VacancyItem, 'workMode' | 'contractTypes' | 'employmentType' | 'seniority' | 'salary' | 'locations'> }) {
  const t = useTranslations('enums');
  const salary = useSalary()(vacancy.salary);
  return (
    <div className="flex flex-wrap gap-1.5">
      <Tag tone={salary ? 'accent' : 'neutral'}>{salary ?? t('noSalary')}</Tag>
      <Tag>{t(`workMode.${vacancy.workMode}`)}</Tag>
      {vacancy.locations.length > 0 ? <Tag title={vacancy.locations.join(', ')}>{vacancy.locations.slice(0, 2).join(', ') + (vacancy.locations.length > 2 ? ` +${vacancy.locations.length - 2}` : '')}</Tag> : null}
      {vacancy.contractTypes.map((type) => (
        <Tag key={type}>{t(`contract.${type}`)}</Tag>
      ))}
      {vacancy.employmentType !== 'UNKNOWN' ? <Tag>{t(`employment.${vacancy.employmentType}`)}</Tag> : null}
      {vacancy.seniority !== 'UNKNOWN' ? <Tag>{t(`seniority.${vacancy.seniority}`)}</Tag> : null}
    </div>
  );
}

export function VacancyRow({ vacancy }: { vacancy: VacancyItem }) {
  const t = useTranslations('vacancies');
  const dates = useDates();
  const isNew = !vacancy.viewedAt;
  const isUpdated = vacancy.changedAt !== null && (!vacancy.viewedAt || vacancy.changedAt > vacancy.viewedAt);
  return (
    <article className="flex gap-4 border-b border-line py-4 last:border-b-0">
      <ScoreDial score={vacancy.score} engine={vacancy.scoreEngine} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className="min-w-0 break-words text-base font-semibold">
            <Link href={`/vacancies/${vacancy.id}`} className="hover:text-accent hover:underline">
              {vacancy.title}
            </Link>
          </h3>
          {vacancy.isDemo ? <DemoTag /> : null}
          {isUpdated ? <Tag tone="warn">{t('updated')}</Tag> : isNew ? <Tag tone="accent">{t('new')}</Tag> : null}
          {vacancy.applications[0] ? <Tag tone="good">{t('tracked')}</Tag> : null}
        </div>
        <p className="mb-2 text-muted">{vacancy.company || t('noCompany')}</p>
        <Conditions vacancy={vacancy} />
        <p className="mt-2 flex flex-wrap gap-x-3 text-xs text-muted">
          <SourceLink vacancy={vacancy} />
          <span>{vacancy.postedAt ? t('posted', { date: dates.day(vacancy.postedAt) }) : t('noPostedDate')}</span>
          <span>{t('found', { date: dates.day(vacancy.firstSeenAt) })}</span>
          {vacancy.duplicates.length > 0 ? <span>{t('alsoIn', { count: vacancy.duplicates.length })}</span> : null}
        </p>
      </div>
    </article>
  );
}
