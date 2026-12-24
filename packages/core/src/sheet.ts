import type { ApplicationStatus } from './schemas.js';
import { fold } from './text.js';

/** Spreadsheet programs run cells that start with these characters. */
export function safeCell(value: string): string {
  return /^[\s]*[=+\-@\t\r]/.test(value) && !/^-?\d+([.,]\d+)?$/.test(value.trim()) ? `'${value}` : value;
}

export function toCsv(rows: ReadonlyArray<ReadonlyArray<string | number | null>>): string {
  const cell = (value: string | number | null) => {
    if (value === null) return '';
    const text = typeof value === 'number' ? String(value) : safeCell(value);
    return /[",\n\r;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  /* The BOM makes Excel read Polish and Russian letters correctly. */
  return `\ufeff${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}

/** Parses CSV with a comma, semicolon or tab; Polish Excel saves semicolons. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\ufeff/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const separator = [';', '\t', ','].reduce((best, candidate) => (firstLine.split(candidate).length > firstLine.split(best).length ? candidate : best), ',');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === separator) {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      rows.push([...row, cell]);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length > 0) rows.push([...row, cell]);
  return rows.filter((entry) => entry.some((value) => value.trim() !== ''));
}

export const IMPORT_FIELDS = ['company', 'title', 'status', 'appliedAt', 'url', 'channel', 'location', 'salary', 'notes', 'contact'] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

const HEADERS: Record<ImportField, readonly string[]> = {
  company: ['company', 'firma', 'pracodawca', 'employer', 'компания', 'работодатель', 'фирма'],
  title: ['title', 'position', 'role', 'job', 'stanowisko', 'oferta', 'должность', 'вакансия', 'позиция', 'роль'],
  status: ['status', 'etap', 'stage', 'статус', 'этап', 'результат', 'ответ', 'wynik'],
  appliedAt: ['applied', 'date', 'data', 'data aplikacji', 'data wyslania', 'дата', 'дата отклика', 'дата отправки'],
  url: ['url', 'link', 'ссылка', 'odnosnik', 'адрес'],
  channel: ['source', 'channel', 'zrodlo', 'portal', 'источник', 'площадка', 'сайт', 'откуда'],
  location: ['location', 'city', 'miasto', 'lokalizacja', 'город', 'локация'],
  salary: ['salary', 'pay', 'wynagrodzenie', 'stawka', 'widelki', 'зарплата', 'оплата', 'вилка'],
  notes: ['notes', 'comment', 'comments', 'uwagi', 'notatki', 'komentarz', 'заметки', 'комментарий', 'примечание'],
  contact: ['contact', 'recruiter', 'kontakt', 'rekruter', 'контакт', 'рекрутер'],
};

export type ColumnMapping = Partial<Record<ImportField, number>>;

export function guessMapping(headers: readonly string[]): ColumnMapping {
  const folded = headers.map(fold);
  const mapping: ColumnMapping = {};
  const taken = new Set<number>();
  for (const exact of [true, false]) {
    for (const field of IMPORT_FIELDS) {
      if (mapping[field] !== undefined) continue;
      const names = HEADERS[field].map(fold);
      const index = folded.findIndex((header, position) => !taken.has(position) && header !== '' && names.some((name) => (exact ? header === name : header.includes(name))));
      if (index >= 0) {
        mapping[field] = index;
        taken.add(index);
      }
    }
  }
  return mapping;
}

const STATUS_WORDS: ReadonlyArray<[ApplicationStatus, readonly string[]]> = [
  ['REJECTED', ['reject', 'odmow', 'odrzuc', 'niestety', 'отказ', 'отклон']],
  ['WITHDRAWN', ['withdraw', 'rezygn', 'wycof', 'отозв', 'отказался']],
  ['ACCEPTED', ['accepted', 'zatrudnion', 'przyjet', 'принят', 'устроил']],
  ['OFFER', ['offer', 'propozycja', 'оффер']],
  ['TASK', ['task', 'zadanie', 'test', 'тест', 'задание']],
  ['INTERVIEW', ['interview', 'rozmow', 'spotkan', 'собесед', 'интервью', 'созвон']],
  ['SCREENING', ['screen', 'kontakt', 'odpowied', 'reply', 'скрин', 'ответили', 'в процессе', 'w trakcie']],
  ['APPLIED', ['applied', 'sent', 'wyslan', 'zaaplikowan', 'aplikowa', 'отправ', 'отклик', 'подал', 'ждем', 'ожидан', 'czekam']],
  ['SAVED', ['saved', 'todo', 'do wyslania', 'zapisan', 'сохран', 'планир']],
];

export function parseStatus(value: string): ApplicationStatus | null {
  const folded = fold(value);
  if (!folded) return null;
  return STATUS_WORDS.find(([, words]) => words.some((word) => folded.includes(fold(word))))?.[0] ?? null;
}

/** Reads ISO, Polish (31.12.2026) and Excel serial dates. Day comes first in ambiguous dates. */
export function parseSheetDate(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number') return value > 20_000 && value < 80_000 ? new Date(Math.round((value - 25_569) * 86_400_000)) : null;
  const text = value.trim();
  const build = (year: number, month: number, day: number) => {
    const date = new Date(Date.UTC(year, month - 1, day, 12));
    return date.getUTCMonth() === month - 1 && date.getUTCDate() === day && year >= 2000 && year < 2100 ? date : null;
  };
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text);
  if (iso) return build(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const local = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})\b/.exec(text);
  if (local) return build(local[3]!.length === 2 ? 2000 + Number(local[3]) : Number(local[3]), Number(local[2]), Number(local[1]));
  return null;
}
