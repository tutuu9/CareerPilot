'use client';
import { Download } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { InterviewPrep } from '@careerpilot/core/schemas';
import { DocumentEditor } from '@/components/document-editor';
import { Check, DemoTag, DownloadLink, Loaded, Note, PageHeader, Panel } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useDates } from '@/lib/text';
import type { DocumentDetails, ProfileView } from '@/lib/types';

export default function DocumentPage() {
  const { id } = useParams<{ id: string }>();
  const document = useApi<DocumentDetails>(`/documents/${id}`);
  return <Loaded query={document}>{(data) => <View document={data} />}</Loaded>;
}

function View({ document }: { document: DocumentDetails }) {
  const t = useTranslations('document');
  const e = useTranslations('enums.document');
  const dates = useDates();
  const [clause, setClause] = useState(document.type === 'CV' && document.locale === 'pl');
  const exportable = document.type !== 'INTERVIEW_PREP' && document.guard?.ok;
  return (
    <>
      <PageHeader
        title={<span className="flex flex-wrap items-center gap-3">{e(document.type)} {document.vacancy?.isDemo ? <DemoTag /> : null}</span>}
        lead={document.vacancy ? <Link href={`/vacancies/${document.vacancy.id}`} className="underline underline-offset-2">{[document.vacancy.title, document.vacancy.company].filter(Boolean).join(', ')}</Link> : document.title}
        actions={
          exportable ? (
            <>
              <DownloadLink href={`/documents/${document.id}/export?format=docx&clause=${clause}`} icon={Download}>DOCX</DownloadLink>
              <DownloadLink href={`/documents/${document.id}/export?format=pdf&clause=${clause}`} icon={Download}>PDF</DownloadLink>
            </>
          ) : null
        }
      />
      <div className="mb-6 space-y-3">
        <p className="text-sm text-muted">{t('origin', { model: document.model, version: document.version, date: dates.time(document.createdAt) })}</p>
        {exportable ? <Check checked={clause} onChange={(event) => setClause(event.target.checked)} label={t('clause')} /> : null}
        <Note tone="warn">{t('readFirst')}</Note>
      </div>
      {document.type === 'INTERVIEW_PREP' ? <Preparation content={document.content as unknown as InterviewPrep} /> : <DocumentEditor key={document.updatedAt} document={document} />}
    </>
  );
}

function Preparation({ content }: { content: InterviewPrep }) {
  const t = useTranslations('prep');
  const profile = useApi<ProfileView>('/profile');
  const names = new Map(profile.data?.facts.map((fact) => [fact.id, fact.title]));
  return (
    <div className="space-y-6">
      <Panel title={t('overview')}><p className="max-w-[72ch] whitespace-pre-line">{content.overview}</p></Panel>
      <Panel title={t('questions')}>
        <ol className="space-y-5">
          {content.questions.map((item, index) => {
            const facts = item.factIds.flatMap((id) => names.get(id) ?? []);
            return (
              <li key={index} className="max-w-[72ch]">
                <h3 className="font-semibold">{index + 1}. {item.question}</h3>
                <p className="text-sm text-muted">{t('why', { text: item.why })}</p>
                <p className="mt-1 whitespace-pre-line">{item.answerOutline}</p>
                <p className="mt-1 text-xs text-muted">{facts.length > 0 ? t('facts', { facts: facts.join(', ') }) : t('noFacts')}</p>
              </li>
            );
          })}
        </ol>
      </Panel>
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title={t('topics')}>
          <ul className="space-y-3">{content.topicsToReview.map((item, index) => <li key={index}><p className="font-medium">{item.topic}</p><p className="text-sm text-muted">{item.reason}</p></li>)}</ul>
        </Panel>
        <Panel title={t('ask')}>
          <ul className="list-disc space-y-2 pl-5">{content.questionsToAsk.map((item, index) => <li key={index}>{item}</li>)}</ul>
        </Panel>
      </div>
    </div>
  );
}
