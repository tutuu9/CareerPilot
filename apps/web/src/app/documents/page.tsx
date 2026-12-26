'use client';
import { Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button, ButtonLink, DemoTag, Empty, ErrorNote, Loaded, PageHeader, Panel, Tag } from '@/components/ui';
import { api, useAction, useApi } from '@/lib/api';
import { useDates } from '@/lib/text';
import type { DocumentItem } from '@/lib/types';

export default function DocumentsPage() {
  const t = useTranslations('documents');
  const e = useTranslations('enums.document');
  const dates = useDates();
  const documents = useApi<DocumentItem[]>('/documents');
  const remove = useAction((id: string) => api(`/documents/${id}`, { method: 'DELETE' }));
  return (
    <>
      <PageHeader title={t('title')} lead={t('lead')} />
      <ErrorNote error={remove.error} />
      <Loaded query={documents}>
        {(items) =>
          items.length === 0 ? (
            <Empty title={t('empty')}>
              <p>{t('emptyHint')}</p>
              <div className="mt-3"><ButtonLink href="/vacancies" small>{t('openVacancies')}</ButtonLink></div>
            </Empty>
          ) : (
            <Panel>
              <ul className="divide-y divide-line">
                {items.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link href={`/documents/${item.id}`} className="font-semibold hover:text-accent hover:underline">{e(item.type)}: {item.title}</Link>
                        <Tag>{item.locale.toUpperCase()}</Tag>
                        {item.ok === false ? <Tag tone="bad">{t('needsFix')}</Tag> : item.ok ? <Tag tone="good">{t('ready')}</Tag> : null}
                        {item.vacancy?.isDemo ? <DemoTag /> : null}
                      </div>
                      <p className="text-sm text-muted">{[item.vacancy?.company, dates.time(item.createdAt), item.model].filter(Boolean).join(' · ')}</p>
                    </div>
                    <Button small look="quiet" icon={Trash2} aria-label={t('remove')} title={t('remove')} onClick={() => remove.mutate(item.id)} />
                  </li>
                ))}
              </ul>
            </Panel>
          )
        }
      </Loaded>
    </>
  );
}
