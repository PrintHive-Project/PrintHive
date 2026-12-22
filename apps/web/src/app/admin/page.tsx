'use client';

import { useState, type FormEvent } from 'react';
import type { AdminUserDto, Page, UserRole } from '@printhive/shared-types';
import { ErrorText, Loading } from '@/components/Feedback';
import { Pager } from '@/components/Pager';
import { Shell } from '@/components/Shell';
import { api } from '@/lib/api';
import { useAction, useLoad } from '@/lib/hooks';

const ROLE_LABELS: Record<UserRole, string> = {
  customer: 'Kunde',
  operator: 'Betreiber',
  admin: 'Admin',
};

interface RowProps {
  user: AdminUserDto;
  self: boolean;
  onChanged: () => void;
}

function UserRow({ user, self, onChanged }: RowProps) {
  const { busy, error, run } = useAction();
  const [role, setRole] = useState<UserRole>(user.role);
  const [reason, setReason] = useState('');

  const update = (changes: { role?: UserRole; banned?: boolean; banReason?: string }) =>
    run(async () => {
      try {
        await api(`/admin/users/${encodeURIComponent(user.id)}`, 'PATCH', changes);
        setReason('');
      } finally {
        onChanged();
      }
    });

  return (
    <li>
      <strong>{user.name}</strong> ({user.email})
      <div>
        {ROLE_LABELS[user.role]}
        {user.banned && ` - gesperrt${user.banReason ? `: ${user.banReason}` : ''}`}
        {self && ' - dein Konto'}
      </div>
      {!self && (
        <>
          <div className="row">
            <label>
              Rolle
              <select value={role} onChange={(event) => setRole(event.target.value as UserRole)}>
                {Object.entries(ROLE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="secondary"
              disabled={busy || role === user.role}
              onClick={() => update({ role })}
            >
              Rolle speichern
            </button>
          </div>
          <div className="row">
            {!user.banned && (
              <label>
                Sperrgrund (optional)
                <input value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
              </label>
            )}
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() =>
                update(
                  user.banned
                    ? { banned: false }
                    : { banned: true, banReason: reason.trim() || undefined }
                )
              }
            >
              {user.banned ? 'Entsperren' : 'Sperren'}
            </button>
          </div>
        </>
      )}
      <ErrorText>{error}</ErrorText>
    </li>
  );
}

function Users({ ownId }: { ownId: string }) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const query = new URLSearchParams({ page: String(page), ...(search && { search }) });
  const { data, error, reload } = useLoad<Page<AdminUserDto>>(`/admin/users?${query}`);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearch(String(new FormData(event.currentTarget).get('search') ?? '').trim());
    setPage(1);
    reload();
  }

  return (
    <>
      <h1>Benutzer verwalten</h1>
      <form className="stack" onSubmit={submit} role="search">
        <label>
          Name oder E-Mail
          <input name="search" type="search" maxLength={100} />
        </label>
        <button>Suchen</button>
      </form>
      <ErrorText>{error}</ErrorText>
      {!data && !error && <Loading />}
      {data && (
        <>
          {data.items.length === 0 && <p>Niemand gefunden.</p>}
          <ul className="list">
            {data.items.map((user) => (
              <UserRow key={user.id} user={user} self={user.id === ownId} onChanged={reload} />
            ))}
          </ul>
          <Pager page={data} onChange={setPage} />
        </>
      )}
    </>
  );
}

export default function AdminPage() {
  return <Shell roles={['admin']}>{(user) => <Users ownId={user.id} />}</Shell>;
}
