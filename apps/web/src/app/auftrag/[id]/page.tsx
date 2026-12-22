'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import type { FormEvent } from 'react';
import {
  ORDER_STATUS_LABELS,
  type MeshAnalysisResult,
  type OrderDetailDto,
  type UserDto,
} from '@printhive/shared-types';
import { ErrorText, Loading } from '@/components/Feedback';
import { Shell } from '@/components/Shell';
import { api } from '@/lib/api';
import { formatDate, formatNumber } from '@/lib/format';
import { useAction, useLoad } from '@/lib/hooks';

const ModelViewer = dynamic(() => import('@/components/ModelViewer'), {
  ssr: false,
  loading: () => <p role="status">3D-Ansicht wird geladen ...</p>,
});

function Analysis({ analysis }: { analysis: MeshAnalysisResult }) {
  const { checkStatus, boundingBox: box, volumeCm3, triangleCount, warnings } = analysis;
  const verdict = {
    PASSED: 'Druckbar: ja',
    FAILED: 'Druckbar: nein',
    PENDING: 'Prüfung nicht abgeschlossen',
  }[checkStatus];

  return (
    <section>
      <h2>Prüfergebnis</h2>
      <p>
        <strong>{verdict}</strong>
      </p>
      {warnings.length > 0 && (
        <>
          <h3>{checkStatus === 'PASSED' ? 'Hinweise' : 'Gründe'}</h3>
          <ul>
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </>
      )}
      <dl>
        <dt>Maße</dt>
        <dd>
          {box ? `${[box.x, box.y, box.z].map(formatNumber).join(' x ')} mm` : 'unbekannt'}
        </dd>
        <dt>Volumen</dt>
        <dd>{volumeCm3 === null ? 'unbekannt' : `${formatNumber(volumeCm3)} cm³`}</dd>
        <dt>Dreiecke</dt>
        <dd>{triangleCount === null ? 'unbekannt' : formatNumber(triangleCount)}</dd>
      </dl>
    </section>
  );
}

function SubmitForm({ orderId, onDone }: { orderId: string; onDone: () => void }) {
  const { busy, error, run } = useAction();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? '').trim();
    void run(async () => {
      await api(`/orders/${orderId}/submit`, 'POST', {
        material: text('material'),
        quantity: Number(text('quantity')),
        color: text('color') || undefined,
        note: text('note') || undefined,
      });
      onDone();
    });
  }

  return (
    <section>
      <h2>Auftrag absenden</h2>
      <form className="stack" onSubmit={submit}>
        <label>
          Material
          <select name="material">
            <option>PLA</option>
            <option>PETG</option>
          </select>
        </label>
        <label>
          Menge
          <input name="quantity" type="number" min={1} max={100} defaultValue={1} required />
        </label>
        <label>
          Farbe (optional)
          <input name="color" maxLength={50} />
        </label>
        <label>
          Notiz (optional)
          <textarea name="note" maxLength={1000} rows={3} />
        </label>
        <ErrorText>{error}</ErrorText>
        <button disabled={busy}>Absenden</button>
      </form>
    </section>
  );
}

function Order({ user }: { user: UserDto }) {
  const { id } = useParams<{ id: string }>();
  const { data: order, error, reload } = useLoad<OrderDetailDto>(`/orders/${encodeURIComponent(id)}`);

  if (error) return <ErrorText>{error}</ErrorText>;
  if (!order) return <Loading />;

  const { analysis, settings } = order;
  const ownDraft = order.userId === user.id && order.status === 'DRAFT';

  return (
    <>
      <h1>{order.fileName}</h1>
      <p>
        Status: <strong>{ORDER_STATUS_LABELS[order.status]}</strong>
      </p>
      {order.rejectReason && <p className="error">Ablehnungsgrund: {order.rejectReason}</p>}
      <ModelViewer
        orderId={order.id}
        fileName={order.fileName}
        defectEdges={analysis?.defectEdges ?? []}
      />
      {analysis && <Analysis analysis={analysis} />}
      {ownDraft && analysis?.checkStatus === 'PASSED' && (
        <SubmitForm orderId={order.id} onDone={reload} />
      )}
      {ownDraft && analysis?.checkStatus !== 'PASSED' && (
        <p>
          Dieses Modell kann nicht abgesendet werden. Bitte <Link href="/">lade eine neue Datei hoch</Link>.
        </p>
      )}
      {settings && (
        <section>
          <h2>Einstellungen</h2>
          <dl>
            <dt>Material</dt>
            <dd>{settings.material}</dd>
            <dt>Menge</dt>
            <dd>{settings.quantity}</dd>
            <dt>Farbe</dt>
            <dd>{settings.color ?? '-'}</dd>
            <dt>Notiz</dt>
            <dd>{settings.note ?? '-'}</dd>
          </dl>
        </section>
      )}
      <section>
        <h2>Statusverlauf</h2>
        <ol>
          {order.history.map((entry) => (
            <li key={`${entry.status}-${entry.createdAt}`}>
              {ORDER_STATUS_LABELS[entry.status]} - {formatDate(entry.createdAt)}
              {entry.note && `: ${entry.note}`}
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

export default function OrderPage() {
  return <Shell>{(user) => <Order user={user} />}</Shell>;
}
