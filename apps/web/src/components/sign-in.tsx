'use client';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { api, useAction } from '@/lib/api';
import { LocaleSwitch } from './shell';
import { Button, Check, ErrorNote, Field, Input, Note } from './ui';

export function SignIn({ needsSetup }: { needsSetup: boolean }) {
  const t = useTranslations('auth');
  const locale = useLocale();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [starter, setStarter] = useState(true);
  const enter = useAction(() => api(needsSetup ? '/auth/setup' : '/auth/login', { method: 'POST', body: needsSetup ? { password, locale, starter } : { password } }));
  const mismatch = needsSetup && repeat !== '' && repeat !== password;

  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-between gap-6">
          <p className="font-display text-xl font-bold">CareerPilot</p>
          <div className="w-32">
            <LocaleSwitch save={false} />
          </div>
        </div>
        <form
          className="space-y-4 rounded-lg border border-line bg-surface p-6"
          onSubmit={(event) => {
            event.preventDefault();
            if (!mismatch) enter.mutate();
          }}
        >
          <h1 className="text-2xl font-semibold">{t(needsSetup ? 'setupTitle' : 'loginTitle')}</h1>
          {needsSetup ? <p className="text-sm text-muted">{t('setupLead')}</p> : null}
          <Field label={t('password')} hint={needsSetup ? t('passwordHint') : undefined}>
            {(id) => <Input id={id} type="password" required autoFocus minLength={needsSetup ? 10 : 1} autoComplete={needsSetup ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} />}
          </Field>
          {needsSetup ? (
            <>
              <Field label={t('repeat')}>{(id) => <Input id={id} type="password" required autoComplete="new-password" aria-invalid={mismatch} value={repeat} onChange={(event) => setRepeat(event.target.value)} />}</Field>
              {mismatch ? <Note tone="bad">{t('mismatch')}</Note> : null}
              <Check checked={starter} onChange={(event) => setStarter(event.target.checked)} label={t('starter')} />
            </>
          ) : null}
          <ErrorNote error={enter.error} />
          <Button type="submit" look="primary" busy={enter.isPending} className="w-full">
            {t(needsSetup ? 'setup' : 'login')}
          </Button>
        </form>
      </div>
    </main>
  );
}
