import {
  factInputSchema,
  findSkills,
  fold,
  profilePreferencesSchema,
  sha256,
  tidy,
  type CvParse,
  type FactInput,
  type ProfileFact,
  type ProfilePreferences,
} from '@careerpilot/core';
import type { Fact } from '@careerpilot/db';
import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import type { AuditService } from './audit.js';
import { AppError, notFound, type Ctx } from './context.js';
import { assertZipSize, sniff } from './files.js';

export const toProfileFact = (fact: Fact): ProfileFact => ({
  id: fact.id,
  kind: fact.kind,
  title: fact.title,
  detail: fact.detail,
  tags: fact.tags,
  level: fact.level,
  period: fact.period,
  url: fact.url,
});

const MIN_CV_TEXT = 80;

async function readCv(buffer: Buffer): Promise<{ text: string; mime: string }> {
  const kind = sniff(buffer);
  try {
    if (kind === 'pdf') {
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      const { text } = await extractText(pdf, { mergePages: false });
      return { text: tidy(text.slice(0, 30).join('\n')), mime: 'application/pdf' };
    }
    if (kind === 'zip') {
      assertZipSize(buffer);
      const { value } = await mammoth.extractRawText({ buffer });
      return { text: tidy(value), mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('FILE_UNREADABLE');
  }
  throw new AppError('FILE_TYPE');
}

const QUIET_MS = 3 * 60_000;

export class ProfileService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
  ) {}

  async preferences(): Promise<ProfilePreferences> {
    const row = await this.ctx.db.profile.findUnique({ where: { id: 'profile' } });
    return profilePreferencesSchema.parse(row?.preferences ?? {});
  }

  async updatePreferences(input: ProfilePreferences): Promise<ProfilePreferences> {
    const preferences = profilePreferencesSchema.parse(input);
    await this.ctx.db.profile.upsert({ where: { id: 'profile' }, create: { preferences }, update: { preferences } });
    await this.audit.log('owner', 'profile.updated');
    await this.changed();
    return preferences;
  }

  async facts() {
    return this.ctx.db.fact.findMany({ orderBy: [{ confirmed: 'asc' }, { kind: 'asc' }, { createdAt: 'asc' }], include: { document: { select: { filename: true } } } });
  }

  /** Only confirmed facts take part in scoring, CVs and letters. */
  async confirmedFacts(): Promise<ProfileFact[]> {
    const rows = await this.ctx.db.fact.findMany({ where: { confirmed: true }, orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }] });
    return rows.map(toProfileFact);
  }

  /** Changes whenever the profile does, so old AI scores can be marked as outdated. */
  async fingerprint(): Promise<string> {
    const [preferences, facts] = await Promise.all([this.preferences(), this.confirmedFacts()]);
    const { fullName: _name, email: _email, phone: _phone, ...rest } = preferences;
    return sha256(JSON.stringify([rest, facts.map(({ url: _url, ...fact }) => fact)])).slice(0, 16);
  }

  async addFact(input: FactInput): Promise<Fact> {
    const fact = await this.ctx.db.fact.create({ data: factInputSchema.parse(input) });
    await this.audit.log('owner', 'fact.created', { entity: 'fact', id: fact.id });
    await this.changed();
    return fact;
  }

  /** Editing a suggestion confirms it: the owner has just written it. */
  async updateFact(id: string, input: FactInput): Promise<Fact> {
    const fact = await this.ctx.db.fact.update({ where: { id }, data: { ...factInputSchema.parse(input), confirmed: true } }).catch(() => {
      throw notFound();
    });
    await this.audit.log('owner', 'fact.updated', { entity: 'fact', id });
    await this.changed();
    return fact;
  }

  async confirmFacts(ids: string[]): Promise<number> {
    const { count } = await this.ctx.db.fact.updateMany({ where: { id: { in: ids }, confirmed: false }, data: { confirmed: true } });
    await this.audit.log('owner', 'fact.confirmed', {}, { count });
    if (count > 0) await this.changed();
    return count;
  }

  async deleteFacts(ids: string[]): Promise<number> {
    const { count } = await this.ctx.db.fact.deleteMany({ where: { id: { in: ids } } });
    await this.audit.log('owner', 'fact.deleted', {}, { count });
    if (count > 0) await this.changed();
    return count;
  }

  async documents() {
    return this.ctx.db.document.findMany({ orderBy: { createdAt: 'desc' }, select: { id: true, filename: true, mime: true, createdAt: true, _count: { select: { facts: true } } } });
  }

  async deleteDocument(id: string): Promise<void> {
    await this.ctx.db.document.delete({ where: { id } }).catch(() => {
      throw notFound();
    });
    await this.audit.log('owner', 'cv.deleted', { entity: 'document', id });
  }

  /** Reads a CV and proposes facts. Nothing counts as true until the owner confirms it. */
  async importCv(filename: string, buffer: Buffer): Promise<{ documentId: string; suggested: number; alreadyImported: boolean }> {
    const { text, mime } = await readCv(buffer);
    if (text.length < MIN_CV_TEXT) throw new AppError('CV_WITHOUT_TEXT');
    const digest = sha256(buffer.toString('base64'));
    const existing = await this.ctx.db.document.findUnique({ where: { sha256: digest } });
    if (existing) return { documentId: existing.id, suggested: 0, alreadyImported: true };
    const document = await this.ctx.db.document.create({ data: { filename: filename.slice(0, 200), mime, sha256: digest, text: text.slice(0, 60_000) } });
    const suggested = await this.suggest(document.id, findSkills(text).map((title) => factInputSchema.parse({ kind: 'SKILL', title })));
    await this.audit.log('owner', 'cv.imported', { entity: 'document', id: document.id }, { suggested });
    return { documentId: document.id, suggested, alreadyImported: false };
  }

  /** Stores what the AI read in the CV, skipping anything the CV text does not contain. */
  async applyCvParse(documentId: string, parsed: CvParse): Promise<number> {
    const document = await this.ctx.db.document.findUnique({ where: { id: documentId } });
    if (!document) throw notFound();
    const source = fold(document.text);
    const facts = parsed.facts.flatMap((raw) => {
      const url = /^https?:\/\//.test(raw.url) && source.includes(fold(raw.url)) ? raw.url : null;
      const fact = factInputSchema.safeParse({ ...raw, tags: raw.tags.filter(Boolean), level: raw.level || null, period: raw.period || null, url });
      const words = fold(raw.title).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2);
      const known = words.length === 0 || words.some((word) => source.includes(word));
      return fact.success && known ? [fact.data] : [];
    });
    return this.suggest(documentId, facts);
  }

  private async suggest(documentId: string, facts: FactInput[]): Promise<number> {
    const known = await this.ctx.db.fact.findMany({ select: { kind: true, title: true, period: true } });
    const key = (fact: { kind: string; title: string; period: string | null }) => `${fact.kind}|${fold(fact.title)}|${fact.kind === 'SKILL' ? '' : fold(fact.period ?? '')}`;
    const seen = new Set(known.map(key));
    const fresh = facts.filter((fact) => {
      if (seen.has(key(fact))) return false;
      seen.add(key(fact));
      return true;
    });
    await this.ctx.db.fact.createMany({ data: fresh.map((fact) => ({ ...fact, documentId, confirmed: false })) });
    return fresh.length;
  }

  private async changed(): Promise<void> {
    await this.ctx.queues.task('rescore');
    /* AI waits until the owner stops editing: a half-filled profile gives useless scores. */
    await this.ctx.queues.task('score', {}, QUIET_MS);
  }
}
