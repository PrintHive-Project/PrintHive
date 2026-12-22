import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'PrintHive - On-Demand 3D-Druck Plattform',
  description: 'Automatische Modellprüfung und Auftragsverwaltung für 3D-Druck',
  icons: { icon: 'data:,' }, // noch kein Favicon, sonst 404 in der Konsole
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="de">
      <body>{children}</body>
    </html>
  );
}
