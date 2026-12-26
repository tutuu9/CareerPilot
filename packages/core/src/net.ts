import { lookup } from 'node:dns';
import ipaddr from 'ipaddr.js';
import { Agent, fetch as undiciFetch } from 'undici';

export class BlockedAddressError extends Error {
  constructor(host: string) {
    super(`Address is not public: ${host}`);
    this.name = 'BlockedAddressError';
  }
}
export class HttpStatusError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`HTTP ${status} from ${new URL(url).hostname}`);
    this.name = 'HttpStatusError';
  }
}
export class TooLargeError extends Error {
  constructor(limit: number) {
    super(`Response is larger than ${limit} bytes`);
    this.name = 'TooLargeError';
  }
}

export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  /* process() unwraps IPv4-mapped IPv6 such as ::ffff:127.0.0.1. */
  return ipaddr.process(address).range() === 'unicast';
}

/** The check runs at connect time, so a DNS answer that changes later cannot slip through. */
const publicOnly = new Agent({
  connect: {
    timeout: 10_000,
    lookup: (hostname, options, callback) => {
      lookup(hostname, { ...options, all: true }, (error, addresses) => {
        if (error) return callback(error, []);
        const list = addresses as unknown as Array<{ address: string; family: number }>;
        if (list.length === 0 || list.some((entry) => !isPublicAddress(entry.address))) {
          return callback(new BlockedAddressError(hostname), []);
        }
        callback(null, list);
      });
    },
  },
});

export interface SafeFetchOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}
export interface SafeResponse {
  status: number;
  url: string;
  headers: Headers;
  text: string;
}
export type SafeFetch = (url: string, options?: SafeFetchOptions) => Promise<SafeResponse>;

export function assertPublicUrl(input: string): URL {
  const url = new URL(input);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new BlockedAddressError(url.protocol);
  if (url.username || url.password) throw new BlockedAddressError('credentials in URL');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (ipaddr.isValid(host) ? !isPublicAddress(host) : !host.includes('.') || /\.(local|internal|localhost|lan|home\.arpa)$/i.test(host)) {
    throw new BlockedAddressError(host);
  }
  return url;
}

export const USER_AGENT = 'CareerPilot/0.1 (personal job search tool)';

/** Fetches a public http(s) URL with limits on time, size and redirects. */
export const safeFetch: SafeFetch = async (input, options = {}) => {
  const { method = 'GET', headers = {}, body, timeoutMs = 20_000, maxBytes = 8_000_000, maxRedirects = 4 } = options;
  const signal = AbortSignal.timeout(timeoutMs);
  let url = assertPublicUrl(input);
  for (let hop = 0; ; hop += 1) {
    const response = await undiciFetch(url, {
      method,
      body,
      signal,
      redirect: 'manual',
      dispatcher: publicOnly,
      headers: { 'user-agent': USER_AGENT, accept: 'application/json, text/html, application/rss+xml, */*;q=0.5', ...headers },
    });
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      if (hop >= maxRedirects) throw new Error('Too many redirects');
      const next = assertPublicUrl(new URL(location, url).toString());
      /* A key sent in a header or body must not follow a redirect to another site. */
      if (next.origin !== url.origin && (body !== undefined || 'authorization' in headers)) throw new Error('Redirect to another site refused');
      url = next;
      continue;
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (response.body) {
      for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > maxBytes) throw new TooLargeError(maxBytes);
        chunks.push(chunk);
      }
    }
    const charset = /charset=([\w-]+)/i.exec(response.headers.get('content-type') ?? '')?.[1] ?? 'utf-8';
    let decoder = new TextDecoder();
    try {
      decoder = new TextDecoder(charset);
    } catch {
      /* Unknown charset name: keep UTF-8. */
    }
    const text = decoder.decode(Buffer.concat(chunks));
    if (response.status >= 400) throw new HttpStatusError(response.status, url.toString());
    return { status: response.status, url: url.toString(), headers: response.headers as unknown as Headers, text };
  }
};
