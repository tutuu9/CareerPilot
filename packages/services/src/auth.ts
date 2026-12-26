import { hashToken, LOCALES, profilePreferencesSchema, randomToken, type Locale } from '@careerpilot/core';
import { hash, verify } from '@node-rs/argon2';
import { AppError, type Ctx } from './context.js';
import type { AuditService } from './audit.js';
import { STARTER_FACTS, STARTER_PREFERENCES } from './starter.js';

const OWNER = 'owner';
const SESSION_DAYS = 14;
const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 8;
export const MIN_PASSWORD = 10;

const checkPassword = (password: string) => {
  if (password.length < MIN_PASSWORD || password.length > 200) throw new AppError('WEAK_PASSWORD', 400, { min: MIN_PASSWORD });
};

export class AuthService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
  ) {}

  async state(token: string | undefined) {
    const owner = await this.ctx.db.owner.findUnique({ where: { id: OWNER } });
    return { needsSetup: !owner, authenticated: owner !== null && (await this.isValid(token)), locale: (owner?.locale ?? null) as Locale | null };
  }

  async isValid(token: string | undefined): Promise<boolean> {
    if (!token) return false;
    const session = await this.ctx.db.session.findUnique({ where: { tokenHash: hashToken(token) } });
    return session !== null && session.expiresAt > this.ctx.now();
  }

  /** Creates the only account. The fixed primary key makes a second one impossible. */
  async setup(password: string, locale: Locale, starter: boolean): Promise<string> {
    checkPassword(password);
    if (await this.ctx.db.owner.findUnique({ where: { id: OWNER } })) throw new AppError('ALREADY_SET_UP', 409);
    const passwordHash = await hash(password);
    const preferences = profilePreferencesSchema.parse(starter ? STARTER_PREFERENCES : {});
    await this.ctx.db.$transaction([
      this.ctx.db.owner.create({ data: { id: OWNER, passwordHash, locale } }),
      this.ctx.db.profile.create({ data: { preferences } }),
      ...(starter ? [this.ctx.db.fact.createMany({ data: STARTER_FACTS.map((fact) => ({ ...fact, confirmed: false })) })] : []),
    ]);
    await this.audit.log('owner', 'auth.setup');
    return this.openSession();
  }

  async login(password: string): Promise<string> {
    await this.requirePassword(password);
    await this.audit.log('owner', 'auth.login');
    return this.openSession();
  }

  /** Also guards actions that cannot be undone, such as deleting all data. */
  async requirePassword(password: string): Promise<void> {
    const { db } = this.ctx;
    const since = new Date(this.ctx.now().getTime() - WINDOW_MS);
    if ((await db.loginAttempt.count({ where: { at: { gt: since } } })) >= MAX_FAILURES) throw new AppError('TOO_MANY_ATTEMPTS', 429);
    /* Written before the check, so parallel guesses cannot outrun the counter. */
    const attempt = await db.loginAttempt.create({ data: { at: this.ctx.now() } });
    const owner = await db.owner.findUnique({ where: { id: OWNER } });
    if (!owner || password.length > 200 || !(await verify(owner.passwordHash, password))) {
      await this.audit.log('owner', 'auth.failed');
      throw new AppError('WRONG_PASSWORD', 401);
    }
    await db.loginAttempt.delete({ where: { id: attempt.id } });
  }

  async logout(token: string | undefined): Promise<void> {
    if (!token) return;
    await this.ctx.db.session.deleteMany({ where: { tokenHash: hashToken(token) } });
    await this.audit.log('owner', 'auth.logout');
  }

  async changePassword(current: string, next: string): Promise<string> {
    checkPassword(next);
    await this.requirePassword(current);
    await this.ctx.db.$transaction([
      this.ctx.db.owner.update({ where: { id: OWNER }, data: { passwordHash: await hash(next) } }),
      this.ctx.db.session.deleteMany(),
    ]);
    await this.audit.log('owner', 'auth.password_changed');
    return this.openSession();
  }

  async setLocale(locale: Locale): Promise<void> {
    await this.ctx.db.owner.update({ where: { id: OWNER }, data: { locale } });
  }

  async locale(): Promise<Locale> {
    const owner = await this.ctx.db.owner.findUnique({ where: { id: OWNER } });
    return LOCALES.find((locale) => locale === owner?.locale) ?? 'en';
  }

  private async openSession(): Promise<string> {
    const token = randomToken();
    const expiresAt = new Date(this.ctx.now().getTime() + SESSION_DAYS * 86_400_000);
    await this.ctx.db.session.create({ data: { tokenHash: hashToken(token), ownerId: OWNER, expiresAt, createdAt: this.ctx.now() } });
    return token;
  }
}
export const SESSION_MAX_AGE_MS = SESSION_DAYS * 86_400_000;
