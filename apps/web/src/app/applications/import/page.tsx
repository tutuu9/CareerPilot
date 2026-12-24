'use client';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FilePicker } from '@/components/file-picker';
import { Button, ButtonLink, ErrorNote, Note, PageHeader, Panel, Select, Tag } from '@/components/ui';
import { api, useAction, useApi } from '@/lib/api';
import { useDates } from '@/lib/text';
import type { PrivateFile, TablePreview } from '@/lib/types';

type Source = File | string;
type Mapping = Partial<Record<string, number>>;

function form(source: Source, mapping?: Mapping): FormData {
  const data = new FormData();
  if (typeof source === 'string') data.set('name', source);
  else data.set('file', source);
  if (mapping) data.set('mapping', JSON.stringify(mapping));
  return data;
}

export default function ImportTablePage() {
  const t = useTranslations('importTable');
  const e = useTranslations('enums.status');
  const dates = useDates();
  const files = useApi<PrivateFile[]>('/tables/files');
  const [source, setSource] = useState<Source | null>(null);
  const [table, setTable] = useState<TablePreview | null>(null);
  const preview = useAction(({ from, mapping }: { from: Source; mapping?: Mapping }) => api<TablePreview>('/tables/preview', { method: 'POST', body: form(from, mapping) }), {
    onSuccess: (result, { from }) => {
      setSource(from);
      setTable(result);
    },
  });
  const commit = useAction(() => api<{ imported: number; skipped: number }>('/tables/import', { method: 'POST', body: form(source!, table!.mapping as Mapping) }));
  const map = (field: string, column: string) => {
    const { [field]: _old, ...rest } = table!.mapping as Mapping;
    preview.mutate({ from: source!, mapping: column === '' ? rest : { ...rest, [field]: Number(column) } });
  };

  if (commit.data) {
    return (
      <>
        <PageHeader title={t('title')} />
        <Note tone="good" actions={<ButtonLink href="/applications" small>{t('openBoard')}</ButtonLink>}>{t('imported', commit.data)}</Note>
      </>
    );
  }
  return (
    <>
      <PageHeader title={t('title')} lead={t('lead')} />
      <div className="space-y-6">
        <Panel title={t('file')}>
          <FilePicker accept=".xlsx,.csv" folder="private/tables" files={files.data ?? []} busy={preview.isPending} onPick={(from) => preview.mutate({ from })} />
          <div className="mt-3"><ErrorNote error={preview.error} /></div>
        </Panel>
        {table ? (
          <>
            <Panel title={t('columns')}>
              <p className="mb-4 text-sm text-muted">{t('columnsLead')}</p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                {table.fields.map((field) => (
                  <label key={field} className="block min-w-0 text-sm font-medium">
                    {t(`field.${field}`)}
                    <Select className="mt-1 font-normal" value={(table.mapping as Mapping)[field] ?? ''} onChange={(event) => map(field, event.target.value)}>
                      <option value="">{t('skip')}</option>
                      {table.headers.map((header, index) => <option key={index} value={index}>{header || t('column', { number: index + 1 })}</option>)}
                    </Select>
                  </label>
                ))}
              </div>
            </Panel>
            <Panel title={t('preview')}>
              <p className="mb-3">{t('summary', { ready: table.ready, duplicates: table.duplicates, empty: table.empty })}</p>
              {table.unknownStatuses > 0 ? <div className="mb-3"><Note tone="warn">{t('unknownStatuses', { count: table.unknownStatuses })}</Note></div> : null}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[44rem] text-left text-sm">
                  <thead>
                    <tr className="border-b border-line text-muted">
                      {['company', 'title', 'status', 'appliedAt', 'channel'].map((field) => <th key={field} className="py-2 pr-3 font-medium">{t(`field.${field}`)}</th>)}
                      <th className="py-2 font-medium">{t('result')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {table.sample.map((row) => (
                      <tr key={row.row} className={`border-b border-line align-top ${row.problem ? 'text-muted' : ''}`}>
                        <td className="py-2 pr-3">{row.company}</td>
                        <td className="py-2 pr-3">{row.title}</td>
                        <td className="py-2 pr-3">{e(row.status)}{row.statusRecognised ? '' : ' ?'}</td>
                        <td className="whitespace-nowrap py-2 pr-3">{dates.day(row.appliedAt)}</td>
                        <td className="py-2 pr-3">{row.channel}</td>
                        <td className="py-2">{row.problem ? <Tag tone="warn">{t(`problem.${row.problem}`)}</Tag> : <Tag tone="good">{t('willImport')}</Tag>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 space-y-3">
                <ErrorNote error={commit.error} />
                <Button look="primary" busy={commit.isPending} disabled={table.ready === 0} onClick={() => commit.mutate()}>{t('commit', { count: table.ready })}</Button>
              </div>
            </Panel>
          </>
        ) : null}
      </div>
    </>
  );
}
