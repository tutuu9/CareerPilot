import {
  canonicalizeUrl,
  diffVacancy,
  enrich,
  findCities,
  monthlyPln,
  rawVacancySchema,
  RULES_VERSION,
  scoreByRules,
  type EnrichedVacancy,
  type LanguageRequirement,
  type RawVacancy,
  type RawVacancyInput,
  type Salary,
  type ScorableVacancy,
} from '@careerpilot/core';
import { Prisma, type Engine, type Vacancy } from '@careerpilot/db';
import { BROWSER_SITES, looksBlocked, parseJobPosting, parsePastedText, parsePlainPage, policyOf } from '@careerpilot/sources';
import type { AuditService } from './audit.js';
import { AppError, notFound, reasonOf, type Ctx } from './context.js';
import type { ProfileService } from './profile.js';
import type { ManualImport, VacancyFilter } from './inputs.js';

/** Two postings with one fingerprint further apart than this are treated as separate openings. */
const REPOST_DAYS = 60;
export const PAGE_SIZE = 30;

export interface IngestResult {
  created: number;
  updated: number;
  unchanged: number;
  duplicates: number;
  rejected: number;
  ids: string[];
}

export const scorable = (vacancy: Vacancy): ScorableVacancy => ({
  title: vacancy.title,
  description: vacancy.description,
  skills: vacancy.skills,
  seniority: vacancy.seniority as ScorableVacancy['seniority'],
  locations: vacancy.locations,
  cities: vacancy.cities,
  workMode: vacancy.workMode,
  contractTypes: vacancy.contractTypes as ScorableVacancy['contractTypes'],
  employmentType: vacancy.employmentType,
  languages: vacancy.languages as unknown as LanguageRequirement[],
  salary: vacancy.salary as Salary | null,
});

const hashable = (vacancy: Vacancy) => ({ ...scorable(vacancy), company: vacancy.company });

function columns(vacancy: EnrichedVacancy) {
  const pay = monthlyPln(vacancy.salary);
  return {
    origin: vacancy.origin,
    url: vacancy.url,
    canonicalUrl: canonicalizeUrl(vacancy.url),
    title: vacancy.title,
    company: vacancy.company,
    locations: vacancy.locations,
    cities: vacancy.cities,
    workMode: vacancy.workMode,
    salary: vacancy.salary ?? Prisma.DbNull,
    salaryMinPln: pay?.min ?? null,
    salaryMaxPln: pay?.max ?? null,
    contractTypes: vacancy.contractTypes,
    employmentType: vacancy.employmentType,
    seniority: vacancy.seniority,
    languages: vacancy.languages as unknown as Prisma.InputJsonValue,
    skills: vacancy.skills,
    tags: vacancy.tags,
    description: vacancy.description,
    postedAt: vacancy.postedAt,
    sourceUpdatedAt: vacancy.sourceUpdatedAt,
    contentHash: vacancy.contentHash,
    fingerprint: vacancy.fingerprint,
  };
}

const listFields = {
  id: true,
  sourceKey: true,
  origin: true,
  url: true,
  title: true,
  company: true,
  locations: true,
  cities: true,
  workMode: true,
  salary: true,
  contractTypes: true,
  employmentType: true,
  seniority: true,
  skills: true,
  postedAt: true,
  firstSeenAt: true,
  lastSeenAt: true,
  changedAt: true,
  viewedAt: true,
  status: true,
  isDemo: true,
  score: true,
  scoreEngine: true,
  duplicates: { select: { id: true, sourceKey: true, origin: true, url: true } },
  applications: { select: { id: true, status: true } },
} satisfies Prisma.VacancySelect;

