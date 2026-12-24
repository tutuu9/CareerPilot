// Creates .env with random secrets and the private folders. Never overwrites existing values.
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const envPath = join(root, '.env');

for (const folder of ['private/cv', 'private/tables', 'private/inbox']) mkdirSync(join(root, folder), { recursive: true });

if (!existsSync(envPath)) copyFileSync(join(root, '.env.example'), envPath);
let env = readFileSync(envPath, 'utf8');

const fill = (key, value) => {
  const line = new RegExp(`^${key}=(.*)$`, 'm');
  const current = line.exec(env)?.[1];
  if (current) return false;
  env = line.test(env) ? env.replace(line, `${key}=${value}`) : `${env.trimEnd()}\n${key}=${value}\n`;
  return true;
};

const created = [
  fill('POSTGRES_PASSWORD', randomBytes(24).toString('hex')) && 'POSTGRES_PASSWORD',
  fill('REDIS_PASSWORD', randomBytes(24).toString('hex')) && 'REDIS_PASSWORD',
  fill('ENCRYPTION_KEY', randomBytes(32).toString('base64')) && 'ENCRYPTION_KEY',
].filter(Boolean);

const value = (key) => new RegExp(`^${key}=(.*)$`, 'm').exec(env)?.[1] ?? '';
// The agent runs on the host and reaches the containers through published ports.
fill('DATABASE_URL', `postgresql://careerpilot:${value('POSTGRES_PASSWORD')}@127.0.0.1:55433/careerpilot`);
fill('REDIS_URL', `redis://:${value('REDIS_PASSWORD')}@127.0.0.1:56380`);
writeFileSync(envPath, env, { mode: 0o600 });

console.log(created.length > 0 ? `Created: ${created.join(', ')} in .env` : '.env already has all secrets, nothing changed');
console.log('Keep a copy of ENCRYPTION_KEY: without it saved Google tokens cannot be read.');
