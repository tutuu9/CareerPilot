import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { windowLauncher } from '../src/launch.js';

const COMMAND = '/apply 5 shops cv=Sklep sites=olx.pl,pracuj.pl send=cv-message';
const check = async () => 'ok';
vi.stubEnv('DATABASE_URL', 'postgresql://secret');
afterAll(() => vi.unstubAllEnvs());

describe('windowLauncher', () => {
  it.runIf(process.platform === 'win32')('opens the program in the project folder with one whole command and no secrets', async () => {
    const directory = join(mkdtempSync(join(tmpdir(), 'cp-launch-')), 'with space');
    mkdirSync(directory);
    const program = join(directory, 'claude.cmd');
    writeFileSync(program, '@echo off\r\n(echo [%~1] [%~2] [%~3] [%DATABASE_URL%]) > seen.txt\r\n');
    await windowLauncher({ program, directory, check })(COMMAND);
    await expect.poll(() => readFileSync(join(directory, 'seen.txt'), 'utf8').trim(), { timeout: 8000 }).toBe(`[--chrome] [${COMMAND}] [] []`);
  });

  it('refuses what a command line could misread, other systems and a missing Claude Code', async () => {
    const launch = (program: string, platform: NodeJS.Platform = 'win32') => windowLauncher({ program, directory: tmpdir(), check, platform });
    for (const command of ['/apply 5 shops cv=a&calc', '/apply 5 "x"', '/apply 5 %PATH%', '/other 5', '/apply 5\n']) await expect(launch('claude')(command)).rejects.toThrow('APPLY_COMMAND');
    await expect(launch('a" & calc')(COMMAND)).rejects.toThrow('APPLY_COMMAND');
    await expect(launch('claude', 'linux')(COMMAND)).rejects.toThrow('APPLY_WINDOWS_ONLY');
    const missing = windowLauncher({ program: 'claude', directory: tmpdir(), platform: 'win32', check: () => Promise.reject(new Error('CLAUDE_NOT_FOUND')) });
    await expect(missing(COMMAND)).rejects.toThrow('CLAUDE_NOT_FOUND');
  });
});
