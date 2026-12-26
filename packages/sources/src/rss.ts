import { decodeEntities, htmlToText, sha256, type RawVacancyInput } from '@careerpilot/core';
import { XMLParser } from 'fast-xml-parser';
import { z } from 'zod';
import { SourceFormatError, type SourceAdapter } from './adapter.js';

const configSchema = z.object({
  feeds: z.array(z.object({ name: z.string().trim().min(1).max(80), url: z.url({ protocol: /^https?$/ }) })).max(15).default([]),
});

/* External entities are never resolved by this parser; internal ones are off to stop expansion attacks. */
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', processEntities: false, isArray: (name) => name === 'item' || name === 'entry' });

const textOf = (value: unknown): string => {
  if (typeof value === 'string') return decodeEntities(value);
  if (typeof value === 'number') return String(value);
  if (value && typeof value === 'object' && '#text' in value) return textOf((value as { '#text': unknown })['#text']);
  return '';
};

type Node = Record<string, unknown>;

function linkOf(item: Node): string {
  const { link } = item;
  if (typeof link === 'string') return decodeEntities(link).trim();
  const links = (Array.isArray(link) ? link : [link]) as Array<Node | string | undefined>;
  for (const entry of links) {
    if (typeof entry === 'string') return decodeEntities(entry).trim();
    if (entry && (entry['@rel'] === undefined || entry['@rel'] === 'alternate') && typeof entry['@href'] === 'string') return decodeEntities(entry['@href']);
  }
  return '';
}

/** Job feeds often write "Company: Title" or "Title at Company". */
export function splitTitle(title: string): { title: string; company: string } {
  const at = /^(.{3,}?)\s+(?:at|@|w firmie)\s+(.{2,80})$/i.exec(title);
  if (at) return { title: at[1]!, company: at[2]! };
  const colon = /^([^:]{2,60}):\s+(.{3,})$/.exec(title);
  return colon ? { title: colon[2]!, company: colon[1]! } : { title, company: '' };
}

export function parseFeed(xml: string, name: string): RawVacancyInput[] {
  let root: Node;
  try {
    root = parser.parse(xml) as Node;
  } catch {
    throw new SourceFormatError(name, 'not XML');
  }
  const channel = ((root['rss'] as Node | undefined)?.['channel'] ?? root['feed'] ?? root['rdf:RDF']) as Node | undefined;
  if (!channel) throw new SourceFormatError(name, 'neither RSS nor Atom');
  const items = (channel['item'] ?? channel['entry'] ?? []) as Node[];
  return items.flatMap((item) => {
    const url = linkOf(item);
    const heading = htmlToText(textOf(item['title']));
    if (!/^https?:\/\//.test(url) || !heading) return [];
    const { title, company } = splitTitle(heading);
    const description = htmlToText(textOf(item['content:encoded']) || textOf(item['description']) || textOf(item['content']) || textOf(item['summary']));
    const posted = new Date(textOf(item['pubDate']) || textOf(item['published']) || textOf(item['updated']) || textOf(item['dc:date']));
    const location = textOf(item['region']) || textOf(item['location']);
    return [
      {
        externalId: sha256(textOf(item['guid']) || textOf(item['id']) || url).slice(0, 40),
        url,
        title: title.slice(0, 300),
        company: (textOf(item['company']) || textOf(item['dc:creator']) || company).slice(0, 200),
        locations: location ? [location.slice(0, 200)] : [],
        description: description.slice(0, 60_000),
        postedAt: Number.isNaN(posted.getTime()) ? null : posted,
        origin: name,
      },
    ];
  });
}

export const rss: SourceAdapter<z.infer<typeof configSchema>> = {
  key: 'rss',
  enabledByDefault: false,
  requiredEnv: [],
  configSchema,
  policy: {
    name: 'RSS',
    homepage: '',
    termsUrl: null,
    termsCheckedAt: null,
    access: 'rss',
    maxRequestsPerDay: 60,
    minIntervalMs: 5_000,
    runEveryMinutes: 6 * 60,
    attribution: 'RSS',
    notes: 'You add the feeds. Check the terms of each site before adding one.',
  },
  async fetch({ config, request }) {
    const found: RawVacancyInput[] = [];
    const errors: string[] = [];
    for (const feed of config.feeds) {
      try {
        const { text } = await request(feed.url, { maxBytes: 5_000_000 });
        found.push(...parseFeed(text, feed.name));
      } catch (error) {
        errors.push(`${feed.name}: ${error instanceof Error ? error.message : 'failed'}`);
      }
    }
    /* One dead feed must not hide the others, but a run where all fail is a failure. */
    if (errors.length > 0 && errors.length === config.feeds.length) throw new Error(errors.join('; '));
    return found;
  },
};
