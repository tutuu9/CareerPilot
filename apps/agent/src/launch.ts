import { AppError } from '@careerpilot/services';
import { spawn } from 'node:child_process';
import { childEnv } from './claude-cli.js';

export type Launch = (command: string) => Promise<void>;

/** What cmd.exe would read as its own syntax is refused, not escaped. */
const SAFE_COMMAND = /^\/apply [\p{L}\p{N} =.,_-]+$/u;
const SAFE_PROGRAM = /^[^"%&|<>^!\r\n]+$/;

export interface LaunchOptions {
  program: string;
  /** The project folder: the /apply skill and the private files are there. */
  directory: string;
  /** Fails when Claude Code cannot start. The window itself would only flash. */
  check: () => Promise<unknown>;
  platform?: NodeJS.Platform;
}

/**
 * Opens Claude Code in a visible window with the /apply command already given.
 * It runs with the owner's own permission settings, and the owner answers there.
 */
export function windowLauncher({ program, directory, check, platform = process.platform }: LaunchOptions): Launch {
  return async (command) => {
    if (platform !== 'win32') throw new AppError('APPLY_WINDOWS_ONLY', 409);
    if (!SAFE_COMMAND.test(command) || !SAFE_PROGRAM.test(program)) throw new AppError('APPLY_COMMAND');
    await check();
    await new Promise<void>((resolve, reject) => {
      const child = spawn('cmd.exe', ['/d', '/s', '/c', `"start "CareerPilot" cmd.exe /d /s /c ""${program}" --chrome "${command}"""`], {
        cwd: directory,
        env: childEnv({}),
        windowsHide: true,
        windowsVerbatimArguments: true,
        stdio: 'ignore',
        timeout: 20_000,
      });
      child.once('error', () => reject(new AppError('CLAUDE_NOT_FOUND')));
      child.once('close', (code) => (code === 0 ? resolve() : reject(new AppError('CLAUDE_NOT_FOUND'))));
    });
  };
}
