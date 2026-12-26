import type { Locale } from './schemas.js';

export interface ReportData {
  date: string;
  newVacancies: number;
  updatedVacancies: number;
  top: Array<{ title: string; company: string; place: string; score: number; engine: 'AI' | 'RULES'; url: string; source: string }>;
  interviews: Array<{ when: string; company: string; title: string }>;
  reminders: Array<{ text: string }>;
  replies: number;
  failedSources: string[];
}

const WORDS: Record<Locale, Record<string, string>> = {
  ru: { title: 'CareerPilot, отчёт за', fresh: 'Новых вакансий', updated: 'обновлено', top: 'Лучшие совпадения', interviews: 'Собеседования', reminders: 'Напоминания', replies: 'Новых ответов работодателей', failed: 'Не ответили источники', none: 'Новых подходящих вакансий нет.', AI: 'AI', RULES: 'правила' },
  pl: { title: 'CareerPilot, raport za', fresh: 'Nowe oferty', updated: 'zaktualizowane', top: 'Najlepsze dopasowania', interviews: 'Rozmowy', reminders: 'Przypomnienia', replies: 'Nowe odpowiedzi pracodawców', failed: 'Źródła bez odpowiedzi', none: 'Brak nowych pasujących ofert.', AI: 'AI', RULES: 'reguły' },
  en: { title: 'CareerPilot, report for', fresh: 'New jobs', updated: 'updated', top: 'Best matches', interviews: 'Interviews', reminders: 'Reminders', replies: 'New employer replies', failed: 'Sources that did not answer', none: 'No new matching jobs.', AI: 'AI', RULES: 'rules' },
};

export const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const TELEGRAM_LIMIT = 4096;

/** Telegram HTML. Whole blocks are dropped from the end when the message would be too long. */
export function renderReport(data: ReportData, locale: Locale): string {
  const w = WORDS[locale];
  const blocks: string[] = [
    `<b>${w['title']} ${escapeHtml(data.date)}</b>`,
    `${w['fresh']}: ${data.newVacancies}, ${w['updated']}: ${data.updatedVacancies}`,
  ];
  if (data.replies > 0) blocks.push(`${w['replies']}: ${data.replies}`);
  if (data.interviews.length > 0) {
    blocks.push([`<b>${w['interviews']}</b>`, ...data.interviews.map((item) => `• ${escapeHtml(`${item.when} — ${item.company}, ${item.title}`)}`)].join('\n'));
  }
  if (data.reminders.length > 0) blocks.push([`<b>${w['reminders']}</b>`, ...data.reminders.map((item) => `• ${escapeHtml(item.text)}`)].join('\n'));
  if (data.failedSources.length > 0) blocks.push(`${w['failed']}: ${escapeHtml(data.failedSources.join(', '))}`);
  if (data.top.length === 0) blocks.push(w['none']!);
  else {
    blocks.push(`<b>${w['top']}</b>`);
    for (const item of data.top) {
      const head = `<b>${item.score}</b> (${w[item.engine]}) <a href="${escapeHtml(item.url)}">${escapeHtml(item.title)}</a>`;
      blocks.push(`${head}\n${escapeHtml([item.company, item.place, item.source].filter(Boolean).join(' · '))}`);
    }
  }
  while (blocks.join('\n\n').length > TELEGRAM_LIMIT && blocks.length > 2) blocks.pop();
  return blocks.join('\n\n').slice(0, TELEGRAM_LIMIT);
}
