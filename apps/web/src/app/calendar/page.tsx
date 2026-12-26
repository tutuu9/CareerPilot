'use client';
import { ChevronLeft, ChevronRight, Download, Plus } from 'lucide-react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { InterviewForm, InterviewList } from '@/components/interviews';
import { ReminderForm, ReminderList } from '@/components/reminders';
import { Button, cx, Dialog, DownloadLink, Loaded, PageHeader, Panel } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useDates } from '@/lib/text';
import type { InterviewItem, ReminderItem } from '@/lib/types';

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** Whole weeks from Monday to Sunday that cover the month. */
function weeksOf(month: Date): Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = 1 - ((first.getDay() + 6) % 7);
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  return Array.from({ length: Math.ceil((last - start + 1) / 7) * 7 }, (_, index) => new Date(month.getFullYear(), month.getMonth(), start + index));
}

export default function CalendarPage() {
  const t = useTranslations('calendar');
  const format = useFormatter();
  const dates = useDates();
  const [month, setMonth] = useState(() => new Date());
  const [adding, setAdding] = useState<Date | true | null>(null);
  const interviews = useApi<InterviewItem[]>('/interviews');
  const reminders = useApi<ReminderItem[]>('/reminders');
  const days = weeksOf(month);
  const shift = (step: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + step, 1));
  const now = new Date();

  return (
    <>
      <PageHeader
        title={t('title')}
        actions={
          <>
            <DownloadLink href="/interviews/calendar.ics" icon={Download}>{t('ics')}</DownloadLink>
            <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>{t('add')}</Button>
          </>
        }
      />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <Panel
          className="max-md:hidden"
          title={<span className="capitalize">{format.dateTime(month, { month: 'long', year: 'numeric' })}</span>}
          aside={
            <div className="flex gap-1">
              <Button small icon={ChevronLeft} aria-label={t('previous')} onClick={() => shift(-1)} />
              <Button small onClick={() => setMonth(new Date())}>{t('today')}</Button>
              <Button small icon={ChevronRight} aria-label={t('next')} onClick={() => shift(1)} />
            </div>
          }
        >
          <div className="grid grid-cols-7 gap-px overflow-hidden rounded-md border border-line bg-line text-sm">
            {days.slice(0, 7).map((day) => <div key={day.getDay()} className="bg-surface px-2 py-1.5 text-center text-xs text-muted">{format.dateTime(day, { weekday: 'short' })}</div>)}
            {days.map((day) => {
              const events = interviews.data?.filter((item) => sameDay(new Date(item.startsAt), day)) ?? [];
              return (
                <div key={day.toISOString()} className={cx('min-h-24 bg-surface p-1.5', day.getMonth() !== month.getMonth() && 'text-muted opacity-60')}>
                  <button
                    type="button"
                    aria-label={t('addOn', { date: format.dateTime(day, { day: 'numeric', month: 'long' }) })}
                    onClick={() => setAdding(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 10))}
                    className={cx('grid size-7 place-items-center rounded-full tabular-nums hover:bg-sunken', sameDay(day, now) && 'bg-accent font-semibold text-accent-ink')}
                  >
                    {day.getDate()}
                  </button>
                  {events.map((event) => (
                    <Link key={event.id} href={`/applications/${event.application.id}`} title={`${event.application.company}, ${event.application.title}`} className="mt-1 block truncate rounded bg-accent-soft px-1.5 py-0.5 text-xs font-medium text-accent hover:underline">
                      {dates.hour(event.startsAt)} {event.application.company}
                    </Link>
                  ))}
                </div>
              );
            })}
          </div>
        </Panel>
        <div className="space-y-6">
          <Panel title={t('upcoming')}>
            <Loaded query={interviews}>{(items) => <InterviewList linked items={items.filter((item) => new Date(item.endsAt) > now)} />}</Loaded>
          </Panel>
          <Panel title={t('reminders')}>
            <Loaded query={reminders}>{(items) => <ReminderList items={items} />}</Loaded>
            <ReminderForm />
          </Panel>
        </div>
      </div>
      {adding ? (
        <Dialog title={t('add')} onClose={() => setAdding(null)}>
          <InterviewForm {...(adding === true ? {} : { startsAt: adding })} onSaved={() => setAdding(null)} />
        </Dialog>
      ) : null}
    </>
  );
}
