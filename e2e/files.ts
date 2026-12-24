import { createRequire } from 'node:module';
import type * as Docx from 'docx';
import type * as Excel from 'exceljs';

/* The libraries belong to the services package. */
const require = createRequire(new URL('../packages/services/package.json', import.meta.url));
const { Document, Packer, Paragraph } = require('docx') as typeof Docx;
const { Workbook } = require('exceljs') as typeof Excel;

/** An invented person. */
export const makeCv = () =>
  Packer.toBuffer(
    new Document({
      sections: [{ children: ['Jan Testowy', 'jan@example.com, +48 500 000 000', 'Umiejętności: TypeScript, Node.js, NestJS, n8n, Git', 'Projekt: Mail sorter. Przepływ n8n, który sortuje pocztę przy pomocy Claude (2026).', 'Języki: polski B2, angielski B1'].map((text) => new Paragraph(text)) }],
    }),
  );

export async function makeTable(): Promise<Buffer> {
  const book = new Workbook();
  const sheet = book.addWorksheet('Aplikacje');
  sheet.addRows([
    ['Firma', 'Stanowisko', 'Status', 'Data wysłania', 'Źródło', 'Notatki'],
    ['Testowa Automatyka', 'AI Operator', 'Wysłane', new Date('2026-12-10'), 'Pracuj.pl', ''],
    ['Biuro Przykład', 'Helpdesk', 'Odrzucone', new Date('2026-11-20'), 'OLX', ''],
    ['Formuła Test', 'IT Support', 'Wysłane', new Date('2026-12-15'), 'OLX', '=HYPERLINK("http://example.com")'],
    ['', '', '', '', '', 'pusty wiersz bez firmy'],
  ]);
  return Buffer.from(await book.xlsx.writeBuffer());
}
