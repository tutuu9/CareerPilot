'use client';
import { DndContext, KeyboardSensor, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { Bell, CalendarDays, Download, GripVertical, Plus, Upload } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ApplicationForm } from '@/components/application-form';
import { Button, ButtonLink, cx, DemoTag, Dialog, DownloadLink, Empty, ErrorNote, Input, Loaded, PageHeader, Select } from '@/components/ui';
import { api, useAction, useApi } from '@/lib/api';
import { STATUSES, type ApplicationStatus } from '@/lib/enums';
import { useDates } from '@/lib/text';
import type { BoardItem } from '@/lib/types';

const CLOSED: readonly ApplicationStatus[] = ['ACCEPTED', 'REJECTED', 'WITHDRAWN'];
/** A column shows this many cards at first: a long history would push everything else off the page. */
const PORTION = 30;

/** Case and accents do not matter: "lodz" finds "Łódź". */
const plain = (text: string) => text.toLowerCase().replaceAll('ł', 'l').normalize('NFD').replace(/\p{M}/gu, '');

export default function ApplicationsPage() {
  const t = useTranslations('applications');
  const board = useApi<BoardItem[]>('/applications');
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHeader
        title={t('title')}
        lead={t('lead')}
        actions={
          <>
            <ButtonLink href="/applications/import" icon={Upload}>{t('import')}</ButtonLink>
            <DownloadLink href="/tables/export?kind=applications&format=xlsx" icon={Download}>XLSX</DownloadLink>
            <DownloadLink href="/tables/export?kind=applications&format=csv" icon={Download}>CSV</DownloadLink>
            <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>{t('add')}</Button>
          </>
        }
      />
      <Loaded query={board}>
        {(items) =>
          items.length === 0 ? (
            <Empty title={t('empty')}>{t('emptyHint')}</Empty>
          ) : (
            <Board items={items} />
          )
        }
      </Loaded>
      {adding ? (
        <Dialog title={t('add')} onClose={() => setAdding(false)}>
          <ApplicationForm onSaved={() => setAdding(false)} />
        </Dialog>
      ) : null}
    </>
  );
}

function Board({ items }: { items: BoardItem[] }) {
  const t = useTranslations('applications');
  const e = useTranslations('enums.status');
  /* A dropped card stays in its new column while the server saves it. */
  const [pending, setPending] = useState<Record<string, ApplicationStatus>>({});
  const [showClosed, setShowClosed] = useState(false);
  const [query, setQuery] = useState('');
  const move = useAction(({ id, status }: { id: string; status: ApplicationStatus }) => api(`/applications/${id}/move`, { method: 'POST', body: { status } }));
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));
  const statusOf = (item: BoardItem) => pending[item.id] ?? item.status;
  const change = async (id: string, status: ApplicationStatus) => {
    setPending((current) => ({ ...current, [id]: status }));
    await move.mutateAsync({ id, status }).catch(() => undefined);
    setPending(({ [id]: _saved, ...rest }) => rest);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const item = items.find((entry) => entry.id === active.id);
    if (item && over && statusOf(item) !== over.id) void change(item.id, over.id as ApplicationStatus);
  };
  const words = plain(query).split(/\s+/).filter(Boolean);
  const found = items.filter((item) => {
    const text = plain([item.company, item.title, item.channel, item.location].join(' '));
    return words.every((word) => text.includes(word));
  });
  const closed = items.filter((item) => CLOSED.includes(statusOf(item))).length;
  const searching = words.length > 0;
  /* A search looks in closed ones too and leaves out empty columns: the only match could be off the screen. */
  const columns = STATUSES.filter((status) => (searching ? found.some((item) => statusOf(item) === status) : showClosed || !CLOSED.includes(status)));

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Input type="search" className="sm:!w-72" aria-label={t('search')} placeholder={t('search')} value={query} onChange={(event) => setQuery(event.target.value)} />
        {searching ? null : <Button small aria-pressed={showClosed} onClick={() => setShowClosed(!showClosed)}>{t(showClosed ? 'hideClosed' : 'showClosed', { count: closed })}</Button>}
      </div>
      <p className="mb-3 text-sm text-muted" role="status">{searching ? t('found', { count: found.length }) : t('hint')}</p>
      <ErrorNote error={move.error} />
      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
          {columns.map((status) => {
            const cards = found.filter((item) => statusOf(item) === status);
            return (
              <Column key={status} status={status} title={e(status)} cards={cards}>
                {(item) => <Card key={item.id} item={item} status={status} onMove={(next) => change(item.id, next)} />}
              </Column>
            );
          })}
        </div>
      </DndContext>
    </>
  );
}

function Column({ status, title, cards, children }: { status: ApplicationStatus; title: string; cards: BoardItem[]; children: (item: BoardItem) => React.ReactNode }) {
  const t = useTranslations('applications');
  const { setNodeRef, isOver } = useDroppable({ id: status });
  const [limit, setLimit] = useState(PORTION);
  return (
    <section ref={setNodeRef} aria-label={title} data-status={status} className={cx('flex min-h-64 w-64 shrink-0 flex-col rounded-lg border p-2', isOver ? 'border-accent bg-accent-soft' : 'border-transparent bg-sunken')}>
      <h2 className="flex items-center justify-between px-1 pb-2 text-sm font-semibold">
        {title} <span className="tabular-nums text-muted">{cards.length}</span>
      </h2>
      <div className="space-y-2">{cards.slice(0, limit).map(children)}</div>
      {cards.length > limit ? <Button small className="mt-2 w-full" onClick={() => setLimit(limit + PORTION)}>{t('more', { count: cards.length - limit })}</Button> : null}
    </section>
  );
}

function Card({ item, status, onMove }: { item: BoardItem; status: ApplicationStatus; onMove: (status: ApplicationStatus) => void }) {
  const t = useTranslations('applications');
  const e = useTranslations('enums.status');
  const dates = useDates();
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: item.id });
  const interview = item.interviews[0];
  return (
    <article ref={setNodeRef} data-card={item.id} style={transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined} className={cx('rounded-md border border-line bg-surface p-3', isDragging && 'relative z-10 shadow-lg')}>
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <Link href={`/applications/${item.id}`} className="block break-words font-semibold leading-snug hover:text-accent hover:underline">{item.title}</Link>
          <p className="break-words text-sm text-muted">{item.company}</p>
        </div>
        <button type="button" {...attributes} {...listeners} aria-label={t('drag', { title: item.title })} className="-mr-1 cursor-grab touch-none rounded p-1 text-muted hover:bg-sunken">
          <GripVertical size={16} aria-hidden />
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        {item.isDemo ? <DemoTag /> : null}
        {item.vacancy?.score != null ? <span>{t('score', { score: item.vacancy.score })}</span> : null}
        {item.appliedAt ? <span>{dates.day(item.appliedAt)}</span> : null}
        {interview ? <span className="inline-flex items-center gap-1 font-medium text-accent"><CalendarDays size={12} aria-hidden /> {dates.time(interview.startsAt)}</span> : null}
        {item._count.reminders > 0 ? <span className="inline-flex items-center gap-1"><Bell size={12} aria-hidden /> {item._count.reminders}</span> : null}
      </div>
      {/* The same move without dragging: for keyboards and phones. */}
      <Select aria-label={t('moveTo', { title: item.title })} className="mt-2 !min-h-8 !py-1 text-sm" value={status} onChange={(event) => onMove(event.target.value as ApplicationStatus)}>
        {STATUSES.map((option) => <option key={option} value={option}>{e(option)}</option>)}
      </Select>
    </article>
  );
}
