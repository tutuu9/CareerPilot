import { describe, expect, it } from 'vitest';
import { buildFunnel, classifyMail, guessMapping, matchApplication, parseCsv, parseSheetDate, parseStatus, renderReport, safeCell, suggestStatus, toCsv, type FunnelInput, type ReportData } from '../src/index.js';

describe('CSV', () => {
  it('neutralises formulas but keeps numbers', () => {
    expect(safeCell('=HYPERLINK("http://evil")')).toBe('\'=HYPERLINK("http://evil")');
    expect(safeCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(safeCell(' +cmd')).toBe("' +cmd");
    expect(safeCell('-12,5')).toBe('-12,5');
    expect(safeCell('Junior')).toBe('Junior');
  });
  it('round-trips quotes, separators and line breaks', () => {
    const rows = [['Firma', 'Uwagi'], ['Łódź, "A"', 'line 1\nline 2']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
  it('reads semicolon files saved by Polish Excel', () => {
    expect(parseCsv('\ufeffFirma;Status\r\nACME;Wysłane\r\n;\r\n')).toEqual([['Firma', 'Status'], ['ACME', 'Wysłane']]);
  });
});

describe('spreadsheet import', () => {
  it('maps headers in three languages', () => {
    expect(guessMapping(['Компания', 'Должность', 'Дата отклика', 'Статус', 'Ссылка'])).toEqual({ company: 0, title: 1, appliedAt: 2, status: 3, url: 4 });
    expect(guessMapping(['Data aplikacji', 'Firma', 'Stanowisko', 'Etap', 'Link do oferty'])).toEqual({ appliedAt: 0, company: 1, title: 2, status: 3, url: 4 });
  });
  it.each([['Odmowa', 'REJECTED'], ['Отказ', 'REJECTED'], ['Rozmowa 12.01', 'INTERVIEW'], ['Отправлено', 'APPLIED'], ['Wysłane', 'APPLIED'], ['тестовое задание', 'TASK'], ['???', null]])('reads the status %s', (text, expected) => {
    expect(parseStatus(text)).toBe(expected);
  });
  it('reads dates day first and rejects impossible ones', () => {
    expect(parseSheetDate('05.12.2026')?.toISOString().slice(0, 10)).toBe('2026-12-05');
    expect(parseSheetDate('2026-12-05')?.toISOString().slice(0, 10)).toBe('2026-12-05');
    expect(parseSheetDate(46361)?.toISOString().slice(0, 10)).toBe('2026-12-05');
    expect(parseSheetDate('31.02.2026')).toBeNull();
    expect(parseSheetDate('wczoraj')).toBeNull();
  });
});

describe('mail', () => {
  it.each([
    ['Dziękujemy za aplikację', '', 'CONFIRMATION'],
    ['Twoja aplikacja', 'Niestety, wybraliśmy innych kandydatów', 'REJECTION'],
    ['Zaproszenie na rozmowę', '', 'INTERVIEW_INVITE'],
    ['Nowe oferty pracy dla Ciebie', '', 'JOB_ALERT'],
    ['Faktura', '', 'OTHER'],
  ])('classifies "%s"', (subject, body, expected) => {
    expect(classifyMail(subject, body).classification).toBe(expected);
  });
  it('recognises a polite rejection that opens with thanks', () => {
    expect(classifyMail('Dziękujemy za aplikację', 'Niestety nie zdecydowaliśmy się').classification).toBe('REJECTION');
  });
  it('never moves an application backwards or out of a final state', () => {
    expect(suggestStatus('CONFIRMATION', 'INTERVIEW')).toBeNull();
    expect(suggestStatus('INTERVIEW_INVITE', 'REJECTED')).toBeNull();
    expect(suggestStatus('INTERVIEW_INVITE', 'APPLIED')).toBe('INTERVIEW');
    expect(suggestStatus('REJECTION', 'INTERVIEW')).toBe('REJECTED');
  });
  it('links a mail only when the application is unambiguous', () => {
    const applications = [{ id: '1', company: 'Northwind Sp. z o.o.', title: 'AI Operator' }, { id: '2', company: 'Northwind', title: 'IT Support' }, { id: '3', company: 'Globex', title: 'Tester' }];
    const mail = { from: 'HR <jobs@globex.example>', subject: 'Hello', company: '', role: '' };
    expect(matchApplication(mail, applications)).toBe('3');
    expect(matchApplication({ ...mail, from: 'hr@northwind.example' }, applications)).toBeNull();
    expect(matchApplication({ ...mail, from: 'hr@northwind.example', subject: 'Rozmowa: IT Support' }, applications)).toBe('2');
  });
});

describe('buildFunnel', () => {
  const day = (value: number) => new Date(Date.UTC(2026, 11, value));
  const item = (patch: Partial<FunnelInput>): FunnelInput => ({ status: 'APPLIED', history: [], appliedAt: day(1), firstResponseAt: null, channel: 'A', ...patch });
  it('counts every stage an application has passed', () => {
    const funnel = buildFunnel([
      item({}),
      item({ status: 'REJECTED', history: ['APPLIED', 'INTERVIEW'], firstResponseAt: day(5) }),
      item({ status: 'OFFER', history: ['APPLIED', 'INTERVIEW'], firstResponseAt: day(3), channel: 'B' }),
      item({ status: 'SAVED', appliedAt: null }),
    ]);
    expect(funnel.stages.map((stage) => stage.count)).toEqual([3, 2, 2, 1, 0]);
    expect(funnel.medianResponseDays).toBe(3);
    expect(funnel.waiting).toBe(1);
    expect(funnel.byChannel[0]).toEqual({ channel: 'A', applied: 2, responded: 1, interviews: 1 });
  });
  it('handles an empty board without dividing by zero', () => {
    const funnel = buildFunnel([]);
    expect(funnel.stages.every((stage) => stage.count === 0 && stage.fromPrevious === null)).toBe(true);
    expect(funnel.medianResponseDays).toBeNull();
  });
});

describe('renderReport', () => {
  const data: ReportData = { date: '24.12.2026', newVacancies: 2, updatedVacancies: 1, top: [], interviews: [], reminders: [], replies: 0, failedSources: [] };
  const top = (count: number) => Array.from({ length: count }, (_, index) => ({ title: `Job <${index}>`, company: 'A & B', place: 'Gdańsk', score: 80, engine: 'RULES' as const, url: 'https://example.com/?a=1&b=2', source: 'Remotive' }));
  it('escapes HTML and names the source and the engine', () => {
    const text = renderReport({ ...data, top: top(1) }, 'ru');
    expect(text).toContain('<a href="https://example.com/?a=1&amp;b=2">Job &lt;0&gt;</a>');
    expect(text).toContain('A &amp; B · Gdańsk · Remotive');
    expect(text).toContain('(правила)');
  });
  it('fits the Telegram limit without cutting a tag', () => {
    const text = renderReport({ ...data, top: top(200) }, 'pl');
    expect(text.length).toBeLessThanOrEqual(4096);
    expect(text.split('<a ').length).toBe(text.split('</a>').length);
  });
});
