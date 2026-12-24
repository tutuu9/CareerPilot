import { cvContentSchema, guardCv, guardLetter, letterContentSchema, type CvContent, type GuardIssue, type GuardReport, type LetterContent, type Locale } from '@careerpilot/core';
import { Prisma, type GeneratedDocument } from '@careerpilot/db';
import type { AuditService } from './audit.js';
import { AppError, notFound, type Ctx } from './context.js';
import type { ProfileService } from './profile.js';
import { renderDocx, renderPdf, type PrintableDocument } from './render.js';

export type DocumentType = 'CV' | 'LETTER' | 'INTERVIEW_PREP';

export interface StoredGuard extends GuardReport {
  issues: Array<GuardIssue & { attested?: boolean }>;
}

/** Checks that compare words and may misfire on a translation. Only these can be vouched for. */
const ATTESTABLE = new Set(['NAME_NOT_IN_FACTS', 'NUMBER_NOT_IN_FACTS', 'TITLE_NOT_IN_FACT']);
export const attestKey = (issue: Pick<GuardIssue, 'code' | 'value'>) => `${issue.code}|${issue.value}`;

interface NewDocument {
  type: DocumentType;
  locale: Locale;
  vacancyId: string;
  title: string;
  content: Prisma.InputJsonValue;
  guard: GuardReport | null;
  model: string;
  version: string;
}

export class DocumentService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
    private readonly profile: ProfileService,
  ) {}

  async list() {
    const rows = await this.ctx.db.generatedDocument.findMany({ orderBy: { createdAt: 'desc' }, take: 200, include: { vacancy: { select: { id: true, title: true, company: true, isDemo: true } } } });
    return rows.map(({ content: _content, guard, ...row }) => ({ ...row, ok: (guard as unknown as StoredGuard | null)?.ok ?? null }));
  }

  async get(id: string) {
    const document = await this.ctx.db.generatedDocument.findUnique({ where: { id }, include: { vacancy: { select: { id: true, title: true, company: true, url: true, isDemo: true } } } });
    if (!document) throw notFound();
    return { ...document, type: document.type as DocumentType, guard: document.guard as unknown as StoredGuard | null };
  }

  async create(input: NewDocument): Promise<GeneratedDocument> {
    const application = await this.ctx.db.application.findFirst({ where: { vacancyId: input.vacancyId }, select: { id: true } });
    const document = await this.ctx.db.generatedDocument.create({ data: { ...input, guard: input.guard ? (input.guard as unknown as Prisma.InputJsonValue) : Prisma.DbNull, applicationId: application?.id ?? null, createdAt: this.ctx.now() } });
    await this.audit.log('agent', 'document.created', { entity: 'document', id: document.id }, { type: input.type, ok: input.guard?.ok ?? null });
    return document;
  }

  /** Every save is checked again: an edit by hand has to rest on the profile as well. */
  async save(id: string, input: { content: unknown; attested: string[] }) {
    const document = await this.get(id);
    const { content, report } = await this.check(document.type, input.content, document.vacancyId);
    const attested = new Set(input.attested);
    const issues = report.issues.map((issue) => ({ ...issue, attested: ATTESTABLE.has(issue.code) && attested.has(attestKey(issue)) }));
    const guard: StoredGuard = { ...report, issues, ok: !issues.some((issue) => issue.severity === 'error' && !issue.attested) };
    await this.ctx.db.generatedDocument.update({ where: { id }, data: { content: content as unknown as Prisma.InputJsonValue, guard: guard as unknown as Prisma.InputJsonValue, edited: true } });
    await this.audit.log('owner', 'document.edited', { entity: 'document', id }, { ok: guard.ok, attested: issues.filter((issue) => issue.attested).length });
    return this.get(id);
  }

  async remove(id: string): Promise<void> {
    await this.ctx.db.generatedDocument.deleteMany({ where: { id } });
    await this.audit.log('owner', 'document.deleted', { entity: 'document', id });
  }

  /** Checked once more against the current profile, because facts may have been deleted since. */
  async export(id: string, format: 'docx' | 'pdf', options: { clause: boolean }): Promise<{ filename: string; mime: string; body: Buffer }> {
    const document = await this.get(id);
    if (document.type === 'INTERVIEW_PREP') throw new AppError('EXPORT_NOT_SUPPORTED');
    const { content, report } = await this.check(document.type, document.content, document.vacancyId);
    const attested = new Set((document.guard?.issues ?? []).filter((issue) => issue.attested).map(attestKey));
    const open = report.issues.filter((issue) => issue.severity === 'error' && !(ATTESTABLE.has(issue.code) && attested.has(attestKey(issue))));
    if (open.length > 0) throw new AppError('DOCUMENT_HAS_UNSUPPORTED_CLAIMS', 409, { count: open.length });
    const [preferences, facts] = await Promise.all([this.profile.preferences(), this.profile.confirmedFacts()]);
    const printable: PrintableDocument = {
      locale: document.locale as Locale,
      name: preferences.fullName,
      contacts: [preferences.email, preferences.phone, ...facts.filter((fact) => fact.kind === 'LINK' && fact.url).map((fact) => fact.url!)].filter(Boolean),
      languages: preferences.languages,
      clause: options.clause,
      createdAt: this.ctx.now(),
      ...(document.type === 'CV' ? { type: 'CV' as const, content: content as CvContent } : { type: 'LETTER' as const, content: content as LetterContent, company: document.vacancy?.company ?? '', position: document.title }),
    };
    const body = format === 'docx' ? await renderDocx(printable) : await renderPdf(printable);
    await this.audit.log('owner', 'document.exported', { entity: 'document', id }, { format });
    return { filename: `${document.type.toLowerCase()}-${document.locale}-${id.slice(-6)}.${format}`, mime: format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', body };
  }

  private async check(type: DocumentType, raw: unknown, vacancyId: string | null): Promise<{ content: CvContent | LetterContent; report: GuardReport }> {
    const [facts, profile, vacancy] = await Promise.all([this.profile.confirmedFacts(), this.profile.preferences(), vacancyId ? this.ctx.db.vacancy.findUnique({ where: { id: vacancyId } }) : null]);
    const context = { facts, profile, company: vacancy?.company ?? '', vacancyText: vacancy ? [vacancy.title, vacancy.company, vacancy.locations.join('\n'), vacancy.description].join('\n') : '' };
    if (type === 'CV') {
      const parsed = cvContentSchema.safeParse(raw);
      if (parsed.success) return { content: parsed.data, report: guardCv(parsed.data, context) };
    } else if (type === 'LETTER') {
      const parsed = letterContentSchema.safeParse(raw);
      if (parsed.success) return { content: parsed.data, report: guardLetter(parsed.data, context) };
    }
    throw new AppError('DOCUMENT_FORMAT');
  }
}