export class VacancyService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
    private readonly profile: ProfileService,
  ) {}

  /* ---------- Intake ---------- */

  /** The single way in for every source. Recognises known postings, their changes and duplicates. */
  async ingest(sourceKey: string, items: readonly RawVacancyInput[], options: { isDemo?: boolean } = {}): Promise<IngestResult> {
    const result: IngestResult = { created: 0, updated: 0, unchanged: 0, duplicates: 0, rejected: 0, ids: [] };
    for (const item of items) {
      const raw = rawVacancySchema.safeParse(item);
      if (!raw.success) {
        result.rejected += 1;
        continue;
      }
      try {
        const { id, outcome } = await this.ingestOne(sourceKey, raw.data, options.isDemo ?? false);
        result[outcome] += 1;
        if (outcome !== 'unchanged') result.ids.push(id);
      } catch (error) {
        /* A parallel run stored the same posting first: treat it as known. */
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
        result.unchanged += 1;
      }
    }
    await this.applyRules(result.ids);
    if (result.ids.length > 0) await this.ctx.queues.task('embed');
    return result;
  }

  private async ingestOne(sourceKey: string, raw: RawVacancy, isDemo: boolean): Promise<{ id: string; outcome: 'created' | 'updated' | 'unchanged' | 'duplicates' }> {
    const { db } = this.ctx;
    const now = this.ctx.now();
    const vacancy = enrich(raw);
    const data = columns(vacancy);
    const known = await db.vacancy.findFirst({
      where: raw.externalId ? { sourceKey, OR: [{ externalId: raw.externalId }, { externalId: null, canonicalUrl: data.canonicalUrl }] } : { sourceKey, canonicalUrl: data.canonicalUrl },
    });

    if (known) {
      const changes = known.contentHash === data.contentHash ? [] : diffVacancy(hashable(known), vacancy);
      const revived = known.status === 'EXPIRED' ? { status: 'ACTIVE' as const } : {};
      if (changes.length === 0) {
        await db.vacancy.update({ where: { id: known.id }, data: { lastSeenAt: now, contentHash: data.contentHash, ...revived } });
        return { id: known.id, outcome: 'unchanged' };
      }
      await db.$transaction([
        db.vacancyVersion.create({ data: { vacancyId: known.id, seenAt: now, changes: changes as unknown as Prisma.InputJsonValue, snapshot: hashable(known) as unknown as Prisma.InputJsonValue } }),
        db.vacancy.update({ where: { id: known.id }, data: { ...data, externalId: raw.externalId ?? known.externalId, lastSeenAt: now, changedAt: now, ...revived } }),
        db.$executeRaw`UPDATE "Vacancy" SET "embedding" = NULL WHERE "id" = ${known.id}`,
      ]);
      return { id: known.id, outcome: 'updated' };
    }

    const original = await this.findOriginal(data.canonicalUrl, vacancy.fingerprint, isDemo);
    const created = await db.vacancy.create({
      data: { ...data, sourceKey, externalId: raw.externalId, isDemo, firstSeenAt: now, lastSeenAt: now, duplicateOfId: original },
    });
    return { id: created.id, outcome: original ? 'duplicates' : 'created' };
  }

  /** Exact matches only: the same address, or the same company, title and place. */
  private async findOriginal(canonicalUrl: string, fingerprint: string | null, isDemo: boolean): Promise<string | null> {
    const since = new Date(this.ctx.now().getTime() - REPOST_DAYS * 86_400_000);
    const match = await this.ctx.db.vacancy.findFirst({
      where: { isDemo, OR: [{ canonicalUrl }, ...(fingerprint ? [{ fingerprint, lastSeenAt: { gt: since } }] : [])] },
      orderBy: { firstSeenAt: 'asc' },
      select: { id: true, duplicateOfId: true },
    });
    return match ? (match.duplicateOfId ?? match.id) : null;
  }

  /* ---------- Scores ---------- */

  /** Scores by rules and refreshes the number lists sort by. Without ids it covers all active vacancies. */
  async applyRules(ids?: readonly string[]): Promise<number> {
    if (ids?.length === 0) return 0;
    const [preferences, facts, vacancies] = await Promise.all([
      this.profile.preferences(),
      this.profile.confirmedFacts(),
      this.ctx.db.vacancy.findMany({ where: ids ? { id: { in: [...ids] } } : { status: 'ACTIVE' }, include: { scores: { where: { engine: 'AI' } } } }),
    ]);
    const now = this.ctx.now();
    for (const vacancy of vacancies) {
      const { score, ...details } = scoreByRules(scorable(vacancy), preferences, facts);
      const data = { score, details: details as unknown as Prisma.InputJsonValue, version: RULES_VERSION, inputHash: vacancy.contentHash, createdAt: now };
      const current = vacancy.scores.find((entry) => entry.inputHash.startsWith(vacancy.contentHash));
      await this.ctx.db.$transaction([
        this.ctx.db.matchScore.upsert({ where: { vacancyId_engine: { vacancyId: vacancy.id, engine: 'RULES' } }, create: { ...data, vacancyId: vacancy.id, engine: 'RULES' }, update: data }),
        this.ctx.db.vacancy.update({ where: { id: vacancy.id }, data: { score: current?.score ?? score, scoreEngine: current ? 'AI' : 'RULES' } }),
      ]);
    }
    return vacancies.length;
  }

  /* ---------- Reading ---------- */

  async list(filter: VacancyFilter) {
    const { db } = this.ctx;
    /* "Unknown" stays visible by default: many postings never state pay or contract. */
    const orUnknown = (known: Prisma.VacancyWhereInput, unknown: Prisma.VacancyWhereInput): Prisma.VacancyWhereInput => (filter.includeUnknown ? { OR: [known, unknown] } : known);
    const cities = findCities(filter.cities.join('\n'));
    const conditions: Prisma.VacancyWhereInput[] = [{ duplicateOfId: null }];
    if (!filter.includeDemo) conditions.push({ isDemo: false });
    conditions.push({ status: filter.state === 'hidden' ? 'HIDDEN' : 'ACTIVE' });
    if (filter.state === 'new') conditions.push({ viewedAt: null });
    if (filter.state === 'updated') conditions.push({ changedAt: { not: null }, OR: [{ viewedAt: null }, { changedAt: { gt: db.vacancy.fields.viewedAt } }] });
    if (filter.state === 'applied') conditions.push({ applications: { some: {} } });
    if (filter.q) {
      const contains = { contains: filter.q, mode: 'insensitive' as const };
      conditions.push({ OR: [{ title: contains }, { company: contains }, { description: contains }] });
    }
    if (cities.length > 0) conditions.push({ OR: [{ cities: { hasSome: cities } }, ...(filter.remoteAnywhere ? [{ workMode: 'REMOTE' as const }] : []), ...(filter.includeUnknown ? [{ cities: { isEmpty: true }, workMode: 'UNKNOWN' as const }] : [])] });
    if (filter.workModes.length > 0) conditions.push(orUnknown({ workMode: { in: filter.workModes } }, { workMode: 'UNKNOWN' }));
    if (filter.contractTypes.length > 0) conditions.push(orUnknown({ contractTypes: { hasSome: filter.contractTypes } }, { contractTypes: { isEmpty: true } }));
    if (filter.employment !== 'ANY') conditions.push(orUnknown({ employmentType: filter.employment }, { employmentType: 'UNKNOWN' }));
    if (filter.minMonthlyPln) conditions.push(orUnknown({ salaryMaxPln: { gte: filter.minMonthlyPln } }, { salaryMaxPln: null }));
    if (filter.sources.length > 0) conditions.push({ sourceKey: { in: filter.sources } });
    if (filter.minScore) conditions.push({ score: { gte: filter.minScore } });

    const where: Prisma.VacancyWhereInput = { AND: conditions };
    const byDate: Prisma.VacancyOrderByWithRelationInput[] = [{ firstSeenAt: 'desc' }, { id: 'desc' }];
    const [total, items] = await Promise.all([
      db.vacancy.count({ where }),
      db.vacancy.findMany({
        where,
        select: listFields,
        orderBy: filter.sort === 'date' ? byDate : [{ score: { sort: 'desc', nulls: 'last' } }, ...byDate],
        skip: (filter.page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
    ]);
    return { total, page: filter.page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)), items };
  }

  async get(id: string, options: { markViewed?: boolean } = {}) {
    const vacancy = await this.ctx.db.vacancy.findUnique({
      where: { id },
      include: {
        scores: true,
        versions: { orderBy: { seenAt: 'desc' }, take: 20, select: { id: true, seenAt: true, changes: true } },
        duplicates: { select: { id: true, sourceKey: true, origin: true, url: true, firstSeenAt: true } },
        duplicateOf: { select: { id: true, title: true, company: true } },
        applications: { select: { id: true, status: true } },
      },
    });
    if (!vacancy) throw notFound();
    if (options.markViewed) await this.ctx.db.vacancy.update({ where: { id }, data: { viewedAt: this.ctx.now() } });
    const [profileHash, similar] = await Promise.all([this.profile.fingerprint(), this.similar(id)]);
    const { scores, ...rest } = vacancy;
    return {
      ...rest,
      similar,
      policy: policyOf(vacancy.sourceKey) ?? null,
      scores: scores.map(({ inputHash, ...score }) => ({
        ...score,
        /** Why the number may no longer hold: the posting or the profile changed after scoring. */
        outdated: !inputHash.startsWith(vacancy.contentHash) ? ('vacancy' as const) : score.engine === 'AI' && !inputHash.endsWith(profileHash) ? ('profile' as const) : null,
      })),
    };
  }

  /** Nearest postings by meaning, from embeddings computed on this machine. */
  private similar(id: string): Promise<Array<{ id: string; title: string; company: string; similarity: number }>> {
    return this.ctx.db.$queryRaw`
      SELECT v."id", v."title", v."company", 1 - (v."embedding" <=> me."embedding") AS "similarity"
      FROM "Vacancy" v, (SELECT "embedding", "isDemo" FROM "Vacancy" WHERE "id" = ${id}) me
      WHERE v."id" <> ${id} AND v."embedding" IS NOT NULL AND me."embedding" IS NOT NULL
        AND v."duplicateOfId" IS NULL AND v."status" = 'ACTIVE' AND v."isDemo" = me."isDemo"
      ORDER BY v."embedding" <=> me."embedding" LIMIT 5`;
  }

  async setHidden(id: string, hidden: boolean): Promise<void> {
    await this.ctx.db.vacancy.update({ where: { id }, data: { status: hidden ? 'HIDDEN' : 'ACTIVE', viewedAt: this.ctx.now() } }).catch(() => {
      throw notFound();
    });
    await this.audit.log('owner', hidden ? 'vacancy.hidden' : 'vacancy.shown', { entity: 'vacancy', id });
  }

  /* ---------- Duplicates ---------- */

  async duplicateCandidates() {
    const side = { select: { id: true, title: true, company: true, locations: true, sourceKey: true, origin: true, url: true, firstSeenAt: true } };
    return this.ctx.db.duplicateCandidate.findMany({ where: { resolution: null, a: { duplicateOfId: null }, b: { duplicateOfId: null } }, include: { a: side, b: side }, orderBy: { similarity: 'desc' }, take: 50 });
  }

  /** `same` keeps the older posting and links the newer one to it. */
  async resolveDuplicate(id: string, same: boolean): Promise<void> {
    const pair = await this.ctx.db.duplicateCandidate.findUnique({ where: { id }, include: { a: true, b: true } });
    if (!pair) throw notFound();
    await this.ctx.db.duplicateCandidate.update({ where: { id }, data: { resolution: same ? 'SAME' : 'DISTINCT' } });
    if (same) {
      const [older, newer] = pair.a.firstSeenAt <= pair.b.firstSeenAt ? [pair.a, pair.b] : [pair.b, pair.a];
      const root = older.duplicateOfId ?? older.id;
      await this.ctx.db.vacancy.updateMany({ where: { OR: [{ id: newer.id }, { duplicateOfId: newer.id }], NOT: { id: root } }, data: { duplicateOfId: root } });
    }
    await this.audit.log('owner', same ? 'duplicate.merged' : 'duplicate.kept', { entity: 'vacancy', id: pair.bId });
  }

  async unlink(id: string): Promise<void> {
    const vacancy = await this.ctx.db.vacancy.findUnique({ where: { id }, select: { duplicateOfId: true } });
    if (!vacancy) throw notFound();
    if (!vacancy.duplicateOfId) return;
    const [aId, bId] = [vacancy.duplicateOfId, id].sort() as [string, string];
    await this.ctx.db.$transaction([
      this.ctx.db.vacancy.update({ where: { id }, data: { duplicateOfId: null } }),
      this.ctx.db.duplicateCandidate.upsert({ where: { aId_bId: { aId, bId } }, create: { aId, bId, similarity: 1, resolution: 'DISTINCT' }, update: { resolution: 'DISTINCT' } }),
    ]);
    await this.audit.log('owner', 'duplicate.unlinked', { entity: 'vacancy', id });
  }

  /* ---------- Manual import ---------- */

  /** One request for a link the owner pasted. When the site refuses, the owner pastes the text. */
  async importManually(input: ManualImport): Promise<{ id: string; outcome: 'created' | 'updated' | 'unchanged' | 'duplicate' }> {
    const found = input.text ? parsePastedText(input.text, input.url) : await this.readPage(input.url);
    const item: RawVacancyInput = {
      ...found,
      title: input.title || found.title,
      company: input.company || found.company || '',
      locations: input.location ? [input.location] : (found.locations ?? []),
      origin: new URL(input.url).hostname.replace(/^www\./, ''),
    };
    const result = await this.ingest('manual', [item]);
    if (result.rejected > 0) throw new AppError('IMPORT_INCOMPLETE', 422);
    const canonicalUrl = canonicalizeUrl(input.url);
    const vacancy = await this.ctx.db.vacancy.findFirstOrThrow({ where: { sourceKey: 'manual', canonicalUrl } });
    await this.audit.log('owner', 'vacancy.imported', { entity: 'vacancy', id: vacancy.id }, { pasted: Boolean(input.text) });
    const outcome = result.created > 0 ? 'created' : result.updated > 0 ? 'updated' : result.duplicates > 0 ? 'duplicate' : 'unchanged';
    return { id: vacancy.duplicateOfId ?? vacancy.id, outcome };
  }

  private async readPage(url: string): Promise<RawVacancyInput> {
    const { hostname } = new URL(url);
    if (/(^|\.)linkedin\.com$/i.test(hostname)) throw new AppError('SITE_FORBIDS_AUTOMATION', 422);
    let html: string;
    try {
      html = (await this.ctx.fetch(url, { maxBytes: 5_000_000 })).text;
    } catch (error) {
      throw new AppError('PAGE_REFUSED', 422, { reason: reasonOf(error) });
    }
    if (looksBlocked(html)) throw new AppError('PAGE_REFUSED', 422, { reason: 'captcha' });
    const found = parseJobPosting(html, url) ?? parsePlainPage(html, url);
    if (!found) throw new AppError('PAGE_UNREADABLE', 422);
    return found;
  }

  /** Postings no source has shown for a while are probably closed. Applications keep them. */
  async expireOld(days = 45): Promise<number> {
    const before = new Date(this.ctx.now().getTime() - days * 86_400_000);
    const { count } = await this.ctx.db.vacancy.updateMany({ where: { status: 'ACTIVE', lastSeenAt: { lt: before } }, data: { status: 'EXPIRED' } });
    return count;
  }

  async saveAiScore(vacancyId: string, data: { score: number; summary: string; details: Prisma.InputJsonValue; model: string; version: string; inputHash: string }): Promise<void> {
    const engine: Engine = 'AI';
    const row = { ...data, createdAt: this.ctx.now() };
    await this.ctx.db.$transaction([
      this.ctx.db.matchScore.upsert({ where: { vacancyId_engine: { vacancyId, engine } }, create: { ...row, vacancyId, engine }, update: row }),
      this.ctx.db.vacancy.update({ where: { id: vacancyId }, data: { score: data.score, scoreEngine: engine } }),
    ]);
  }
}

export const isBrowserSite = (host: string) => BROWSER_SITES.some((site) => site.host === host);
