# PrintHive - System- & Softwarearchitektur

## Monorepo-Struktur
Das Projekt ist als npm-Monorepo aufgebaut:
- `apps/web`: Frontend (Next.js 14 App Router, Three.js, React Three Fiber, Tailwind CSS).
- `apps/api`: Backend REST-API (Node.js, Express, TypeScript, pg-Client fuer PostgreSQL, AWS S3 SDK fuer MinIO).
- `packages/shared-types`: Gemeinsame Typdefinitionen und Datenvertraege (User, Order, BoundingBox, MeshAnalysisResult).
- `packages/test-assets`: Versionierte, kleine Kalibrierobjekte (< 500 KB) fuer Unit- und Integrationstests.

## Datenfluss beim Datei-Upload
```text
[Browser / User] 
       │ 1. Datei auswaehlen (z. B. test.stl)
       ▼
[Next.js Web-App] 
       │ 2. POST /api/v1/orders/upload (Multipart FormData)
       ▼
[Express Backend API (Roger)]
       ├── 3. Pruefung File-Header & Groessenlimit (max. 100 MB)
       ├── 4. Speicherung in MinIO S3-Bucket (printhive-raw-models)
       ├── 5. Uebergabe an 3D-Geometrie-Parser (David)
       │         └── Berechnung: Vertices, Facets, Volumen, BoundingBox
       ├── 6. Speicherung der Metadaten in PostgreSQL (printhive_db)
       └── 7. Rueckgabe von Order-ID & Status an Frontend
       ▼
[Three.js 3D-Viewport (Nicolai)]
       └── Laedt das gerenderte Modell und visualisiert Fehlerstellen
```

## Persistenz & Speicher
- **Relational (PostgreSQL 16)**: Benutzer, Rollen, Auftraege, Statusverlauf, Abrechnungsdaten.
- **Object Storage (MinIO S3)**: 3D-Originaldateien (STL, OBJ), generierte PNG-Thumbnails, G-Code-Dateien.
