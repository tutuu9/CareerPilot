import { browserImportSchema, sha256 } from '@careerpilot/core';
import type { AuditService } from './audit.js';
import { AppError, reasonOf, type Ctx } from './context.js';
import type { PrivateFiles } from './files.js';
import type { SourceService } from './sources.js';
import type { VacancyService } from './vacancies.js';

/** Reads the files the browser import leaves in private/inbox, each of them once. */
export class InboxService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
    private readonly files: PrivateFiles,
    private readonly sources: SourceService,
    private readonly vacancies: VacancyService,
  ) {}

  async process(): Promise<number> {
    let imported = 0;
    for (const { name } of await this.files.list('inbox')) {
      const body = await this.files.read('inbox', name);
      const digest = sha256(body.toString('base64'));
      if (await this.ctx.db.inboxFile.findUnique({ where: { sha256: digest } })) continue;
      const outcome = await this.importFile(body).then(
        (count) => ({ imported: count, error: null }),
        (error: unknown) => ({ imported: 0, error: reasonOf(error) }),
      );
      await this.ctx.db.inboxFile.create({ data: { sha256: digest, name: name.slice(0, 200), ...outcome } });
      await this.audit.log('system', 'inbox.processed', {}, { imported: outcome.imported, ok: outcome.error === null });
      imported += outcome.imported;
    }
    return imported;
  }

  async history() {
    return this.ctx.db.inboxFile.findMany({ orderBy: { at: 'desc' }, take: 20 });
  }

  private async importFile(body: Buffer): Promise<number> {
    let json: unknown;
    try {
      json = JSON.parse(body.toString('utf8'));
    } catch {
      throw new AppError('INBOX_NOT_JSON');
    }
    const parsed = browserImportSchema.safeParse(json);
    if (!parsed.success) throw new AppError('INBOX_FORMAT', 400);
    const { site, items } = parsed.data;
    const host = site.toLowerCase().replace(/^www\./, '');
    if (!(await this.sources.allowedSites()).includes(host)) throw new AppError('SITE_NOT_ALLOWED', 403);
    /* Links must lead to the site named in the file. */
    const own = items.filter((item) => {
      const { hostname } = new URL(item.url);
      return hostname === host || hostname.endsWith(`.${host}`);
    });
    const result = await this.vacancies.ingest('browser', own.map((item) => ({ ...item, origin: host })));
    return result.created + result.updated + result.duplicates;
  }
}
