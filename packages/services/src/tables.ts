import {
  fold,
  guessMapping,
  IMPORT_FIELDS,
  parseCsv,
  parseSheetDate,
  parseStatus,
  safeCell,
  sha256,
  toCsv,
  type ApplicationStatus,
  type ColumnMapping,
} from '@careerpilot/core';
import ExcelJS from 'exceljs';
import type { AuditService } from './audit.js';
import { AppError, dayKey, type Ctx } from './context.js';
import { assertZipSize, sniff } from './files.js';

const MAX_ROWS = 5000;
const MAX_COLUMNS = 60;

type Cell = string | number | Date | null;
interface Sheet {
  headers: string[];
  rows: Cell[][];
}

export interface ImportRow {
  row: number;
  company: string;
  title: string;
  status: ApplicationStatus;
  statusRecognised: boolean;
  appliedAt: Date | null;
  url: string;
  channel: string;
  location: string;
  salary: string;
  notes: string;
  contact: string;
  problem: 'EMPTY' | 'DUPLICATE' | null;
}

function cellValue(value: ExcelJS.CellValue): Cell {
  if (value === null || value === undefined) return null;
  if (value instanceof Date || typeof value === 'number' || typeof value === 'string') return value;
  if (typeof value === 'boolean') return String(value);
  if ('richText' in value) return value.richText.map((part) => part.text).join('');
  if ('hyperlink' in value) return typeof value.text === 'string' && /^https?:/.test(value.text) ? value.text : value.hyperlink;
  if ('result' in value) return cellValue(value.result as ExcelJS.CellValue);
  return null;
}

async function readSheet(buffer: Buffer): Promise<Sheet> {
  const kind = sniff(buffer);
  let rows: Cell[][];
  if (kind === 'zip') {
    assertZipSize(buffer);
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    } catch {
      throw new AppError('FILE_UNREADABLE');
    }
    const sheet = workbook.worksheets.find((entry) => entry.actualRowCount > 1) ?? workbook.worksheets[0];
    if (!sheet) throw new AppError('TABLE_EMPTY');
    rows = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      if (rows.length <= MAX_ROWS) rows.push(Array.from({ length: Math.min(sheet.columnCount, MAX_COLUMNS) }, (_, index) => cellValue(row.getCell(index + 1).value)));
    });
  } else if (kind === 'text') {
    const utf8 = buffer.toString('utf8');
    /* Older Polish Excel saves CSV in Windows-1250. */
    rows = parseCsv(utf8.includes('\ufffd') ? new TextDecoder('windows-1250').decode(buffer) : utf8).map((row) => row.slice(0, MAX_COLUMNS));
  } else {
    throw new AppError('FILE_TYPE');
  }
  /* Tables often start with a title: the header is the first row with at least two known columns. */
  const text = (row: Cell[]) => row.map((cell) => (cell === null ? '' : String(cell)));
  const start = Math.max(0, rows.slice(0, 15).findIndex((row) => Object.keys(guessMapping(text(row))).length >= 2));
  const [header, ...body] = rows.slice(start);
  if (!header || body.length === 0) throw new AppError('TABLE_EMPTY');
  if (body.length > MAX_ROWS) throw new AppError('TABLE_TOO_LONG', 413, { max: MAX_ROWS });
  return { headers: text(header), rows: body };
}

const keyOf = (row: Pick<ImportRow, 'company' | 'title' | 'appliedAt' | 'url'>) => sha256([fold(row.company), fold(row.title), row.appliedAt?.toISOString().slice(0, 10) ?? '', row.url].join('|'));

