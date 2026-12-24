import type { Prisma } from '@careerpilot/db';
import type { Ctx } from './context.js';

export type Actor = 'owner' | 'system' | 'agent';
export interface AuditTarget {
  entity?: string;
  id?: string | undefined;
}

/** Records who did what to which record. Never pass names, texts or addresses in `meta`. */
export class AuditService {
  constructor(private readonly ctx: Ctx) {}

  async log(actor: Actor, action: string, target: AuditTarget = {}, meta: Prisma.InputJsonObject = {}): Promise<void> {
    await this.ctx.db.auditLog.create({ data: { at: this.ctx.now(), actor, action, entity: target.entity ?? null, entityId: target.id ?? null, meta } });
  }

  async list(limit = 100) {
    const rows = await this.ctx.db.auditLog.findMany({ orderBy: { id: 'desc' }, take: Math.min(limit, 500) });
    return rows.map((row) => ({ ...row, id: String(row.id) }));
  }
}
