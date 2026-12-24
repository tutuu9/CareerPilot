import { hashToken, htmlToText, HttpStatusError, pkceChallenge, randomToken, type SafeFetchOptions } from '@careerpilot/core';
import type { AuditService } from './audit.js';
import { AppError, type Ctx } from './context.js';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const GMAIL_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages';
const EVENTS_URL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=none';

/** The narrowest scopes that do the job. Each is asked for only when its feature is turned on. */
export const GOOGLE_SCOPES = {
  gmail: 'https://www.googleapis.com/auth/gmail.readonly',
  calendar: 'https://www.googleapis.com/auth/calendar.events',
} as const;
export type GoogleFeature = keyof typeof GOOGLE_SCOPES;

const PROVIDER = 'google';
const STATE_MINUTES = 10;

export interface CalendarEvent {
  summary: string;
  location: string;
  description: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
}

export interface MailText {
  id: string;
  threadId: string;
  from: string;
  subject: string;
  receivedAt: Date;
  snippet: string;
  /** Kept in memory for classification only. */
  text: string;
}

interface TokenAnswer {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
}
interface GmailPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPart[];
}
interface GmailMessage {
  id: string;
  threadId: string;
  snippet?: string;
  internalDate?: string;
  payload?: GmailPart & { headers?: Array<{ name: string; value: string }> };
}

