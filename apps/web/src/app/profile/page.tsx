'use client';
import { Check as CheckIcon, Pencil, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { AiJob } from '@/components/ai-job';
import { FilePicker } from '@/components/file-picker';
import { Button, Check, Choices, Dialog, Empty, ErrorNote, Field, Input, Loaded, Note, PageHeader, Panel, Select, Tag, Textarea } from '@/components/ui';
import { api, useAction, useApi } from '@/lib/api';
import { CONTRACT_TYPES, FACT_KINDS, LANGUAGE_LEVELS, SENIORITIES, WORK_MODES, type ContractType, type WorkMode } from '@/lib/enums';
import { safeHref, useDates } from '@/lib/text';
import type { FactItem, ProfileView } from '@/lib/types';

export default function ProfilePage() {
  const t = useTranslations('profile');
  const profile = useApi<ProfileView>('/profile');
  return (
    <>
      <PageHeader title={t('title')} lead={t('lead')} />
      <Loaded query={profile}>
        {(data) => (
          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
            <Facts facts={data.facts} />
            <div className="space-y-6">
              <CvImport profile={data} />
              <Preferences preferences={data.preferences} />
            </div>
          </div>
        )}
      </Loaded>
    </>
  );
}

function CvImport({ profile }: { profile: ProfileView }) {
  const t = useTranslations('cvImport');
  const dates = useDates();
  const [useAi, setUseAi] = useState(false);
  const load = useAction((source: File | string) => {
    const data = new FormData();
    data.set('useAi', String(useAi));
    if (typeof source === 'string') data.set('name', source);
    else data.set('file', source);
    return api<{ suggested: number; alreadyImported: boolean; jobId: string | null }>('/profile/cv', { method: 'POST', body: data });
  });
  const remove = useAction((id: string) => api(`/profile/cv/${id}`, { method: 'DELETE' }));
  return (
    <Panel title={t('title')}>
      <p className="mb-3 text-sm text-muted">{t('lead')}</p>
      <div className="mb-4"><Check checked={useAi} onChange={(event) => setUseAi(event.target.checked)} label={t('useAi')} /></div>
      <FilePicker accept=".pdf,.docx" folder="private/cv" files={profile.files} busy={load.isPending} onPick={(source) => load.mutate(source)} />
      <div className="mt-3 space-y-2">
        <ErrorNote error={load.error ?? remove.error} />
        {load.data ? <Note tone="good">{load.data.alreadyImported ? t('already') : t('done', { count: load.data.suggested })}</Note> : null}
        <AiJob id={load.data?.jobId ?? null} />
      </div>
      {profile.documents.length > 0 ? (
        <ul className="mt-4 divide-y divide-line border-t border-line">
          {profile.documents.map((document) => (
            <li key={document.id} className="flex items-center justify-between gap-2 py-2 text-sm">
              <span className="min-w-0 break-all">{document.filename} <span className="text-muted">{dates.day(document.createdAt)}, {t('facts', { count: document._count.facts })}</span></span>
              <Button small look="quiet" icon={Trash2} aria-label={t('remove')} title={t('remove')} onClick={() => remove.mutate(document.id)} />
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}

function Facts({ facts }: { facts: FactItem[] }) {
  const t = useTranslations('facts');
  const e = useTranslations('enums.fact');
  const [editing, setEditing] = useState<FactItem | 'new' | null>(null);
  const confirm = useAction((ids: string[]) => api('/profile/facts/confirm', { method: 'POST', body: { ids } }));
  const remove = useAction((ids: string[]) => api('/profile/facts/delete', { method: 'POST', body: { ids } }));
  const suggested = facts.filter((fact) => !fact.confirmed);
  const confirmed = facts.filter((fact) => fact.confirmed);
  const row = (fact: FactItem) => (
    <li key={fact.id} className="flex items-start justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <p className="break-words font-medium">{fact.title} {fact.level ? <span className="font-normal text-muted">({fact.level})</span> : null}</p>
        {fact.detail ? <p className="whitespace-pre-line break-words text-sm text-muted">{fact.detail}</p> : null}
        <p className="flex flex-wrap gap-x-2 text-xs text-muted">
          {fact.period ? <span>{fact.period}</span> : null}
          {fact.tags.length > 0 ? <span>{fact.tags.join(', ')}</span> : null}
          {safeHref(fact.url) ? <a href={fact.url!} target="_blank" rel="noopener noreferrer" className="break-all underline">{fact.url}</a> : null}
          {fact.document ? <span>{t('from', { file: fact.document.filename })}</span> : null}
        </p>
      </div>
      <div className="flex shrink-0 gap-1">
        {fact.confirmed ? null : <Button small icon={CheckIcon} aria-label={t('confirmOne', { title: fact.title })} title={t('confirm')} onClick={() => confirm.mutate([fact.id])} />}
        <Button small look="quiet" icon={Pencil} aria-label={t('editOne', { title: fact.title })} title={t('edit')} onClick={() => setEditing(fact)} />
        <Button small look="quiet" icon={Trash2} aria-label={t('removeOne', { title: fact.title })} title={t('remove')} onClick={() => remove.mutate([fact.id])} />
      </div>
    </li>
  );
  return (
    <div className="space-y-6">
      <ErrorNote error={confirm.error ?? remove.error} />
      {suggested.length > 0 ? (
        <Panel title={t('suggested', { count: suggested.length })} aside={<Button small look="primary" busy={confirm.isPending} onClick={() => confirm.mutate(suggested.map((fact) => fact.id))}>{t('confirmAll')}</Button>}>
          <p className="mb-2 text-sm text-muted">{t('suggestedLead')}</p>
          <ul className="divide-y divide-line">{suggested.map(row)}</ul>
        </Panel>
      ) : null}
      <Panel title={t('confirmed', { count: confirmed.length })} aside={<Button small icon={Plus} onClick={() => setEditing('new')}>{t('add')}</Button>}>
        {confirmed.length === 0 ? <Empty title={t('empty')}>{t('emptyHint')}</Empty> : null}
        {FACT_KINDS.map((kind) => {
          const items = confirmed.filter((fact) => fact.kind === kind);
          return items.length === 0 ? null : (
            <section key={kind} className="mb-4 last:mb-0">
              <h3 className="flex items-center gap-2 border-b border-line pb-1 text-sm font-semibold text-muted">{e(kind)} <Tag>{items.length}</Tag></h3>
              <ul className="divide-y divide-line">{items.map(row)}</ul>
            </section>
          );
        })}
      </Panel>
      {editing ? <Dialog title={t(editing === 'new' ? 'add' : 'edit')} onClose={() => setEditing(null)}><FactForm fact={editing === 'new' ? null : editing} onSaved={() => setEditing(null)} /></Dialog> : null}
    </div>
  );
}

function FactForm({ fact, onSaved }: { fact: FactItem | null; onSaved: () => void }) {
  const t = useTranslations('facts');
  const e = useTranslations('enums.fact');
  const [form, setForm] = useState({ kind: fact?.kind ?? 'SKILL', title: fact?.title ?? '', detail: fact?.detail ?? '', tags: fact?.tags.join(', ') ?? '', level: fact?.level ?? '', period: fact?.period ?? '', url: fact?.url ?? '' });
  const save = useAction(
    () => api(fact ? `/profile/facts/${fact.id}` : '/profile/facts', { method: fact ? 'PUT' : 'POST', body: { ...form, tags: splitList(form.tags), level: form.level || null, period: form.period || null } }),
    { onSuccess: onSaved },
  );
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value });
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <Field label={t('kind')}>{(id) => <Select id={id} value={form.kind} onChange={set('kind')}>{FACT_KINDS.map((kind) => <option key={kind} value={kind}>{e(kind)}</option>)}</Select>}</Field>
      <Field label={t('name')}>{(id) => <Input id={id} required maxLength={300} value={form.title} onChange={set('title')} />}</Field>
      <Field label={t('detail')} hint={t('detailHint')}>{(id) => <Textarea id={id} rows={5} value={form.detail} onChange={set('detail')} />}</Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('level')}>{(id) => <Input id={id} value={form.level} onChange={set('level')} />}</Field>
        <Field label={t('period')}>{(id) => <Input id={id} placeholder="2025–2026" value={form.period} onChange={set('period')} />}</Field>
      </div>
      <Field label={t('tags')} hint={t('commaHint')}>{(id) => <Input id={id} value={form.tags} onChange={set('tags')} />}</Field>
      <Field label={t('url')}>{(id) => <Input id={id} type="url" value={form.url} onChange={set('url')} />}</Field>
      <ErrorNote error={save.error} />
      <Button type="submit" look="primary" busy={save.isPending}>{t('save')}</Button>
    </form>
  );
}

const splitList = (text: string) => text.split(/[,\n]/).map((item) => item.trim()).filter(Boolean);

function Preferences({ preferences }: { preferences: ProfileView['preferences'] }) {
  const t = useTranslations('preferences');
  const e = useTranslations('enums');
  const [form, setForm] = useState({
    ...preferences,
    targetRoles: preferences.targetRoles.join('\n'),
    cities: preferences.cities.join(', '),
    minMonthlyPln: preferences.minMonthlyPln?.toString() ?? '',
    languages: preferences.languages.map((language) => `${language.code} ${language.level}`).join(', '),
  });
  const languages = splitList(form.languages).map((item) => {
    const [code = '', level = ''] = item.split(/\s+/);
    return { code: code.toLowerCase(), level: level.toUpperCase() };
  });
  const wrongLanguage = languages.some(({ code, level }) => !/^[a-z]{2,3}$/.test(code) || !(LANGUAGE_LEVELS as readonly string[]).includes(level));
  const save = useAction(() => api('/profile', { method: 'PUT', body: { ...form, targetRoles: splitList(form.targetRoles), cities: splitList(form.cities), minMonthlyPln: form.minMonthlyPln ? Number(form.minMonthlyPln) : null, languages } }));
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value });
  return (
    <Panel title={t('title')}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!wrongLanguage) save.mutate();
        }}
      >
        <Field label={t('targetRoles')} hint={t('rolesHint')}>{(id) => <Textarea id={id} rows={5} value={form.targetRoles} onChange={set('targetRoles')} />}</Field>
        <Field label={t('cities')} hint={t('commaHint')}>{(id) => <Input id={id} value={form.cities} onChange={set('cities')} />}</Field>
        <Choices<WorkMode> legend={t('workModes')} options={WORK_MODES} value={form.workModes} onChange={(workModes) => setForm({ ...form, workModes })} label={(option) => e(`workMode.${option}`)} />
        <Choices<ContractType> legend={t('contractTypes')} options={CONTRACT_TYPES} value={form.contractTypes} onChange={(contractTypes) => setForm({ ...form, contractTypes })} label={(option) => e(`contract.${option}`)} />
        <Check checked={form.partTimeOk} onChange={(event) => setForm({ ...form, partTimeOk: event.target.checked })} label={t('partTimeOk')} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('maxSeniority')}>{(id) => <Select id={id} value={form.maxSeniority} onChange={set('maxSeniority')}>{SENIORITIES.map((level) => <option key={level} value={level}>{e(`seniority.${level}`)}</option>)}</Select>}</Field>
          <Field label={t('minMonthlyPln')}>{(id) => <Input id={id} type="number" min={0} value={form.minMonthlyPln} onChange={set('minMonthlyPln')} />}</Field>
        </div>
        <Field label={t('languages')} hint={t('languagesHint')}>{(id) => <Input id={id} aria-invalid={wrongLanguage} placeholder="pl B2, en B1" value={form.languages} onChange={set('languages')} />}</Field>
        {wrongLanguage ? <Note tone="bad">{t('languagesWrong')}</Note> : null}
        <fieldset className="space-y-3 border-t border-line pt-4">
          <legend className="sr-only">{t('contacts')}</legend>
          <p className="text-sm text-muted">{t('contactsLead')}</p>
          <Field label={t('fullName')}>{(id) => <Input id={id} autoComplete="name" value={form.fullName} onChange={set('fullName')} />}</Field>
          <Field label={t('headline')}>{(id) => <Input id={id} value={form.headline} onChange={set('headline')} />}</Field>
          <Field label={t('summary')}>{(id) => <Textarea id={id} value={form.summary} onChange={set('summary')} />}</Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('email')}>{(id) => <Input id={id} type="email" autoComplete="email" value={form.email} onChange={set('email')} />}</Field>
            <Field label={t('phone')}>{(id) => <Input id={id} type="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} />}</Field>
          </div>
        </fieldset>
        <ErrorNote error={save.error} />
        <div className="flex items-center gap-3">
          <Button type="submit" look="primary" busy={save.isPending}>{t('save')}</Button>
          {save.isSuccess ? <span role="status" className="text-sm text-good">{t('saved')}</span> : null}
        </div>
      </form>
    </Panel>
  );
}
