import type { Services } from '@careerpilot/services';

/** What a value looks like after it has travelled as JSON. */
export type Jsonify<T> = T extends Date ? string : T extends bigint ? string : T extends (infer U)[] ? Jsonify<U>[] : T extends object ? { [K in keyof T]: Jsonify<T[K]> } : T;
type Out<F extends (...args: never[]) => unknown> = Jsonify<Awaited<ReturnType<F>>>;

/* Taken from the server code, so a changed answer breaks the build and not the page. */
export type AuthState = Out<Services['auth']['state']>;
export type Dashboard = Out<Services['dashboard']['get']>;
export type VacancyPage = Out<Services['vacancies']['list']>;
export type VacancyItem = VacancyPage['items'][number];
export type VacancyDetails = Out<Services['vacancies']['get']>;
export type DuplicatePair = Out<Services['vacancies']['duplicateCandidates']>[number];
export type BoardItem = Out<Services['applications']['board']>[number];
export type ApplicationDetails = Out<Services['applications']['get']>;
export type Analytics = Out<Services['applications']['analytics']>;
export type ReminderItem = Out<Services['schedule']['reminders']>[number];
export type InterviewItem = Out<Services['schedule']['interviews']>[number];
export type MailItem = Out<Services['mail']['list']>[number];
export type DocumentItem = Out<Services['documents']['list']>[number];
export type DocumentDetails = Out<Services['documents']['get']>;
export type SourcesView = Out<Services['sources']['list']> & { inbox: Out<Services['inbox']['history']> };
export type AdapterView = SourcesView['adapters'][number];
export type ApplyOptions = Out<Services['apply']['options']>;
export type AiStatus = Out<Services['ai']['status']>;
export type AiJobView = Out<Services['ai']['job']>;
export type GoogleStatus = Out<Services['google']['status']>;
export type TablePreview = Out<Services['tables']['preview']>;
export type EmployerView = Out<Services['employers']['find']>;
export type ConfirmationView = Out<Services['confirmations']['proposeCalendarEvent']>;
export type PrivateFile = Out<Services['files']['list']>[number];
export type FactItem = Out<Services['profile']['facts']>[number];
export interface ProfileView {
  preferences: Out<Services['profile']['preferences']>;
  facts: FactItem[];
  documents: Out<Services['profile']['documents']>;
  files: PrivateFile[];
}
export interface SettingsView {
  ai: AiStatus;
  google: GoogleStatus;
  reports: Out<Services['report']['latest']>;
  audit: Out<Services['audit']['list']>;
  telegram: boolean;
  reportTime: string;
  timezone: string;
  mailProvider: string;
}
