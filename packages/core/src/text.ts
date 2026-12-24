import { createHash } from 'node:crypto';

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  bull: '•',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  oacute: 'ó',
  Oacute: 'Ó',
};

export function decodeEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
    if (code.startsWith('#')) {
      const point = code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
    }
    return ENTITIES[code] ?? whole;
  });
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** Repairs UTF-8 that a source decoded as Latin-1, e.g. "NVIDIA\u00e2\u0080\u0099s". */
export function fixMojibake(text: string): string {
  return text.replace(/[\u00c2-\u00df][\u0080-\u00bf]|[\u00e0-\u00ef][\u0080-\u00bf]{2}|[\u00f0-\u00f4][\u0080-\u00bf]{3}/g, (broken) => {
    try {
      return utf8.decode(Uint8Array.from(broken, (char) => char.charCodeAt(0)));
    } catch {
      return broken;
    }
  });
}

/** Turns source HTML into plain text, keeping paragraphs and list items readable. */
export function htmlToText(html: string): string {
  const withBreaks = fixMojibake(html)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<(br|\/p|\/div|\/ul|\/ol|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ');
  return tidy(decodeEntities(withBreaks));
}

export function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Lower-case, no diacritics (ł included), single spaces. Used for matching only. */
export function fold(text: string): string {
  return text
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Share of common words between two short texts, 0-1. */
export function wordOverlap(a: string, b: string): number {
  const [first, second] = [a, b].map((text) => new Set(fold(text).match(/[\p{L}\d+#]+/gu) ?? [])) as [Set<string>, Set<string>];
  const common = [...first].filter((word) => second.has(word)).length;
  return common === 0 ? 0 : common / (first.size + second.size - common);
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True when `term` occurs in folded text as a whole word; handles C#, C++, Node.js. */
export function hasTerm(foldedText: string, term: string): boolean {
  const pattern = `(?<![\\p{L}\\p{N}])${escapeRegExp(fold(term))}(?![\\p{L}\\p{N}+#])`;
  return new RegExp(pattern, 'u').test(foldedText);
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

const TRACKING = /^(utm_|fbclid$|gclid$|mc_|ref$|referrer$|source$|src$|trk|tracking|campaign|s?cid$|_hs|sug$|sessionid$)/i;

/** Drops tracking parameters, fragments and trailing slashes so equal pages compare equal. */
export function canonicalizeUrl(input: string): string {
  const url = new URL(input);
  url.hash = '';
  url.username = '';
  url.password = '';
  url.protocol = 'https:';
  url.hostname = url.hostname.replace(/^(www|m)\./, '');
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  url.pathname = url.pathname.replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1');
  return url.toString().replace(/\/$/, '');
}

const LEGAL_FORMS =
  /\b(sp(olka)?\.? ?z\.? ?o\.? ?o\.?|sp\.? ?k\.?|s\.? ?a\.?|sp\.? ?j\.?|ltd\.?|limited|inc\.?|llc|gmbh|ag|s\.?r\.?o\.?|oy|ab|plc|poland|polska)(?=\s|$|[,.)])/g;

export function normalizeCompany(company: string): string {
  return fold(company)
    .replace(LEGAL_FORMS, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeTitle(title: string): string {
  return fold(title)
    .replace(/\((?:[mkfwdx]\s*[/|]\s*)+[mkfwdx]\)|\b[mkfw]\s*\/\s*[mkfwdx](\s*\/\s*[mkfwdx])?\b/g, ' ')
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
