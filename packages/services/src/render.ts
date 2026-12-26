import type { CvContent, LanguageLevel, LetterContent, Locale } from '@careerpilot/core';
import { AlignmentType, BorderStyle, Document, HeadingLevel, LevelFormat, Packer, Paragraph, TabStopType, TextRun } from 'docx';
import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';

interface Common {
  locale: Locale;
  name: string;
  contacts: string[];
  languages: LanguageLevel[];
  /** Consent to data processing that Polish employers expect at the end of a CV. */
  clause: boolean;
  createdAt: Date;
}
export type PrintableDocument = Common & ({ type: 'CV'; content: CvContent } | { type: 'LETTER'; content: LetterContent; company: string; position: string });

type Block =
  | { kind: 'title' | 'subtitle' | 'contacts' | 'heading' | 'bullet' | 'paragraph' | 'small'; text: string }
  | { kind: 'entry'; text: string; period: string };

const WORDS: Record<Locale, Record<string, string>> = {
  pl: { summary: 'Podsumowanie', skills: 'Umiejętności', PROJECT: 'Projekty', EXPERIENCE: 'Doświadczenie', EDUCATION: 'Wykształcenie', CERTIFICATE: 'Certyfikaty', languages: 'Języki', NATIVE: 'ojczysty', position: 'Stanowisko' },
  ru: { summary: 'О себе', skills: 'Навыки', PROJECT: 'Проекты', EXPERIENCE: 'Опыт', EDUCATION: 'Образование', CERTIFICATE: 'Сертификаты', languages: 'Языки', NATIVE: 'родной', position: 'Вакансия' },
  en: { summary: 'Summary', skills: 'Skills', PROJECT: 'Projects', EXPERIENCE: 'Experience', EDUCATION: 'Education', CERTIFICATE: 'Certificates', languages: 'Languages', NATIVE: 'native', position: 'Position' },
};
const CLAUSE: Record<Locale, string> = {
  pl: 'Wyrażam zgodę na przetwarzanie moich danych osobowych zawartych w tym dokumencie w celu prowadzenia rekrutacji, zgodnie z Rozporządzeniem Parlamentu Europejskiego i Rady (UE) 2016/679 (RODO).',
  ru: 'Я согласен(-на) на обработку персональных данных из этого документа для целей подбора персонала в соответствии с Регламентом (ЕС) 2016/679 (GDPR).',
  en: 'I consent to the processing of the personal data in this document for recruitment purposes, in line with Regulation (EU) 2016/679 (GDPR).',
};

function languageLine(languages: LanguageLevel[], locale: Locale): string {
  const names = new Intl.DisplayNames([locale], { type: 'language' });
  return languages.map(({ code, level }) => `${names.of(code) ?? code} (${level === 'NATIVE' ? WORDS[locale]['NATIVE'] : level})`).join(', ');
}

/** One description of the document for both formats, so DOCX and PDF never differ in content. */
export function layout(document: PrintableDocument): Block[] {
  const w = WORDS[document.locale];
  const blocks: Block[] = [];
  const add = (kind: Exclude<Block['kind'], 'entry'>, text: string) => {
    if (text.trim()) blocks.push({ kind, text: text.trim() });
  };
  add('title', document.name);
  if (document.type === 'CV') {
    const { content } = document;
    add('subtitle', content.headline.text);
    add('contacts', document.contacts.join('  ·  '));
    if (content.summary.length > 0) {
      add('heading', w['summary']!);
      add('paragraph', content.summary.map((claim) => claim.text).join(' '));
    }
    if (content.skills.length > 0) {
      add('heading', w['skills']!);
      add('paragraph', content.skills.map((skill) => skill.name).join(', '));
    }
    for (const section of ['EXPERIENCE', 'PROJECT', 'EDUCATION', 'CERTIFICATE'] as const) {
      const entries = content.entries.filter((entry) => entry.section === section);
      if (entries.length > 0) add('heading', w[section]!);
      for (const entry of entries) {
        blocks.push({ kind: 'entry', text: entry.title, period: entry.period });
        entry.bullets.forEach((claim) => add('bullet', claim.text));
      }
    }
    if (document.languages.length > 0) {
      add('heading', w['languages']!);
      add('paragraph', languageLine(document.languages, document.locale));
    }
  } else {
    const { content } = document;
    add('contacts', document.contacts.join('  ·  '));
    add('small', new Intl.DateTimeFormat(document.locale, { dateStyle: 'long' }).format(document.createdAt));
    add('heading', `${w['position']}: ${document.position}${document.company ? `, ${document.company}` : ''}`);
    add('paragraph', content.greeting);
    content.paragraphs.forEach((claim) => add('paragraph', claim.text));
    add('paragraph', content.closing);
    add('paragraph', document.name);
  }
  if (document.clause) add('small', CLAUSE[document.locale]);
  return blocks;
}

const ACCENT = '1F4E79';
const MUTED = '555555';

