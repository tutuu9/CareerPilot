import { HttpStatusError, isValidNip, normalizeCompany, normalizeKrs, normalizeNip } from '@careerpilot/core';
import type { Prisma } from '@careerpilot/db';
import type { AuditService } from './audit.js';
import { AppError, dayKey, startOfDay, type Ctx } from './context.js';
import type { EmployerCheckInput } from './inputs.js';

const KRS_URL = 'https://api-krs.ms.gov.pl/api/krs/OdpisAktualny';
const VAT_URL = 'https://wykazpodatnikowvat.mf.gov.pl/api/search/nip';
/** The VAT register answers 100 searches a day; a few are left for the owner's own visits. */
const VAT_DAILY_LIMIT = 80;

type Json = Record<string, unknown>;
const pick = (value: unknown, ...path: string[]): unknown => path.reduce<unknown>((node, key) => (node && typeof node === 'object' ? (node as Json)[key] : undefined), value);
const text = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');

/** Public registers only. Names of people in the answers are never stored. */
export class EmployerService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
  ) {}

  async find(name: string) {
    const nameKey = normalizeCompany(name);
    if (!nameKey) return null;
    return this.ctx.db.employer.findUnique({ where: { nameKey }, include: { checks: { orderBy: { fetchedAt: 'desc' }, take: 6 } } });
  }

  async check(input: EmployerCheckInput) {
    const nameKey = normalizeCompany(input.name);
    const nip = input.nip ? normalizeNip(input.nip) : '';
    const krs = input.krs ? normalizeKrs(input.krs) : null;
    if (!nameKey) throw new AppError('EMPLOYER_NAME');
    if (nip && !isValidNip(nip)) throw new AppError('NIP_INVALID');
    if (!nip && !krs) throw new AppError('EMPLOYER_NUMBER_NEEDED');

    const employer = await this.ctx.db.employer.upsert({ where: { nameKey }, create: { name: input.name, nameKey, nip: nip || null, krs }, update: { ...(nip ? { nip } : {}), ...(krs ? { krs } : {}) } });
    const checks: Prisma.EmployerCheckCreateManyInput[] = [];
    let taxId = nip;
    if (krs) {
      const entry = await this.krs(krs);
      taxId ||= text(entry.result['nip']);
      checks.push({ employerId: employer.id, registry: 'KRS', query: krs, ...entry, result: entry.result as Prisma.InputJsonValue, fetchedAt: this.ctx.now() });
    }
    if (taxId && isValidNip(taxId)) {
      const entry = await this.vat(taxId);
      checks.push({ employerId: employer.id, registry: 'VAT', query: taxId, ...entry, result: entry.result as Prisma.InputJsonValue, fetchedAt: this.ctx.now() });
      if (!nip) await this.ctx.db.employer.update({ where: { id: employer.id }, data: { nip: taxId } });
    }
    await this.ctx.db.employerCheck.createMany({ data: checks });
    await this.audit.log('owner', 'employer.checked', { entity: 'employer', id: employer.id }, { registries: checks.map((check) => check.registry) });
    return this.find(input.name);
  }

  private async krs(number: string): Promise<{ found: boolean; sourceUrl: string; result: Json }> {
    const sourceUrl = `${KRS_URL}/${number}?rejestr=P&format=json`;
    const body = await this.request(sourceUrl);
    if (!body) return { found: false, sourceUrl, result: {} };
    const header = pick(body, 'odpis', 'naglowekA');
    const subject = pick(body, 'odpis', 'dane', 'dzial1', 'danePodmiotu');
    const seat = pick(body, 'odpis', 'dane', 'dzial1', 'siedzibaIAdres');
    return {
      found: Boolean(subject),
      sourceUrl,
      result: {
        name: text(pick(subject, 'nazwa')),
        legalForm: text(pick(subject, 'formaPrawna')),
        nip: text(pick(subject, 'identyfikatory', 'nip')),
        regon: text(pick(subject, 'identyfikatory', 'regon')),
        city: text(pick(seat, 'siedziba', 'miejscowosc')),
        website: text(pick(seat, 'adresStronyInternetowej')),
        registeredOn: text(pick(header, 'dataRejestracjiWKRS')),
        lastEntryOn: text(pick(header, 'dataOstatniegoWpisu')),
        stateOn: text(pick(header, 'stanZDnia')),
      },
    };
  }

  private async vat(nip: string): Promise<{ found: boolean; sourceUrl: string; result: Json }> {
    const used = await this.ctx.db.employerCheck.count({ where: { registry: 'VAT', fetchedAt: { gte: startOfDay(this.ctx) } } });
    if (used >= VAT_DAILY_LIMIT) throw new AppError('REGISTRY_LIMIT', 429);
    const sourceUrl = `${VAT_URL}/${nip}?date=${dayKey(this.ctx)}`;
    const body = await this.request(sourceUrl);
    const subject = pick(body, 'result', 'subject');
    const accounts = pick(subject, 'accountNumbers');
    return {
      found: Boolean(subject),
      sourceUrl,
      result: subject
        ? {
            /* A sole trader is registered under a personal name, so the name is kept only for companies. */
            name: text(pick(subject, 'krs')) ? text(pick(subject, 'name')) : '',
            statusVat: text(pick(subject, 'statusVat')),
            regon: text(pick(subject, 'regon')),
            krs: text(pick(subject, 'krs')),
            registeredOn: text(pick(subject, 'registrationLegalDate')),
            removedOn: text(pick(subject, 'removalDate')),
            accounts: Array.isArray(accounts) ? accounts.length : 0,
            requestId: text(pick(body, 'result', 'requestId')),
          }
        : {},
    };
  }

  private async request(url: string): Promise<unknown> {
    try {
      return JSON.parse((await this.ctx.fetch(url, { headers: { accept: 'application/json' } })).text) as unknown;
    } catch (error) {
      if (error instanceof HttpStatusError && [204, 400, 404].includes(error.status)) return null;
      throw new AppError('REGISTRY_UNAVAILABLE', 502);
    }
  }
}
