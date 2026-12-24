'use client';
import { ChevronLeft, ChevronRight, Link2, SlidersHorizontal } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useEffect, useState } from 'react';
import { Button, ButtonLink, Check, Choices, Empty, ErrorNote, Field, Input, Loaded, PageHeader, Panel, Select } from '@/components/ui';
import { SourceLink, useSourceName, VacancyRow } from '@/components/vacancy-bits';
import { api, query, useAction, useApi } from '@/lib/api';
import { CONTRACT_TYPES, WORK_MODES, type ContractType, type WorkMode } from '@/lib/enums';
import { useDates } from '@/lib/text';
import type { DuplicatePair, VacancyPage } from '@/lib/types';

const FILTERS = ['q', 'cities', 'remoteAnywhere', 'workModes', 'contractTypes', 'employment', 'minMonthlyPln', 'minScore', 'sources', 'state', 'includeUnknown', 'includeDemo', 'sort', 'page'] as const;
type Filters = Partial<Record<(typeof FILTERS)[number], string>>;
const SOURCES = ['remotive', 'remoteok', 'arbeitnow', 'adzuna', 'jooble', 'rss', 'manual', 'gmail', 'browser'] as const;

export default function VacanciesPage() {
  return (
    <Suspense>
      <Vacancies />
    </Suspense>
  );
}

/** Filters live in the address, so a view can be bookmarked and "back" works. */
function Vacancies() {
  const t = useTranslations('vacancies');
  const search = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const duplicates = search.get('view') === 'duplicates';
  const filters = Object.fromEntries(FILTERS.flatMap((key) => (search.get(key) ? [[key, search.get(key)!]] : []))) as Filters;
  const set = (change: Filters) => {
    const next = query({ ...filters, page: '', ...change });
    router.replace(next ? `${path}?${next}` : path, { scroll: false });
  };
  const list = useApi<VacancyPage>(duplicates ? null : `/vacancies?${query(filters)}`, { refetchInterval: 60_000 });
  const pairs = useApi<DuplicatePair[]>('/vacancies/duplicates');

  return (
    <>
      <PageHeader title={t('title')} lead={t('lead')} actions={<ButtonLink href="/vacancies/import" look="primary" icon={Link2}>{t('import')}</ButtonLink>} />
      <nav aria-label={t('views')} className="mb-5 flex flex-wrap gap-1 border-b border-line">
        {(['all', 'new', 'updated', 'applied', 'hidden'] as const).map((state) => (
          <Tab key={state} on={!duplicates && (filters.state ?? 'all') === state} onClick={() => set({ state: state === 'all' ? '' : state })}>
            {t(`state.${state}`)}
          </Tab>
        ))}
        <Tab on={duplicates} onClick={() => router.replace(`${path}?view=duplicates`)}>
          {t('duplicates')} {pairs.data?.length ? `(${pairs.data.length})` : ''}
        </Tab>
      </nav>
      {duplicates ? (
        <Loaded query={pairs}>{(items) => <Duplicates items={items} />}</Loaded>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <FilterPanel filters={filters} set={set} />
          <Loaded query={list}>
            {(page) => (
              <Panel
                title={t('count', { count: page.total })}
                aside={
                  <Select aria-label={t('sort')} className="!w-auto" value={filters.sort ?? 'score'} onChange={(event) => set({ sort: event.target.value })}>
                    <option value="score">{t('byScore')}</option>
                    <option value="date">{t('byDate')}</option>
                  </Select>
                }
              >
                {page.items.length === 0 ? (
                  <Empty title={t('empty')}>{t('emptyHint')}</Empty>
                ) : (
                  page.items.map((vacancy) => <VacancyRow key={vacancy.id} vacancy={vacancy} />)
                )}
                {page.pages > 1 ? (
                  <div className="mt-4 flex items-center justify-between gap-3">
                    <Button small icon={ChevronLeft} disabled={page.page <= 1} onClick={() => set({ page: String(page.page - 1) })}>{t('previous')}</Button>
                    <span className="text-sm text-muted">{t('page', { page: page.page, pages: page.pages })}</span>
                    <Button small icon={ChevronRight} disabled={page.page >= page.pages} onClick={() => set({ page: String(page.page + 1) })}>{t('next')}</Button>
                  </div>
                ) : null}
              </Panel>
            )}
          </Loaded>
        </div>
      )}
    </>
  );
}

const Tab = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" aria-pressed={on} onClick={onClick} className={`-mb-px min-h-10 border-b-2 px-3 ${on ? 'border-accent font-semibold text-accent' : 'border-transparent text-muted hover:text-ink'}`}>
    {children}
  </button>
);

