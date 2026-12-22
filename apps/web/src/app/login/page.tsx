'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { ErrorText } from '@/components/Feedback';
import { Header } from '@/components/Header';
import { signIn, signUp } from '@/lib/api';
import { useAction } from '@/lib/hooks';

export default function LoginPage() {
  const router = useRouter();
  const [register, setRegister] = useState(false);
  const { busy, error, setError, run } = useAction();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? '');
    void run(async () => {
      if (register) await signUp(field('name'), field('email'), field('password'));
      else await signIn(field('email'), field('password'));
      router.replace('/');
    });
  }

  return (
    <>
      <Header />
      <main>
        <h1>{register ? 'Registrieren' : 'Anmelden'}</h1>
        <form className="stack" method="post" onSubmit={submit}>
          {register && (
            <label>
              Name
              <input name="name" autoComplete="name" maxLength={100} required />
            </label>
          )}
          <label>
            E-Mail
            <input name="email" type="email" autoComplete="email" required />
          </label>
          <label>
            {register ? 'Passwort (mindestens 8 Zeichen)' : 'Passwort'}
            <input
              name="password"
              type="password"
              autoComplete={register ? 'new-password' : 'current-password'}
              required
            />
          </label>
          <ErrorText>{error}</ErrorText>
          <button disabled={busy}>{register ? 'Konto anlegen' : 'Anmelden'}</button>
        </form>
        <p>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setRegister(!register);
              setError('');
            }}
          >
            {register ? 'Schon ein Konto? Anmelden' : 'Neu hier? Registrieren'}
          </button>
        </p>
      </main>
    </>
  );
}
