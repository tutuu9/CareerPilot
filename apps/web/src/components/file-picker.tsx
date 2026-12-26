'use client';
import { Upload } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useRef } from 'react';
import type { PrivateFile } from '@/lib/types';
import { Button } from './ui';

/** A file from the computer, or one already lying in the private folder. */
export function FilePicker({ accept, folder, files, busy, onPick }: { accept: string; folder: string; files: PrivateFile[]; busy: boolean; onPick: (source: File | string) => void }) {
  const t = useTranslations('files');
  const format = useFormatter();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-4">
      <input
        ref={input}
        type="file"
        accept={accept}
        aria-label={t('choose')}
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onPick(file);
          event.target.value = '';
        }}
      />
      <Button icon={Upload} look="primary" busy={busy} onClick={() => input.current?.click()}>{t('choose')}</Button>
      <div>
        <p className="text-sm text-muted">{t('folder', { folder })}</p>
        {files.length > 0 ? (
          <ul className="mt-2 space-y-1">
            {files.map((file) => (
              <li key={file.name} className="flex flex-wrap items-center gap-2 text-sm">
                <Button small disabled={busy} onClick={() => onPick(file.name)}>{t('use')}</Button>
                <span className="min-w-0 break-all">{file.name}</span>
                <span className="text-muted">{t('size', { size: format.number(Math.max(1, Math.round(file.size / 1024))) })}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
