import { extractText, getDocumentProxy } from 'unpdf';
import { expect, it } from 'vitest';
import { renderPdf, type PrintableDocument } from '../src/index.js';

it('writes a PDF whose text job sites can read letter by letter', async () => {
  const claim = (text: string) => ({ text, factIds: [], about: 'PROFILE' as const });
  const words = 'Klasyfikacja plików, efektywne oferty, zażółć gęślą jaźń, эффективные файлы';
  const printable: PrintableDocument = {
    type: 'CV', locale: 'pl', name: 'Jan Testowy', contacts: [], languages: [], clause: false, createdAt: new Date(),
    content: { headline: claim('Specjalista'), summary: [claim(words)], skills: [], entries: [{ factId: 'a', section: 'PROJECT', title: 'Profil firmy', period: '2026', bullets: [claim(words)] }], notes: [] },
  };
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(await renderPdf(printable))), { mergePages: true });
  expect(text.replace(/\s+/g, ' ').split(words)).toHaveLength(3);
  expect(text).toContain('Profil firmy');
});
