import { normalizeCompany, wordOverlap } from '@careerpilot/core';
import type { Ctx } from './context.js';

export interface Embedder {
  /** Normalised vectors of 384 numbers, one per text. */
  embed(texts: string[]): Promise<number[][]>;
}

const BATCH = 16;
/**
 * Measured on 28 real postings (24.12.2026). Copies with a cut text, a hidden company or an agency's intro: 0.916 and up.
 * Different companies: 0.895 at most. Different jobs of one company reach 0.96 through shared text about the company, so titles count too.
 */
const DUPLICATE_SIMILARITY = 0.92;
const TITLE_OVERLAP = 0.5;

export class EmbeddingService {
  constructor(private readonly ctx: Ctx) {}

  /** Computes missing vectors and proposes likely duplicates. The owner decides on each pair. */
  async run(embedder: Embedder): Promise<{ embedded: number; candidates: number }> {
    let embedded = 0;
    let candidates = 0;
    for (;;) {
      const rows = await this.ctx.db.$queryRaw<Array<{ id: string; title: string; company: string; description: string }>>`
        SELECT "id", "title", "company", "description" FROM "Vacancy"
        WHERE "embedding" IS NULL AND "status" <> 'EXPIRED' ORDER BY "firstSeenAt" DESC LIMIT ${BATCH}`;
      if (rows.length === 0) return { embedded, candidates };
      const vectors = await embedder.embed(rows.map((row) => `passage: ${row.title}. ${row.company}. ${row.description.slice(0, 1500)}`));
      for (const [index, row] of rows.entries()) {
        const vector = `[${vectors[index]!.join(',')}]`;
        await this.ctx.db.$executeRaw`UPDATE "Vacancy" SET "embedding" = ${vector}::vector WHERE "id" = ${row.id}`;
      }
      embedded += rows.length;
      for (const row of rows) candidates += await this.propose(row.id);
    }
  }

  private async propose(id: string): Promise<number> {
    const neighbours = await this.ctx.db.$queryRaw<Array<{ id: string; title: string; company: string; myTitle: string; myCompany: string; similarity: number }>>`
      SELECT v."id", v."title", v."company", me."title" AS "myTitle", me."company" AS "myCompany", 1 - (v."embedding" <=> me."embedding") AS "similarity"
      FROM "Vacancy" v, (SELECT "embedding", "title", "company", "isDemo", "duplicateOfId" FROM "Vacancy" WHERE "id" = ${id}) me
      WHERE v."id" <> ${id} AND v."embedding" IS NOT NULL AND me."duplicateOfId" IS NULL
        AND v."duplicateOfId" IS NULL AND v."status" <> 'EXPIRED' AND v."isDemo" = me."isDemo"
      ORDER BY v."embedding" <=> me."embedding" LIMIT 5`;
    let created = 0;
    for (const { id: other, title, company, myTitle, myCompany, similarity } of neighbours) {
      const [a, b] = [normalizeCompany(company), normalizeCompany(myCompany)];
      if (similarity < DUPLICATE_SIMILARITY || wordOverlap(title, myTitle) < TITLE_OVERLAP || (a !== '' && b !== '' && a !== b)) continue;
      const [aId, bId] = [id, other].sort() as [string, string];
      const { count } = await this.ctx.db.duplicateCandidate.createMany({ data: [{ aId, bId, similarity }], skipDuplicates: true });
      created += count;
    }
    return created;
  }
}
