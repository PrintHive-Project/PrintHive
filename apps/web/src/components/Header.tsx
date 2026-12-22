'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { UserDto } from '@printhive/shared-types';
import { signOut } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { ErrorText } from './Feedback';

export function Header({ user }: { user?: UserDto }) {
  const router = useRouter();
  const { busy, error, run } = useAction();

  const leave = () =>
    run(async () => {
      await signOut();
      router.replace('/login');
    });

  return (
    <>
      <header>
        <Link href="/" className="brand">
          PrintHive
        </Link>
        {user && (
          <nav aria-label="Hauptmenü">
            {user.role !== 'customer' && <Link href="/betreiber">Betreiber</Link>}
            {user.role === 'admin' && <Link href="/admin">Admin</Link>}
            <span className="username">{user.name}</span>
            <button type="button" className="secondary" disabled={busy} onClick={leave}>
              Abmelden
            </button>
          </nav>
        )}
      </header>
      <p className="hint">Walking Skeleton: Die Funktionen sind echt, die Gestaltung folgt.</p>
      <ErrorText>{error}</ErrorText>
    </>
  );
}
