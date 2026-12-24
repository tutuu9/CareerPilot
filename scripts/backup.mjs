// `pnpm run backup` saves the database to backups/. `pnpm run restore <file>` puts a saved copy back.
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const postgres = (args, stdio) => {
  const { status, error } = spawnSync('docker', ['compose', 'exec', '-T', 'postgres', ...args], { cwd: root, stdio });
  if (error || status !== 0) {
    console.error('The database did not answer. Is CareerPilot running? Try: docker compose up -d');
    process.exit(1);
  }
};

function save() {
  mkdirSync(join(root, 'backups'), { recursive: true });
  const file = join(root, 'backups', `careerpilot-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.dump`);
  const output = openSync(file, 'wx', 0o600);
  postgres(['pg_dump', '-U', 'careerpilot', '-Fc', 'careerpilot'], ['ignore', output, 'inherit']);
  closeSync(output);
  console.log(`Saved ${file} (${Math.ceil(statSync(file).size / 1024)} KB)`);
}

const [action, source] = process.argv.slice(2);
if (action === 'restore') {
  if (!source || !existsSync(source)) {
    console.error('Name an existing file: pnpm run restore backups/careerpilot-....dump');
    process.exit(1);
  }
  /* Restoring replaces everything, so the present state is saved first. */
  save();
  const input = openSync(source, 'r');
  postgres(['pg_restore', '-U', 'careerpilot', '-d', 'careerpilot', '--clean', '--if-exists', '--no-owner', '--single-transaction'], [input, 'inherit', 'inherit']);
  closeSync(input);
  console.log(`Restored ${source}`);
} else save();
