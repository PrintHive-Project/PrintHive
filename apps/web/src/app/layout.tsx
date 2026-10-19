import type { Metadata } from 'next';
import React from 'react';

export const metadata: Metadata = {
  title: 'PrintHive - On-Demand 3D-Druck Plattform',
  description: 'Automatische Modellpruefung und Auftragsverwaltung fuer 3D-Druck',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="de">
      <body style={{ margin: 0, fontFamily: 'system-ui, sans-serif' }}>
        {children}
      </body>
    </html>
  );
}