export class TableService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
  ) {}

  /** Reads the file and shows what would be imported. Changes nothing. */
  async preview(buffer: Buffer, mapping?: ColumnMapping) {
    const sheet = await readSheet(buffer);
    const used = mapping ?? guessMapping(sheet.headers);
    const rows = await this.interpret(sheet, used);
    return {
      headers: sheet.headers,
      mapping: used,
      fields: IMPORT_FIELDS,
      total: rows.length,
      ready: rows.filter((row) => !row.problem).length,
      duplicates: rows.filter((row) => row.problem === 'DUPLICATE').length,
      empty: rows.filter((row) => row.problem === 'EMPTY').length,
      unknownStatuses: [...new Set(rows.filter((row) => !row.statusRecognised).map((row) => row.row))].length,
      sample: rows.slice(0, 20),
    };
  }

  /** The same file gives the same keys, so importing it twice adds nothing. */
  async commit(buffer: Buffer, mapping: ColumnMapping): Promise<{ imported: number; skipped: number }> {
    const sheet = await readSheet(buffer);
    const rows = await this.interpret(sheet, mapping);
    const ready = rows.filter((row) => !row.problem);
    const now = this.ctx.now();
    await this.ctx.db.$transaction(
      ready.map(({ row, problem: _problem, statusRecognised: _recognised, ...data }) =>
        this.ctx.db.application.create({
          data: { ...data, url: data.url || null, importKey: keyOf(data), position: row * 1000, events: { create: { type: 'IMPORTED', toStatus: data.status, at: data.appliedAt ?? now } } },
        }),
      ),
    );
    await this.audit.log('owner', 'table.imported', {}, { imported: ready.length, skipped: rows.length - ready.length });
    return { imported: ready.length, skipped: rows.length - ready.length };
  }

  private async interpret(sheet: Sheet, mapping: ColumnMapping): Promise<ImportRow[]> {
    const known = new Set((await this.ctx.db.application.findMany({ where: { importKey: { not: null } }, select: { importKey: true } })).map((row) => row.importKey));
    return sheet.rows.map((cells, index) => {
      const raw = (field: (typeof IMPORT_FIELDS)[number]): Cell => (mapping[field] === undefined ? null : (cells[mapping[field]] ?? null));
      const text = (field: (typeof IMPORT_FIELDS)[number], max: number) => {
        const value = raw(field);
        return (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? '')).trim().slice(0, max);
      };
      const appliedAt = parseSheetDate(raw('appliedAt'));
      const statusText = text('status', 200);
      const status = parseStatus(statusText);
      const url = text('url', 2000);
      const row = {
        row: index + 1,
        company: text('company', 200),
        title: text('title', 300),
        /* A dated row without a readable status was still sent. */
        status: status ?? (appliedAt ? 'APPLIED' : 'SAVED'),
        statusRecognised: status !== null || statusText === '',
        appliedAt,
        url: /^https?:\/\/\S+$/i.test(url) ? url : '',
        channel: text('channel', 100),
        location: text('location', 200),
        salary: text('salary', 200),
        notes: [text('notes', 4000), status === null && statusText ? statusText : ''].filter(Boolean).join('\n'),
        contact: text('contact', 300),
      } satisfies Omit<ImportRow, 'problem'>;
      if (!row.company && !row.title) return { ...row, problem: 'EMPTY' as const };
      const key = keyOf(row);
      if (known.has(key)) return { ...row, problem: 'DUPLICATE' as const };
      known.add(key);
      return { ...row, company: row.company || '—', title: row.title || '—', problem: null };
    });
  }

  /* ---------- Export ---------- */

  async exportRows(kind: 'applications' | 'vacancies'): Promise<{ header: string[]; rows: Array<Array<string | number | null>> }> {
    const date = (value: Date | null) => (value ? dayKey(this.ctx, value) : null);
    if (kind === 'applications') {
      const items = await this.ctx.db.application.findMany({ where: { isDemo: false }, orderBy: { createdAt: 'desc' }, include: { vacancy: { select: { score: true } } } });
      return {
        header: ['company', 'title', 'status', 'applied', 'source', 'location', 'salary', 'contact', 'url', 'score', 'notes', 'created'],
        rows: items.map((item) => [item.company, item.title, item.status, date(item.appliedAt), item.channel, item.location, item.salary, item.contact, item.url, item.vacancy?.score ?? null, item.notes, date(item.createdAt)]),
      };
    }
    const items = await this.ctx.db.vacancy.findMany({ where: { isDemo: false, duplicateOfId: null, status: { not: 'HIDDEN' } }, orderBy: [{ score: { sort: 'desc', nulls: 'last' } }, { firstSeenAt: 'desc' }], take: 10_000 });
    return {
      header: ['title', 'company', 'score', 'scored by', 'location', 'work mode', 'contract', 'employment', 'salary min', 'salary max', 'currency', 'period', 'source', 'url', 'posted', 'first seen', 'last seen'],
      rows: items.map((item) => {
        const salary = item.salary as { min: number | null; max: number | null; currency: string; period: string } | null;
        return [item.title, item.company, item.score, item.scoreEngine, item.locations.join('; '), item.workMode, item.contractTypes.join(', '), item.employmentType, salary?.min ?? null, salary?.max ?? null, salary?.currency ?? null, salary?.period ?? null, item.origin ? `${item.sourceKey} (${item.origin})` : item.sourceKey, item.url, date(item.postedAt), date(item.firstSeenAt), date(item.lastSeenAt)];
      }),
    };
  }

  async export(kind: 'applications' | 'vacancies', format: 'csv' | 'xlsx'): Promise<{ filename: string; mime: string; body: Buffer }> {
    const { header, rows } = await this.exportRows(kind);
    await this.audit.log('owner', 'data.exported', {}, { kind, format, rows: rows.length });
    const filename = `careerpilot-${kind}-${dayKey(this.ctx)}.${format}`;
    if (format === 'csv') return { filename, mime: 'text/csv; charset=utf-8', body: Buffer.from(toCsv([header, ...rows])) };
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet(kind, { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.addRow(header).font = { bold: true };
    for (const row of rows) sheet.addRow(row.map((cell) => (typeof cell === 'string' ? safeCell(cell) : cell)));
    sheet.columns.forEach((column, index) => (column.width = Math.min(45, Math.max(12, ...[header, ...rows.slice(0, 50)].map((row) => String(row[index] ?? '').length + 2)))));
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: header.length } };
    return { filename, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: Buffer.from(await workbook.xlsx.writeBuffer()) };
  }
}