export async function renderDocx(printable: PrintableDocument): Promise<Buffer> {
  const children = layout(printable).map((block) => {
    switch (block.kind) {
      case 'title':
        return new Paragraph({ heading: HeadingLevel.TITLE, spacing: { after: 40 }, children: [new TextRun({ text: block.text, bold: true, size: 40, color: '111111' })] });
      case 'subtitle':
        return new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: block.text, size: 24, color: ACCENT })] });
      case 'contacts':
        return new Paragraph({ spacing: { after: 160 }, children: [new TextRun({ text: block.text, size: 19, color: MUTED })] });
      case 'heading':
        return new Paragraph({ heading: HeadingLevel.HEADING_1, keepNext: true, spacing: { before: 220, after: 80 }, border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'C8D3DF', space: 2 } }, children: [new TextRun({ text: block.text, bold: true, size: 24, color: ACCENT })] });
      case 'entry':
        return new Paragraph({ keepNext: true, spacing: { before: 100, after: 30 }, tabStops: [{ type: TabStopType.RIGHT, position: 9600 }], children: [new TextRun({ text: block.text, bold: true, size: 21 }), ...(block.period ? [new TextRun({ text: `\t${block.period}`, size: 19, color: MUTED })] : [])] });
      case 'bullet':
        return new Paragraph({ numbering: { reference: 'bullets', level: 0 }, spacing: { after: 30 }, children: [new TextRun({ text: block.text, size: 21 })] });
      case 'paragraph':
        return new Paragraph({ spacing: { after: 110 }, children: [new TextRun({ text: block.text, size: 21 })] });
      case 'small':
        return new Paragraph({ spacing: { before: 160 }, children: [new TextRun({ text: block.text, size: 16, color: MUTED })] });
    }
  });
  const document = new Document({
    creator: printable.name || 'CareerPilot',
    title: printable.type,
    styles: { default: { document: { run: { font: 'Calibri' } } } },
    numbering: { config: [{ reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 360, hanging: 240 } } } }] }] },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1000, bottom: 1000, left: 1150, right: 1150 } } }, children }],
  });
  return Packer.toBuffer(document);
}

const require = createRequire(import.meta.url);
/** Fonts travel with the app: the built-in PDF fonts have no Polish or Cyrillic letters. */
const font = (name: string) => require.resolve(`dejavu-fonts-ttf/ttf/${name}.ttf`);

/** Joined letters such as "fi" are lost when a job site reads the text of the file. */
const PLAIN_LETTERS = { liga: false, dlig: false, clig: false } as unknown as PDFKit.Mixins.OpenTypeFeatures[];

export function renderPdf(printable: PrintableDocument): Promise<Buffer> {
  const pdf = new PDFDocument({ size: 'A4', margins: { top: 50, bottom: 50, left: 56, right: 56 }, info: { Title: printable.type, Author: printable.name || 'CareerPilot' }, lang: printable.locale });
  pdf.registerFont('regular', font('DejaVuSans')).registerFont('bold', font('DejaVuSans-Bold'));
  const chunks: Buffer[] = [];
  const finished = new Promise<Buffer>((resolve, reject) => {
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });
  const left = pdf.page.margins.left;
  const width = pdf.page.width - left - pdf.page.margins.right;
  const write = (face: string, size: number, color: string, text: string, x = left, limit = width) => pdf.font(face).fontSize(size).fillColor(color).text(text, x, pdf.y, { width: limit, lineGap: 1.5, features: PLAIN_LETTERS });
  /* A heading or an entry title must not stay alone at the bottom of a page. */
  const reserve = (height: number) => {
    if (pdf.y + height > pdf.page.height - pdf.page.margins.bottom) pdf.addPage();
  };
  let previous = '';
  for (const block of layout(printable)) {
    if (block.kind === 'entry' && previous !== 'heading') pdf.moveDown(0.4);
    previous = block.kind;
    switch (block.kind) {
      case 'title':
        write('bold', 19, '#111111', block.text);
        break;
      case 'subtitle':
        write('regular', 11.5, `#${ACCENT}`, block.text).moveDown(0.2);
        break;
      case 'contacts':
        write('regular', 8.5, `#${MUTED}`, block.text).moveDown(0.4);
        break;
      case 'heading': {
        reserve(60);
        pdf.moveDown(0.6);
        write('bold', 11, `#${ACCENT}`, block.text);
        pdf.moveTo(left, pdf.y + 2).lineTo(left + width, pdf.y + 2).lineWidth(0.6).strokeColor('#C8D3DF').stroke();
        pdf.y += 8;
        break;
      }
      case 'entry': {
        reserve(45);
        const top = pdf.y;
        const side = block.period ? 130 : 0;
        if (block.period) {
          pdf.font('regular').fontSize(8.5).fillColor(`#${MUTED}`).text(block.period, left + width - side, top + 1, { width: side, align: 'right' });
          pdf.y = top;
        }
        write('bold', 9.5, '#111111', block.text, left, width - side - (side ? 10 : 0)).moveDown(0.15);
        break;
      }
      case 'bullet': {
        reserve(16);
        const top = pdf.y;
        pdf.font('regular').fontSize(9.5).fillColor('#222222').text('•', left + 4, top, { width: 10 });
        pdf.y = top;
        write('regular', 9.5, '#222222', block.text, left + 16, width - 16).moveDown(0.15);
        break;
      }
      case 'paragraph':
        write('regular', 9.5, '#222222', block.text).moveDown(0.5);
        break;
      case 'small':
        pdf.moveDown(0.6);
        write('regular', 7.5, `#${MUTED}`, block.text).moveDown(0.3);
        break;
    }
  }
  pdf.end();
  return finished;
}
