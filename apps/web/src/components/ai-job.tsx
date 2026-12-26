'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { useApi } from '@/lib/api';
import { useErrorText } from '@/lib/text';
import type { AiJobView, AiStatus } from '@/lib/types';
import { Note } from './ui';

/** Follows one AI job until it ends, then refreshes the page's data. */
export function AiJob({ id, onDone }: { id: string | null; onDone?: (job: AiJobView) => void }) {
  const t = useTranslations('ai');
  const errorText = useErrorText();
  const client = useQueryClient();
  const reported = useRef<string | null>(null);
  const job = useApi<AiJobView>(id ? `/ai/jobs/${id}` : null, { refetchInterval: 2000 });
  const status = useApi<AiStatus>(id ? '/ai' : null);
  const data = job.data;
  const ended = data !== undefined && !['QUEUED', 'RUNNING'].includes(data.status);
  useEffect(() => {
    if (!ended || !data || reported.current === data.id) return;
    reported.current = data.id;
    void client.invalidateQueries({ predicate: (entry) => !String(entry.queryKey[0]).startsWith('/ai/jobs/') });
    onDone?.(data);
  }, [ended, data, client, onDone]);

  if (!id || !data) return null;
  if (data.status === 'DONE') return <Note tone="good">{t('done')}</Note>;
  if (data.status === 'FAILED') return <Note tone="bad">{errorText(data.error)}</Note>;
  if (data.status === 'SKIPPED') return <Note tone="warn">{t('skipped')}</Note>;
  if (data.error === 'USAGE_LIMIT') return <Note tone="warn">{errorText('USAGE_LIMIT')}</Note>;
  if (status.data && !status.data.online) return <Note tone="warn">{t('waitingForAgent')}</Note>;
  return <Note>{t(data.status === 'RUNNING' ? 'running' : 'queued')}</Note>;
}
