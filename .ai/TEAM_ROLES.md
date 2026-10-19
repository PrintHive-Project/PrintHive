# PrintHive - Teamrollen & Zustaendigkeiten

## Rollen- und Code-Verteilung (5 Teammitglieder)

### 1. Eric Morgenthaler (Projektleiter)
- **Hauptaufgaben**: Gesamtleitung, Organisation, Koordination, Release-Planung.
- **Git-Rechte**: Co-Admin / Maintainer (identische Rechte wie Roger fuer Organisation und Board).
- **Primaerer Arbeitsbereich**: Project-Board, Releases, Issue-Triage, Meilenstein-Abstimmungen mit Betreuer.

### 2. Roger Avdiyskiy (Backend, Datenbank & Infrastruktur)
- **Hauptaufgaben**: Server-Infrastruktur, Express REST-API, PostgreSQL-Schema, MinIO-Integration, Docker.
- **Git-Rechte**: Primary Owner & Super-Admin (Repo-Besitzer, Server-Administrator).
- **Primaerer Arbeitsbereich**: `apps/api/`, `docker-compose.yml`, `packages/shared-types/`, Server-Berechtigungen.

### 3. Nicolai Djambazov-Bichler (Frontend & 3D-Viewer)
- **Hauptaufgaben**: Benutzeroberflaeche (Next.js), Three.js Canvas-Integration, interaktive Modell-Interaktion.
- **Git-Rechte**: Write / Member (Feature-Branches & PRs).
- **Primaerer Arbeitsbereich**: `apps/web/`.

### 4. David Kovats (3D-Pipeline & Slicing)
- **Hauptaufgaben**: STL/OBJ-Geometriepruefung (Wasserdichtigkeit, Normalen), Preiskalkulation, Schichtberechnung.
- **Git-Rechte**: Write / Member (Feature-Branches & PRs).
- **Primaerer Arbeitsbereich**: `apps/api/src/services/mesh/`, mathematische Algorithmen.

### 5. Yasin Sadeqi (Qualitaetssicherung & Testing)
- **Hauptaufgaben**: Test-Suiten (Jest/Vitest), CI-Workflows, Code-Review-Begleitung, Fehlertracking.
- **Git-Rechte**: Write / Member (Feature-Branches & PRs).
- **Primaerer Arbeitsbereich**: `apps/api/tests/`, `apps/web/tests/`, `.github/workflows/`.

### Auftraggeber & Betreuer
- **Prof. Bierbamer**: Read-Only / Gast-Einsicht im privaten Repository.
