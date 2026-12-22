'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { FormEvent } from 'react';
import { ORDER_STATUS_LABELS, type OrderDto } from '@printhive/shared-types';
import { ErrorText, Loading } from '@/components/Feedback';
import { Shell } from '@/components/Shell';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useAction, useLoad } from '@/lib/hooks';

// Die API prüft beides selbst, hier spart es nur den Upload
const MAX_BYTES = 100 * 1024 * 1024;

function Upload() {
  const router = useRouter();
  const { busy, error, setError, run } = useAction();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = data.get('file');
    if (!(file instanceof File) || !/\.(stl|obj)$/i.test(file.name)) {
      setError('Nur STL- und OBJ-Dateien sind erlaubt.');
      return;
    }
    if (file.size > MAX_BYTES) {
      setError('Die Datei ist zu groß (höchstens 100 MB).');
      return;
    }
    void run(async () => {
      const order = await api<OrderDto>('/orders/upload', 'POST', data);
      router.push(`/auftrag/${order.id}`);
    });
  }

  return (
    <form className="stack" onSubmit={submit}>
      <label>
        3D-Modell (STL oder OBJ, höchstens 100 MB)
        <input name="file" type="file" accept=".stl,.obj" required />
      </label>
      <ErrorText>{error}</ErrorText>
      <button disabled={busy}>{busy ? 'Wird hochgeladen und geprüft ...' : 'Hochladen'}</button>
    </form>
  );
}

function MyOrders() {
  const { data: orders, error } = useLoad<OrderDto[]>('/orders');

  if (error) return <ErrorText>{error}</ErrorText>;
  if (!orders) return <Loading />;
  if (orders.length === 0) return <p>Noch keine Aufträge.</p>;
  return (
    <ul className="list">
      {orders.map((order) => (
        <li key={order.id}>
          <Link href={`/auftrag/${order.id}`}>{order.fileName}</Link>
          <div>
            {ORDER_STATUS_LABELS[order.status]} - {formatDate(order.createdAt)}
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function HomePage() {
  return (
    <Shell>
      {() => (
        <>
          <h1>Modell hochladen</h1>
          <Upload />
          <h2>Meine Aufträge</h2>
          <MyOrders />
        </>
      )}
    </Shell>
  );
}
