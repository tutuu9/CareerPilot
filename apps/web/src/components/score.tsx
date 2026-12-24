'use client';
import { AlertTriangle, CircleHelp, Minus, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useApi } from '@/lib/api';
import { useDates } from '@/lib/text';
import type { ProfileView, VacancyDetails } from '@/lib/types';
import { Tag, type Tone } from './ui';

type Score = VacancyDetails['scores'][number];
interface Evidence {
  text: string;
  factIds?: string[];
  quote: string;
}
interface AiDetails {
  strengths: Evidence[];
  gaps: Evidence[];
  redFlags: Evidence[];
  dropped: number;
  truncated: boolean;
}
interface Criterion {
  criterion: string;
  points: number;
  max: number;
  verdict: 'good' | 'partial' | 'bad' | 'unknown';
  data: Record<string, string | number | string[]>;
  factIds: string[];
  quote: string;
}

function useFactNames(): (ids: readonly string[]) => string[] {
  const profile = useApi<ProfileView>('/profile');
  const names = new Map(profile.data?.facts.map((fact) => [fact.id, fact.title]));
  return (ids) => ids.flatMap((id) => names.get(id) ?? []);
}

/** Who scored, with what and when, and whether the number still holds. */
function Origin({ score }: { score: Score }) {
  const t = useTranslations('score');
  const dates = useDates();
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
      <span>{score.engine === 'AI' ? t('byAi', { model: score.model ?? '' }) : t('byRules')}</span>
      <span>{score.version}</span>
      <span>{dates.time(score.createdAt)}</span>
      {score.outdated ? <Tag tone="warn">{t(`outdated.${score.outdated}`)}</Tag> : null}
    </p>
  );
}

export function AiScore({ score }: { score: Score }) {
  const t = useTranslations('score');
  const details = score.details as unknown as AiDetails;
  return (
    <div className="space-y-4">
      <div>
        <p className="mb-1">
          <strong className="font-display text-xl">{score.score}</strong> <span className="text-muted">/ 100</span>
        </p>
        <p className="max-w-[72ch]">{score.summary}</p>
        <Origin score={score} />
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        <EvidenceList title={t('strengths')} empty={t('noStrengths')} items={details.strengths} icon={<Plus size={16} className="mt-1 shrink-0 text-good" aria-hidden />} />
        <EvidenceList title={t('gaps')} empty={t('noGaps')} items={details.gaps} icon={<Minus size={16} className="mt-1 shrink-0 text-bad" aria-hidden />} />
      </div>
      {details.redFlags.length > 0 ? <EvidenceList title={t('redFlags')} empty="" items={details.redFlags} icon={<AlertTriangle size={16} className="mt-1 shrink-0 text-warn" aria-hidden />} /> : null}
      {details.dropped > 0 ? <p className="text-xs text-muted">{t('dropped', { count: details.dropped })}</p> : null}
      {details.truncated ? <p className="text-xs text-muted">{t('truncated')}</p> : null}
    </div>
  );
}

function EvidenceList({ title, empty, items, icon }: { title: string; empty: string; items: Evidence[]; icon: ReactNode }) {
  const t = useTranslations('score');
  const names = useFactNames();
  return (
    <section>
      <h3 className="mb-2 font-semibold">{title}</h3>
      {items.length === 0 ? <p className="text-sm text-muted">{empty}</p> : null}
      <ul className="space-y-3">
        {items.map((item, index) => {
          const facts = names(item.factIds ?? []);
          return (
            <li key={index} className="flex gap-2">
              {icon}
              <div className="min-w-0 text-sm">
                <p>{item.text}</p>
                {item.quote ? <q className="mt-0.5 block break-words text-muted">{item.quote}</q> : null}
                {facts.length > 0 ? <p className="text-xs text-muted">{t('facts', { facts: facts.join(', ') })}</p> : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const VERDICT: Record<Criterion['verdict'], Tone> = { good: 'good', partial: 'warn', bad: 'bad', unknown: 'neutral' };

export function RuleScore({ score, open }: { score: Score; open: boolean }) {
  const t = useTranslations('score');
  const { results } = score.details as unknown as { results: Criterion[] };
  return (
    <details open={open} className="rounded-md border border-line">
      <summary className="px-3 py-2.5 font-semibold">{t('rulesTitle', { score: score.score })}</summary>
      <div className="space-y-3 px-3 pb-3">
        <Origin score={score} />
        <ul className="divide-y divide-line">
          {results.map((result) => (
            <li key={result.criterion} className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 py-2 text-sm">
              <span className="font-medium">{t(`criterion.${result.criterion}`)}</span>
              <span className="flex items-center gap-2 tabular-nums">
                <Tag tone={VERDICT[result.verdict]}>
                  {result.verdict === 'unknown' ? <CircleHelp size={12} aria-hidden /> : null}
                  {t(`verdict.${result.verdict}`)}
                </Tag>
                {result.points}/{result.max}
              </span>
              <div className="col-span-2 text-muted">
                <CriterionText result={result} />
                {result.quote && result.criterion !== 'role' ? <q className="block break-words text-xs">{result.quote}</q> : null}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

function CriterionText({ result }: { result: Criterion }) {
  const t = useTranslations('score.reason');
  const e = useTranslations('enums');
  const { criterion, data, verdict } = result;
  const list = (value: unknown) => (Array.isArray(value) ? value.join(', ') : '');
  const mode = (value: unknown) => e(`workMode.${String(value)}`);
  const lines: string[] = [];
  if (criterion === 'skills') {
    if (list(data['matched'])) lines.push(t('matched', { list: list(data['matched']) }));
    if (list(data['missing'])) lines.push(t('missing', { list: list(data['missing']) }));
    if (lines.length === 0) lines.push(t('noSkills'));
  } else if (criterion === 'role') lines.push(data['role'] ? t('role', { role: String(data['role']) }) : t(verdict === 'unknown' ? 'noRoles' : 'roleOther'));
  else if (criterion === 'location') {
    lines.push([mode(data['mode']), list(data['cities'])].filter(Boolean).join(', '));
    if (data['region'] === 'CLOSED') lines.push(t('regionClosed'));
    if (data['region'] === 'UNKNOWN') lines.push(t('regionUnclear'));
  } else if (criterion === 'languages') {
    lines.push(verdict === 'unknown' ? t('noLanguages') : t('languages', { list: list(data['required']) }));
    if (list(data['missing'])) lines.push(t('missing', { list: list(data['missing']) }));
  } else if (criterion === 'seniority') {
    if (data['level'] && data['level'] !== 'UNKNOWN') lines.push(e(`seniority.${String(data['level'])}`));
    if (Number(data['years']) > 0) lines.push(t('years', { count: Number(data['years']) }));
    if (lines.length === 0) lines.push(t('noLevel'));
  } else if (criterion === 'salary') lines.push(verdict === 'unknown' ? t('noSalary') : t('salary', { offered: Number(data['offered']), wanted: Number(data['wanted']) }));
  else if (criterion === 'contract') {
    const contracts = (Array.isArray(data['contracts']) ? data['contracts'] : []).map((type) => e(`contract.${type}`));
    lines.push(contracts.length > 0 ? contracts.join(', ') : t('noContract'));
  }
  return <p>{lines.join('. ')}</p>;
}