function FilterPanel({ filters, set }: { filters: Filters; set: (change: Filters) => void }) {
  const t = useTranslations('vacancies');
  const e = useTranslations('enums');
  const sourceName = useSourceName();
  const list = (value: string | undefined) => (value ? value.split(',') : []);
  const [open, setOpen] = useState(false);
  return (
    <div>
      <Button className="w-full lg:hidden" icon={SlidersHorizontal} aria-expanded={open} aria-controls="filters" onClick={() => setOpen(!open)}>
        {t('filters')}
      </Button>
      <div id="filters" className={`${open ? 'block' : 'hidden'} mt-3 space-y-4 rounded-lg border border-line bg-surface p-4 lg:mt-0 lg:block`}>
        <Typed label={t('search')} value={filters.q ?? ''} onCommit={(q) => set({ q })} type="search" />
        <Typed label={t('cities')} hint={t('citiesHint')} value={filters.cities ?? ''} onCommit={(cities) => set({ cities })} placeholder="Gdańsk, Gdynia" />
        {filters.cities ? <Check checked={filters.remoteAnywhere !== 'false'} onChange={(event) => set({ remoteAnywhere: event.target.checked ? '' : 'false' })} label={t('remoteAnywhere')} /> : null}
        <Choices<WorkMode> legend={t('workMode')} options={WORK_MODES} value={list(filters.workModes) as WorkMode[]} onChange={(value) => set({ workModes: value.join(',') })} label={(option) => e(`workMode.${option}`)} />
        <Choices<ContractType> legend={t('contract')} options={CONTRACT_TYPES} value={list(filters.contractTypes) as ContractType[]} onChange={(value) => set({ contractTypes: value.join(',') })} label={(option) => e(`contract.${option}`)} />
        <Field label={t('employment')}>
          {(id) => (
            <Select id={id} value={filters.employment ?? 'ANY'} onChange={(event) => set({ employment: event.target.value === 'ANY' ? '' : event.target.value })}>
              <option value="ANY">{t('any')}</option>
              <option value="FULL_TIME">{e('employment.FULL_TIME')}</option>
              <option value="PART_TIME">{e('employment.PART_TIME')}</option>
            </Select>
          )}
        </Field>
        <Typed label={t('minSalary')} hint={t('minSalaryHint')} value={filters.minMonthlyPln ?? ''} onCommit={(minMonthlyPln) => set({ minMonthlyPln })} type="number" />
        <Typed label={t('minScore')} value={filters.minScore ?? ''} onCommit={(minScore) => set({ minScore })} type="number" max={100} />
        <Choices legend={t('source')} options={SOURCES} value={list(filters.sources) as Array<(typeof SOURCES)[number]>} onChange={(value) => set({ sources: value.join(',') })} label={(option) => sourceName(option)} />
        <Check checked={filters.includeUnknown !== 'false'} onChange={(event) => set({ includeUnknown: event.target.checked ? '' : 'false' })} label={t('includeUnknown')} />
        <Check checked={filters.includeDemo !== 'false'} onChange={(event) => set({ includeDemo: event.target.checked ? '' : 'false' })} label={t('includeDemo')} />
        <Button small look="quiet" onClick={() => set(Object.fromEntries(FILTERS.map((key) => [key, ''])) as Filters)}>{t('reset')}</Button>
      </div>
    </div>
  );
}

/** Applies on Enter or when the field loses focus, not on every key. */
function Typed({ label, hint, value, onCommit, ...rest }: { label: string; hint?: string; value: string; onCommit: (value: string) => void; type?: string; placeholder?: string; max?: number }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const next = draft.trim();
    if (next !== value) onCommit(next);
  };
  return (
    <Field label={label} hint={hint}>
      {(id) => <Input id={id} {...rest} min={rest.type === 'number' ? 0 : undefined} value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={commit} onKeyDown={(event) => event.key === 'Enter' && commit()} />}
    </Field>
  );
}

function Duplicates({ items }: { items: DuplicatePair[] }) {
  const t = useTranslations('vacancies');
  const dates = useDates();
  const resolve = useAction(({ id, same }: { id: string; same: boolean }) => api(`/vacancies/duplicates/${id}`, { method: 'POST', body: { same } }));
  if (items.length === 0) return <Empty title={t('noDuplicates')}>{t('noDuplicatesHint')}</Empty>;
  return (
    <div className="space-y-4">
      <p className="text-muted">{t('duplicatesLead')}</p>
      <ErrorNote error={resolve.error} />
      {items.map((pair) => (
        <Panel key={pair.id}>
          <div className="grid gap-4 md:grid-cols-2">
            {[pair.a, pair.b].map((side) => (
              <div key={side.id} className="min-w-0">
                <ButtonLink href={`/vacancies/${side.id}`} look="quiet" small>{side.title}</ButtonLink>
                <p className="px-2.5 text-sm">{[side.company, side.locations.slice(0, 3).join(', ')].filter(Boolean).join(' · ')}</p>
                <p className="flex gap-3 px-2.5 text-xs text-muted">
                  <SourceLink vacancy={{ ...side, isDemo: false }} /> {dates.day(side.firstSeenAt)}
                </p>
              </div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button small look="primary" busy={resolve.isPending} onClick={() => resolve.mutate({ id: pair.id, same: true })}>{t('same')}</Button>
            <Button small busy={resolve.isPending} onClick={() => resolve.mutate({ id: pair.id, same: false })}>{t('different')}</Button>
            <span className="text-sm text-muted">{t('similarity', { percent: Math.round(pair.similarity * 100) })}</span>
          </div>
        </Panel>
      ))}
    </div>
  );
}
