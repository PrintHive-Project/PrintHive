'use client';

import type { ReactNode } from 'react';
import type { UserDto, UserRole } from '@printhive/shared-types';
import { useLoad } from '@/lib/hooks';
import { ErrorText, Loading } from './Feedback';
import { Header } from './Header';

interface ShellProps {
  roles?: UserRole[];
  children: (user: UserDto) => ReactNode;
}

// Rahmen aller Seiten mit Anmeldung. Die Rollenprüfung hier ist nur Komfort, die API entscheidet.
export function Shell({ roles, children }: ShellProps) {
  const { data: user, error } = useLoad<UserDto>('/me');

  return (
    <>
      <Header user={user} />
      <main>
        <ErrorText>{error}</ErrorText>
        {!user && !error && <Loading />}
        {user &&
          (roles && !roles.includes(user.role) ? (
            <ErrorText>Dafür fehlt dir die Berechtigung.</ErrorText>
          ) : (
            children(user)
          ))}
      </main>
    </>
  );
}
