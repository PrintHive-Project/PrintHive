'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import {
  ORDER_STATUS_LABELS,
  ORDER_STATUS_TRANSITIONS,
  type DownloadLinkDto,
  type OperatorOrderDto,
  type OrderStatus,
  type Page,
} from '@printhive/shared-types';
import { ErrorText, Loading } from '@/components/Feedback';
import { Pager } from '@/components/Pager';
import { Shell } from '@/components/Shell';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useAction, useLoad } from '@/lib/hooks';

// Beschriftung nach Zielstatus; welche Knöpfe es gibt, sagt ORDER_STATUS_TRANSITIONS
const ACTION_LABELS: Partial<Record<OrderStatus, string>> = {
  PRINTING: 'Annehmen',
  REJECTED: 'Ablehnen',
  DONE: 'Fertig',
  ARCHIVED: 'Archivieren',
};

function OrderRow({ order, onChanged }: { order: OperatorOrderDto; onChanged: () => void }) {
  const { busy, error, run } = useAction();
  const [rejecting, setRejecting] = useState(false);

  const change = (status: OrderStatus, reason?: string) =>
    run(async () => {
      try {
        await api(`/orders/${order.id}/status`, 'PATCH', { status, reason });
        setRejecting(false);
      } finally {
        // auch bei Konflikten den echten Stand zeigen
        onChanged();
      }
    });

  // Link erst beim Klick holen, er gilt nur 5 Minuten
  const download = () =>
    run(async () => {
      const { url } = await api<DownloadLinkDto>(`/orders/${order.id}/download`);
      window.location.assign(url);
    });

  function reject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
    if (reason) void change('REJECTED', reason);
  }

  return (
    <li>
      <Link href={`/auftrag/${order.id}`}>{order.fileName}</Link>
      <div>
        {ORDER_STATUS_LABELS[order.status]} - {formatDate(order.createdAt)}
      </div>
      <div>
        Kunde: {order.customer.name} ({order.customer.email})
      </div>
      {order.settings && (
        <div>
          {order.settings.quantity} x {order.settings.material}
          {order.settings.color && `, ${order.settings.color}`}
          {order.settings.note && ` - ${order.settings.note}`}
        </div>
      )}
      <div className="row">
        <button type="button" className="secondary" disabled={busy} onClick={download}>
          Datei herunterladen
        </button>
        {ORDER_STATUS_TRANSITIONS[order.status].map((status) => (
          <button
            key={status}
            type="button"
            disabled={busy}
            aria-expanded={status === 'REJECTED' ? rejecting : undefined}
            className={status === 'REJECTED' ? 'secondary' : undefined}
            onClick={() => (status === 'REJECTED' ? setRejecting(!rejecting) : void change(status))}
          >
            {ACTION_LABELS[status] ?? ORDER_STATUS_LABELS[status]}
          </button>
        ))}
      </div>
      {rejecting && order.status === 'SUBMITTED' && (
        <form className="stack" onSubmit={reject}>
          <label>
            Ablehnungsgrund
            <textarea name="reason" maxLength={1000} rows={2} required autoFocus />
          </label>
          <button disabled={busy}>Ablehnung bestätigen</button>
        </form>
      )}
      <ErrorText>{error}</ErrorText>
    </li>
  );
}

function OperatorOrders() {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const query = new URLSearchParams({ page: String(page), ...(status && { status }) });
  const { data, error, reload } = useLoad<Page<OperatorOrderDto>>(`/operator/orders?${query}`);

  return (
    <>
      <h1>Aufträge bearbeiten</h1>
      <form className="stack">
        <label>
          Status
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="">Alle ohne Archiv</option>
            {Object.entries(ORDER_STATUS_LABELS)
              .filter(([value]) => value !== 'DRAFT')
              .map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
          </select>
        </label>
      </form>
      <ErrorText>{error}</ErrorText>
      {!data && !error && <Loading />}
      {data && (
        <>
          {data.items.length === 0 && <p>Keine Aufträge.</p>}
          <ul className="list">
            {data.items.map((order) => (
              <OrderRow key={order.id} order={order} onChanged={reload} />
            ))}
          </ul>
          <Pager page={data} onChange={setPage} />
        </>
      )}
    </>
  );
}

export default function OperatorPage() {
  return <Shell roles={['operator', 'admin']}>{() => <OperatorOrders />}</Shell>;
}
