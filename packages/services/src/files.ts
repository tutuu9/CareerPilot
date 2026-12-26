import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { AppError, notFound, type Ctx } from './context.js';

export const MAX_FILE_BYTES = 8_000_000;
export type PrivateFolder = 'cv' | 'tables' | 'inbox';

const EXTENSIONS: Record<PrivateFolder, readonly string[]> = { cv: ['.pdf', '.docx'], tables: ['.xlsx', '.csv'], inbox: ['.json'] };

/** Read-only access to the folder where the owner keeps personal files. */
export class PrivateFiles {
  constructor(private readonly ctx: Ctx) {}

  async list(folder: PrivateFolder) {
    const directory = join(this.ctx.config.PRIVATE_DIR, folder);
    const names = await readdir(directory).catch(() => [] as string[]);
    const files = await Promise.all(
      names
        .filter((name) => EXTENSIONS[folder].includes(extname(name).toLowerCase()) && !name.startsWith('.') && !name.startsWith('~$'))
        .map(async (name) => {
          const info = await stat(join(directory, name));
          return info.isFile() ? [{ name, size: info.size, modifiedAt: info.mtime }] : [];
        }),
    );
    return files.flat().sort((a, b) => b.modifiedAt.getTime() - a.modifiedAt.getTime());
  }

  /** Each folder in private/cv that holds exactly one PDF is a CV to choose from, for example IT or Shop. */
  async cvSets(): Promise<Array<{ name: string; file: string; modifiedAt: Date }>> {
    const directory = join(this.ctx.config.PRIVATE_DIR, 'cv');
    const folders = await readdir(directory, { withFileTypes: true }).catch(() => []);
    const sets = await Promise.all(
      folders
        /* The name becomes part of a command line, so letters, digits, - and _ only. */
        .filter((folder) => folder.isDirectory() && /^[\p{L}\p{N}_-]{1,40}$/u.test(folder.name))
        .map(async (folder) => {
          const pdfs = (await readdir(join(directory, folder.name))).filter((name) => extname(name).toLowerCase() === '.pdf');
          if (pdfs.length !== 1) return [];
          const { mtime } = await stat(join(directory, folder.name, pdfs[0]!));
          return [{ name: folder.name, file: pdfs[0]!, modifiedAt: mtime }];
        }),
    );
    return sets.flat().sort((a, b) => a.name.localeCompare(b.name));
  }

  async read(folder: PrivateFolder, name: string): Promise<Buffer> {
    /* The name must come from the list above, so no path can lead outside the folder. */
    const file = (await this.list(folder)).find((entry) => entry.name === basename(name));
    if (!file) throw notFound();
    if (file.size > MAX_FILE_BYTES) throw new AppError('FILE_TOO_LARGE', 413);
    return readFile(join(this.ctx.config.PRIVATE_DIR, folder, file.name));
  }
}

export type FileKind = 'pdf' | 'zip' | 'text';

/** Trusts the content, not the name: a .pdf that is not a PDF is refused. */
export function sniff(buffer: Buffer): FileKind {
  if (buffer.length > MAX_FILE_BYTES) throw new AppError('FILE_TOO_LARGE', 413);
  if (buffer.length === 0) throw new AppError('FILE_EMPTY');
  if (buffer.subarray(0, 1024).includes('%PDF-')) return 'pdf';
  if (buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) return 'zip';
  if (buffer.subarray(0, 8000).includes(0)) throw new AppError('FILE_TYPE');
  return 'text';
}

const MAX_UNPACKED_BYTES = 120_000_000;

/** Adds up the sizes the archive declares, so a small file cannot unpack into gigabytes. */
export function assertZipSize(buffer: Buffer): void {
  const signature = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
  let total = 0;
  for (let at = buffer.indexOf(signature); at >= 0 && at + 46 <= buffer.length; at = buffer.indexOf(signature, at + 4)) {
    total += buffer.readUInt32LE(at + 24);
    if (total > MAX_UNPACKED_BYTES) throw new AppError('FILE_TOO_LARGE', 413);
  }
}
