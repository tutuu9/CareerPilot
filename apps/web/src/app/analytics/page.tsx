'use client';
import { Download } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { DownloadLink, Empty, Loaded, PageHeader, Panel } from '@/components/ui';
import { useSourceName } from '@/components/vacancy-bits';
import { useApi } from '@/lib/api';
import type { Analytics } from '@/lib/types';

export default function AnalyticsPage() {
  const t = useTranslations('analytics');
  const analytics = useApi<Analytics>('/analytics');
  return (
    <>
      <PageHeader title={t('title')} lead={t('lead')} actions={<DownloadLink href="/tables/export?kind=vacancies&format=xlsx" icon={Download}>{t('exportVacancies')}</DownloadLink>} />
      <Loaded query={analytics}>{(data) => (data.total === 0 && data.sources.length === 0 ? <Empty title={t('empty')}>{t('emptyHint')}</Empty> : <Charts data={data} />)}</Loaded>
    </>
  );
}

function Charts({ data }: { data: Analytics }) {
  const t = useTranslations('analytics');
  const format = useFormatter();
  const sourceName = useSourceName();
  const applied = data.stages[0]?.count ?? 0;
  const percent = (part: number, whole: number) => (whole > 0 ? format.number(part / whole, { style: 'percent', maximumFractionDigits: 0 }) : '—');
  const responded = data.stages.find((stage) => stage.stage === 'RESPONDED')?.count ?? 0;
  const facts: Array<[string, string]> = [
    ['applied', String(applied)],
    ['responseRate', percent(responded, applied)],
    ['median', data.medianResponseDays === null ? '—' : t('days', { count: data.medianResponseDays })],
    ['waiting', String(data.waiting)],
  ];
  const week = (value: string) => format.dateTime(new Date(value), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return (
    <div className="space-y-6">
      <dl className="grid grid-cols-2 gap-x-8 gap-y-4 rounded-lg border border-line bg-surface p-5 lg:grid-cols-4">
        {facts.map(([key, value]) => (
          <div key={key}>
            <dt className="text-sm text-muted">{t(key)}</dt>
            <dd className="font-display text-2xl font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {/* Bars with their numbers written out: this is the chart and its table at once. */}
        <Panel title={t('funnel')}>
          <table className="w-full text-sm">
            <thead className="sr-only"><tr><th>{t('stageName')}</th><th>{t('share')}</th><th>{t('count')}</th><th>{t('fromPrevious')}</th></tr></thead>
            <tbody>
              {data.stages.map((stage) => (
                <tr key={stage.stage} title={`${t(`stage.${stage.stage}`)}: ${stage.count}`}>
                  <th scope="row" className="w-px whitespace-nowrap py-1.5 pr-3 text-left font-medium">{t(`stage.${stage.stage}`)}</th>
                  <td className="py-1.5"><span className="block h-5 rounded-r" style={{ width: `${applied > 0 ? Math.max(stage.count > 0 ? 1 : 0, (stage.count / applied) * 100) : 0}%`, background: 'var(--series)' }} /></td>
                  <td className="w-12 py-1.5 pl-3 text-right font-semibold tabular-nums">{stage.count}</td>
                  <td className="w-20 py-1.5 pl-3 text-right tabular-nums text-muted">{stage.fromPrevious === null ? '' : format.number(stage.fromPrevious, { style: 'percent', maximumFractionDigits: 0 })}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-muted">{t('funnelNote')}</p>
        </Panel>
        <Panel title={t('perWeek')}>
          {data.perWeek.length === 0 ? (
            <p className="text-sm text-muted">{t('noDates')}</p>
          ) : (
            <>
              <div className="h-56" role="img" aria-label={t('perWeekLabel', { list: data.perWeek.map((item) => `${week(item.week)}: ${item.count}`).join('; ') })}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.perWeek} margin={{ top: 8, right: 4, bottom: 0, left: -24 }} accessibilityLayer={false}>
                    <CartesianGrid vertical={false} stroke="var(--grid)" />
                    <XAxis dataKey="week" tickFormatter={week} tickLine={false} axisLine={{ stroke: 'var(--line)' }} tick={{ fill: 'var(--muted)', fontSize: 12 }} minTickGap={12} />
                    <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} />
                    <Tooltip
                      cursor={{ fill: 'var(--sunken)' }}
                      content={({ active, payload }) => {
                        const item = active ? (payload?.[0]?.payload as Analytics['perWeek'][number] | undefined) : undefined;
                        return item ? <div className="rounded-md border border-line bg-surface px-3 py-2 text-sm shadow-lg">{t('weekOf', { date: week(item.week) })}: <strong>{item.count}</strong></div> : null;
                      }}
                    />
                    <Bar dataKey="count" fill="var(--series)" maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="mt-2 text-xs text-muted">{t('weeksNote')}</p>
            </>
          )}
        </Panel>
        <Panel title={t('byChannel')}>
          <DataTable head={[t('channel'), t('applied'), t('answers'), t('interviews')]} rows={data.byChannel.map((row) => [row.channel || t('noChannel'), row.applied, `${row.responded} (${percent(row.responded, row.applied)})`, row.interviews])} empty={t('emptyHint')} />
        </Panel>
        <Panel title={t('bySource')}>
          <DataTable head={[t('source'), t('vacancies'), t('averageScore')]} rows={data.sources.map((row) => [sourceName(row.source), row.vacancies, row.averageScore ?? '—'])} empty={t('noVacancies')} />
        </Panel>
      </div>
    </div>
  );
}

function DataTable({ head, rows, empty }: { head: string[]; rows: Array<Array<string | number>>; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-muted">{head.map((title, index) => <th key={title} className={`py-1.5 font-medium ${index === 0 ? 'text-left' : 'pl-3 text-right'}`}>{title}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-b border-line last:border-b-0">{row.map((value, column) => <td key={column} className={`py-1.5 ${column === 0 ? 'break-words' : 'pl-3 text-right tabular-nums'}`}>{value}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
