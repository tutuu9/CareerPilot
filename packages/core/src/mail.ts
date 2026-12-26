import type { ApplicationStatus, MailClass } from './schemas.js';
import { fold, hasTerm, normalizeCompany } from './text.js';

const RULES: ReadonlyArray<[MailClass, number, readonly string[]]> = [
  ['REJECTION', 0.8, ['niestety', 'nie zdecydowalismy', 'wybralismy innych', 'innego kandydata', 'innych kandydatow', 'unfortunately', 'not to move forward', 'other candidates', 'not been selected', 'к сожалению']],
  ['OFFER', 0.7, ['oferta zatrudnienia', 'propozycja zatrudnienia', 'job offer', 'pleased to offer', 'offer letter', 'оффер']],
  ['TASK', 0.7, ['zadanie rekrutacyjne', 'zadanie testowe', 'test task', 'take-home', 'home assignment', 'coding challenge', 'тестовое задание']],
  ['INTERVIEW_INVITE', 0.75, ['zaproszenie na rozmowe', 'zapraszamy na rozmowe', 'rozmowa kwalifikacyjna', 'rozmowe kwalifikacyjna', 'umowic rozmowe', 'interview invitation', 'schedule an interview', 'invite you to an interview', 'schedule a call', 'собеседование']],
  ['JOB_ALERT', 0.8, ['nowe oferty', 'oferty pracy dla ciebie', 'job alert', 'new jobs', 'jobs for you', 'rekomendowane oferty', 'powiadomienie o ofertach']],
  ['CONFIRMATION', 0.75, ['dziekujemy za aplikacje', 'dziekujemy za przeslanie', 'otrzymalismy twoja aplikacje', 'potwierdzenie aplikacji', 'thank you for applying', 'thank you for your application', 'received your application', 'спасибо за отклик']],
  ['QUESTION', 0.5, ['prosimy o informacje', 'prosze o odpowiedz', 'could you please', 'oczekiwania finansowe', 'salary expectations', 'dostepnosc']],
];

/** Keyword fallback for when AI is off. Its confidence stays below the AI's on purpose. */
export function classifyMail(subject: string, body: string): { classification: MailClass; confidence: number; matched: string } {
  const text = fold(`${subject}\n${body}`);
  for (const [classification, confidence, terms] of RULES) {
    const matched = terms.find((term) => hasTerm(text, term));
    if (matched) return { classification, confidence, matched };
  }
  return { classification: 'OTHER', confidence: 0.3, matched: '' };
}

/** The status a reply suggests. The owner confirms it; nothing moves by itself. */
export function suggestStatus(classification: MailClass, current: ApplicationStatus): ApplicationStatus | null {
  const order: ApplicationStatus[] = ['SAVED', 'APPLIED', 'SCREENING', 'TASK', 'INTERVIEW', 'OFFER'];
  const target: Partial<Record<MailClass, ApplicationStatus>> = {
    CONFIRMATION: 'APPLIED',
    QUESTION: 'SCREENING',
    TASK: 'TASK',
    INTERVIEW_INVITE: 'INTERVIEW',
    OFFER: 'OFFER',
    REJECTION: 'REJECTED',
  };
  const next = target[classification];
  if (!next || next === current || ['ACCEPTED', 'REJECTED', 'WITHDRAWN'].includes(current)) return null;
  if (next === 'REJECTED') return next;
  return order.indexOf(next) > order.indexOf(current) ? next : null;
}

export interface MailCandidate {
  id: string;
  company: string;
  title: string;
}

/** Links a mail to an application by company, then by title. Returns null when it is ambiguous. */
export function matchApplication(mail: { from: string; subject: string; company: string; role: string }, applications: readonly MailCandidate[]): string | null {
  const text = fold(`${mail.from}\n${mail.subject}\n${mail.company}`);
  const byCompany = applications.filter((application) => {
    const name = normalizeCompany(application.company);
    return name.length >= 3 && (hasTerm(text, name) || (name.replace(/ /g, '').length >= 4 && text.replace(/[ -]/g, '').includes(name.replace(/ /g, ''))));
  });
  if (byCompany.length <= 1) return byCompany[0]?.id ?? null;
  const subject = fold(`${mail.subject}\n${mail.role}`);
  const byTitle = byCompany.filter((application) => hasTerm(subject, application.title));
  return byTitle.length === 1 ? (byTitle[0]?.id ?? null) : null;
}
