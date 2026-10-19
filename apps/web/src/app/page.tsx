import React from 'react';

export default function HomePage() {
  return (
    <main style={{ padding: '3rem', maxWidth: '1000px', margin: '0 auto', color: '#1E293B' }}>
      <header style={{ borderBottom: '2px solid #2563EB', paddingBottom: '1.5rem', marginBottom: '2rem' }}>
        <h1 style={{ color: '#2563EB', fontSize: '2.5rem', margin: 0 }}>
          PrintHive
        </h1>
        <p style={{ color: '#64748B', fontSize: '1.2rem', marginTop: '0.5rem' }}>
          Web-Plattform fuer On-Demand 3D-Druck - Schuljahr 2026/27 (3AHWII)
        </p>
      </header>

      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.5rem' }}>
        <div style={{ padding: '1.5rem', border: '1px solid #E2E8F0', borderRadius: '8px', background: '#F8FAFC' }}>
          <h2 style={{ color: '#2563EB', marginTop: 0 }}>3D-Viewer (Three.js)</h2>
          <p style={{ color: '#475569' }}>
            Interaktiver STL- und OBJ-Viewer im Browser. Echtzeit-Rendering mit Drehen, Zoomen und Schichtanalyse.
          </p>
        </div>

        <div style={{ padding: '1.5rem', border: '1px solid #E2E8F0', borderRadius: '8px', background: '#F8FAFC' }}>
          <h2 style={{ color: '#F59E0B', marginTop: 0 }}>Geometrie-Pruefung</h2>
          <p style={{ color: '#475569' }}>
            Automatische Validierung auf Wasserdichtigkeit, Wandstaerken und Druckbarkeit vor dem Druckauftrag.
          </p>
        </div>

        <div style={{ padding: '1.5rem', border: '1px solid #E2E8F0', borderRadius: '8px', background: '#F8FAFC' }}>
          <h2 style={{ color: '#2563EB', marginTop: 0 }}>Auftragsverwaltung</h2>
          <p style={{ color: '#475569' }}>
            Transparentes Tracking von Druckstatus, Materialverbrauch und Fertigstellungsterminen.
          </p>
        </div>
      </section>
    </main>
  );
}
