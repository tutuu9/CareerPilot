'use client';
import { Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { createContext, useContext, useState, type ReactNode } from 'react';
import type { CvContent, LetterContent } from '@careerpilot/core/schemas';
import { api, useAction, useApi } from '@/lib/api';
import type { DocumentDetails, FactItem, ProfileView } from '@/lib/types';
import { Button, Check, ErrorNote, Input, Note, Panel, Textarea } from './ui';

type Issue = NonNullable<DocumentDetails['guard']>['issues'][number];
/* Only comparisons of words may misfire on a translation; the server refuses to accept the rest. */
const ATTESTABLE = ['NAME_NOT_IN_FACTS', 'NUMBER_NOT_IN_FACTS', 'TITLE_NOT_IN_FACT'];
const keyOf = (issue: Issue) => `${issue.code}|${issue.value}`;

interface Editor {
  issues: Issue[];
  facts: FactItem[];
  attested: string[];
  toggleAttested: (key: string) => void;
}
const EditorContext = createContext<Editor>({ issues: [], facts: [], attested: [], toggleAttested: () => undefined });

export function DocumentEditor({ document }: { document: DocumentDetails }) {
  const t = useTranslations('document');
  const profile = useApi<ProfileView>('/profile');
  const issues = document.guard?.issues ?? [];
  const [content, setContent] = useState(document.content as unknown as CvContent | LetterContent);
  const [attested, setAttested] = useState(() => issues.filter((issue) => issue.attested).map(keyOf));
  const [dirty, setDirty] = useState(false);
  const save = useAction(() => api(`/documents/${document.id}`, { method: 'PUT', body: { content, attested } }), { onSuccess: () => setDirty(false) });
  const edit = (next: CvContent | LetterContent) => {
    setContent(next);
    setDirty(true);
  };
  const open = issues.filter((issue) => issue.severity === 'error' && !issue.attested).length;
  const editor: Editor = {
    issues,
    facts: profile.data?.facts.filter((fact) => fact.confirmed) ?? [],
    attested,
    toggleAttested: (key) => {
      setAttested((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key]));
      setDirty(true);
    },
  };
  return (
    <EditorContext.Provider value={editor}>
      <div className="space-y-6">
        {open > 0 ? <Note tone="bad">{t('blocked', { count: open })}</Note> : <Note tone="good">{t('checked', { count: document.guard?.checkedClaims ?? 0 })}</Note>}
        {document.type === 'CV' ? <CvEditor content={content as CvContent} onChange={edit} /> : <LetterEditor content={content as LetterContent} onChange={edit} />}
        {content.notes.length > 0 ? (
          <Panel title={t('notes')}>
            <ul className="list-disc space-y-1 pl-5 text-sm">{content.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>
          </Panel>
        ) : null}
        <div className="sticky bottom-0 -mx-1 flex flex-wrap items-center gap-3 border-t border-line bg-page px-1 py-3">
          <Button look="primary" busy={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>{t('save')}</Button>
          <span className="text-sm text-muted">{t(dirty ? 'unsaved' : 'saved')}</span>
          <ErrorNote error={save.error} />
        </div>
      </div>
    </EditorContext.Provider>
  );
}

function Issues({ path }: { path: string }) {
  const t = useTranslations('document');
  const { issues, attested, toggleAttested } = useContext(EditorContext);
  return issues
    .filter((issue) => issue.path === path)
    .map((issue, index) => (
      <div key={index} className={`mt-1 rounded px-2 py-1.5 text-sm ${issue.severity === 'error' && !attested.includes(keyOf(issue)) ? 'bg-bad-soft text-bad' : 'bg-warn-soft text-warn'}`}>
        <p>{t(`issue.${issue.code}`, { value: issue.value })}</p>
        {ATTESTABLE.includes(issue.code) ? <Check checked={attested.includes(keyOf(issue))} onChange={() => toggleAttested(keyOf(issue))} label={t('attest')} /> : null}
      </div>
    ));
}

/** The profile facts a sentence rests on. */
function Facts({ ids, onChange }: { ids: readonly string[]; onChange: (ids: string[]) => void }) {
  const t = useTranslations('document');
  const { facts } = useContext(EditorContext);
  const names = facts.filter((fact) => ids.includes(fact.id)).map((fact) => fact.title);
  return (
    <details className="mt-1 text-sm">
      <summary className="text-muted">{names.length > 0 ? t('basedOn', { facts: names.join(', ') }) : t('noFacts')}</summary>
      <div className="mt-2 grid gap-x-4 rounded-md border border-line p-3 sm:grid-cols-2">
        {facts.map((fact) => (
          <Check key={fact.id} checked={ids.includes(fact.id)} onChange={(event) => onChange(event.target.checked ? [...ids, fact.id] : ids.filter((id) => id !== fact.id))} label={fact.title} />
        ))}
      </div>
    </details>
  );
}

type Claim = CvContent['headline'];

function ClaimField({ label, claim, path, onChange, onRemove }: { label: string; claim: Claim; path: string; onChange: (claim: Claim) => void; onRemove?: () => void }) {
  const t = useTranslations('document');
  return (
    <div data-path={path}>
      <div className="flex gap-2">
        <Textarea aria-label={label} rows={Math.min(8, Math.max(2, Math.ceil(claim.text.length / 80)))} value={claim.text} onChange={(event) => onChange({ ...claim, text: event.target.value })} />
        {onRemove ? <Button look="quiet" icon={Trash2} aria-label={t('remove')} title={t('remove')} onClick={onRemove} /> : null}
      </div>
      <Issues path={path} />
      {claim.about === 'PROFILE' || path === 'headline' ? <Facts ids={claim.factIds} onChange={(factIds) => onChange({ ...claim, factIds })} /> : <p className="mt-1 text-sm text-muted">{t(`about.${claim.about}`)}</p>}
    </div>
  );
}

const replaceAt = <T,>(items: readonly T[], index: number, item: T): T[] => items.map((entry, position) => (position === index ? item : entry));
const removeAt = <T,>(items: readonly T[], index: number): T[] => items.filter((_, position) => position !== index);

function Claims({ label, claims, path, onChange }: { label: string; claims: readonly Claim[]; path: string; onChange: (claims: Claim[]) => void }): ReactNode {
  return (
    <div className="space-y-3">
      {claims.map((claim, index) => (
        <ClaimField key={index} label={`${label} ${index + 1}`} claim={claim} path={`${path}.${index}`} onChange={(next) => onChange(replaceAt(claims, index, next))} {...(claims.length > 1 ? { onRemove: () => onChange(removeAt(claims, index)) } : {})} />
      ))}
    </div>
  );
}

function CvEditor({ content, onChange }: { content: CvContent; onChange: (content: CvContent) => void }) {
  const t = useTranslations('document');
  return (
    <>
      <Panel title={t('headline')}>
        <ClaimField label={t('headline')} claim={content.headline} path="headline" onChange={(headline) => onChange({ ...content, headline })} />
      </Panel>
      <Panel title={t('summary')}>
        <Claims label={t('summary')} claims={content.summary} path="summary" onChange={(summary) => onChange({ ...content, summary })} />
      </Panel>
      <Panel title={t('skills')}>
        <ul className="space-y-2">
          {content.skills.map((skill, index) => (
            <li key={index} data-path={`skills.${index}`}>
              <span className="inline-flex items-center gap-1 rounded bg-sunken py-0.5 pl-2">
                {skill.name}
                <button type="button" aria-label={t('removeSkill', { name: skill.name })} className="rounded p-1.5 text-muted hover:text-bad" onClick={() => onChange({ ...content, skills: removeAt(content.skills, index) })}>
                  <Trash2 size={14} aria-hidden />
                </button>
              </span>
              <Issues path={`skills.${index}`} />
            </li>
          ))}
        </ul>
      </Panel>
      {content.entries.map((entry, index) => {
        const path = `entries.${index}`;
        const update = (next: Partial<typeof entry>) => onChange({ ...content, entries: replaceAt(content.entries, index, { ...entry, ...next }) });
        return (
          <Panel key={index} title={t(`section.${entry.section}`)} aside={<Button small look="quiet" icon={Trash2} onClick={() => onChange({ ...content, entries: removeAt(content.entries, index) })}>{t('removeEntry')}</Button>}>
            <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_12rem]" data-path={path}>
              <Input aria-label={t('entryTitle')} value={entry.title} onChange={(event) => update({ title: event.target.value })} />
              <Input aria-label={t('period')} placeholder={t('period')} value={entry.period} onChange={(event) => update({ period: event.target.value })} />
            </div>
            <Issues path={path} />
            <Claims label={entry.title} claims={entry.bullets} path={`${path}.bullets`} onChange={(bullets) => update({ bullets })} />
          </Panel>
        );
      })}
    </>
  );
}

function LetterEditor({ content, onChange }: { content: LetterContent; onChange: (content: LetterContent) => void }) {
  const t = useTranslations('document');
  return (
    <Panel title={t('letter')}>
      <div className="space-y-4">
        <div>
          <Input aria-label={t('greeting')} value={content.greeting} onChange={(event) => onChange({ ...content, greeting: event.target.value })} />
          <Issues path="greeting" />
        </div>
        <Claims label={t('paragraph')} claims={content.paragraphs} path="paragraphs" onChange={(paragraphs) => onChange({ ...content, paragraphs })} />
        <div>
          <Input aria-label={t('closing')} value={content.closing} onChange={(event) => onChange({ ...content, closing: event.target.value })} />
          <Issues path="closing" />
        </div>
      </div>
    </Panel>
  );
}