export class GoogleService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
  ) {}

  get configured(): boolean {
    return Boolean(this.ctx.config.GOOGLE_CLIENT_ID && this.ctx.config.GOOGLE_CLIENT_SECRET);
  }
  get redirectUri(): string {
    return `${this.ctx.config.APP_ORIGIN}/api/google/callback`;
  }

  async status() {
    const account = await this.ctx.db.oAuthAccount.findUnique({ where: { provider: PROVIDER } });
    const has = (feature: GoogleFeature) => account !== null && !account.needsReauth && account.scopes.includes(GOOGLE_SCOPES[feature]);
    return { configured: this.configured, redirectUri: this.redirectUri, connected: account !== null, needsReauth: account?.needsReauth ?? false, gmail: has('gmail'), calendar: has('calendar'), connectedAt: account?.connectedAt ?? null };
  }

  /** Step 1: authorization code with PKCE and a single-use state. */
  async start(feature: GoogleFeature): Promise<string> {
    if (!this.configured) throw new AppError('GOOGLE_NOT_CONFIGURED', 409);
    const [state, verifier] = [randomToken(), randomToken(48)];
    const scopes = [GOOGLE_SCOPES[feature]];
    const now = this.ctx.now();
    await this.ctx.db.oAuthState.deleteMany({ where: { expiresAt: { lt: now } } });
    await this.ctx.db.oAuthState.create({ data: { stateHash: hashToken(state), verifier: this.ctx.box.seal(verifier, 'oauth-verifier'), scopes, expiresAt: new Date(now.getTime() + STATE_MINUTES * 60_000) } });
    const url = new URL(AUTH_URL);
    url.search = new URLSearchParams({
      client_id: this.ctx.config.GOOGLE_CLIENT_ID!,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: scopes.join(' '),
      state,
      code_challenge: pkceChallenge(verifier),
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
    }).toString();
    return url.toString();
  }

  /** Step 2: the state is deleted before use, so a repeated callback fails. */
  async finish(code: string, state: string): Promise<void> {
    const stateHash = hashToken(state);
    const saved = await this.ctx.db.oAuthState.findUnique({ where: { stateHash } });
    const { count } = await this.ctx.db.oAuthState.deleteMany({ where: { stateHash } });
    if (!saved || count !== 1 || saved.expiresAt < this.ctx.now()) throw new AppError('OAUTH_STATE');
    const answer = await this.token({ grant_type: 'authorization_code', code, redirect_uri: this.redirectUri, code_verifier: this.ctx.box.open(saved.verifier, 'oauth-verifier') });
    /* Google shows checkboxes: the owner may have declined the scope. */
    const scopes = (answer.scope ?? '').split(' ').filter((scope) => (Object.values(GOOGLE_SCOPES) as string[]).includes(scope));
    if (!saved.scopes.every((scope) => scopes.includes(scope))) throw new AppError('OAUTH_SCOPE_DECLINED');
    if (!answer.refresh_token) throw new AppError('OAUTH_NO_REFRESH_TOKEN');
    const data = { scopes, refreshToken: this.seal(answer.refresh_token), accessToken: this.seal(answer.access_token), expiresAt: this.expiry(answer), needsReauth: false, connectedAt: this.ctx.now() };
    await this.ctx.db.oAuthAccount.upsert({ where: { provider: PROVIDER }, create: { provider: PROVIDER, ...data }, update: data });
    await this.audit.log('owner', 'google.connected', {}, { features: Object.entries(GOOGLE_SCOPES).filter(([, scope]) => scopes.includes(scope)).map(([name]) => name) });
  }

  async disconnect(): Promise<{ revoked: boolean }> {
    const account = await this.ctx.db.oAuthAccount.findUnique({ where: { provider: PROVIDER } });
    if (!account) return { revoked: false };
    let revoked = true;
    try {
      await this.ctx.fetch(REVOKE_URL, this.form({ token: this.ctx.box.open(account.refreshToken, 'google-token') }));
    } catch {
      /* The local copy goes anyway; the interface tells the owner to check their Google account. */
      revoked = false;
    }
    await this.ctx.db.oAuthAccount.delete({ where: { provider: PROVIDER } });
    await this.audit.log('owner', 'google.disconnected', {}, { revoked });
    return { revoked };
  }

  /* ---------- Gmail, read only ---------- */

  async readMail(query: string, max: number, skip: ReadonlySet<string>): Promise<MailText[]> {
    const token = await this.accessToken('gmail');
    const list = await this.api<{ messages?: Array<{ id: string }> }>(`${GMAIL_URL}?${new URLSearchParams({ q: query, maxResults: String(max) })}`, token);
    const result: MailText[] = [];
    for (const { id } of list.messages ?? []) {
      if (skip.has(id)) continue;
      const message = await this.api<GmailMessage>(`${GMAIL_URL}/${encodeURIComponent(id)}?format=full`, token);
      const header = (name: string) => message.payload?.headers?.find((entry) => entry.name.toLowerCase() === name)?.value ?? '';
      result.push({
        id: message.id,
        threadId: message.threadId,
        from: header('from'),
        subject: header('subject'),
        receivedAt: new Date(Number(message.internalDate ?? 0)),
        snippet: htmlToText(message.snippet ?? ''),
        text: bodyText(message.payload).slice(0, 6000),
      });
    }
    return result;
  }

  /* ---------- Calendar ---------- */

  /** Called only by ConfirmationService. The fixed event id makes a repeated call harmless. */
  async insertEvent(eventId: string, event: CalendarEvent): Promise<string> {
    const token = await this.accessToken('calendar');
    try {
      const created = await this.api<{ id: string }>(EVENTS_URL, token, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: eventId, ...event }) });
      return created.id;
    } catch (error) {
      if (error instanceof HttpStatusError && error.status === 409) return eventId;
      throw error;
    }
  }

  /* ---------- Tokens ---------- */

  private async accessToken(feature: GoogleFeature): Promise<string> {
    const account = await this.ctx.db.oAuthAccount.findUnique({ where: { provider: PROVIDER } });
    if (!account || !account.scopes.includes(GOOGLE_SCOPES[feature])) throw new AppError('GOOGLE_NOT_CONNECTED', 409, { feature });
    if (account.needsReauth) throw new AppError('GOOGLE_REAUTH', 409);
    if (account.expiresAt.getTime() - this.ctx.now().getTime() > 60_000) return this.ctx.box.open(account.accessToken, 'google-token');
    try {
      const answer = await this.token({ grant_type: 'refresh_token', refresh_token: this.ctx.box.open(account.refreshToken, 'google-token') });
      await this.ctx.db.oAuthAccount.update({
        where: { provider: PROVIDER },
        data: { accessToken: this.seal(answer.access_token), expiresAt: this.expiry(answer), ...(answer.refresh_token ? { refreshToken: this.seal(answer.refresh_token) } : {}) },
      });
      return answer.access_token;
    } catch (error) {
      /* 400 invalid_grant: access was revoked, or a Testing project's token reached its 7 days. */
      if (!(error instanceof HttpStatusError) || ![400, 401].includes(error.status)) throw error;
      await this.ctx.db.oAuthAccount.update({ where: { provider: PROVIDER }, data: { needsReauth: true } });
      throw new AppError('GOOGLE_REAUTH', 409);
    }
  }

  private async token(fields: Record<string, string>): Promise<TokenAnswer> {
    const { text } = await this.ctx.fetch(TOKEN_URL, this.form({ client_id: this.ctx.config.GOOGLE_CLIENT_ID!, client_secret: this.ctx.config.GOOGLE_CLIENT_SECRET!, ...fields }));
    return JSON.parse(text) as TokenAnswer;
  }

  private async api<T>(url: string, token: string, options: SafeFetchOptions = {}): Promise<T> {
    const { text } = await this.ctx.fetch(url, { ...options, headers: { ...options.headers, authorization: `Bearer ${token}` } });
    return JSON.parse(text) as T;
  }

  private form(fields: Record<string, string>): SafeFetchOptions {
    return { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString(), maxRedirects: 0 };
  }
  private seal(token: string): string {
    return this.ctx.box.seal(token, 'google-token');
  }
  private expiry(answer: TokenAnswer): Date {
    return new Date(this.ctx.now().getTime() + answer.expires_in * 1000);
  }
}

function bodyText(part: GmailPart | undefined): string {
  const collect = (node: GmailPart | undefined, mime: string): string => {
    if (!node) return '';
    const own = node.mimeType === mime && node.body?.data ? Buffer.from(node.body.data, 'base64url').toString('utf8') : '';
    return [own, ...(node.parts ?? []).map((child) => collect(child, mime))].filter(Boolean).join('\n');
  };
  return collect(part, 'text/plain') || htmlToText(collect(part, 'text/html'));
}
