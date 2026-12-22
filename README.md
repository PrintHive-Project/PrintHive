# PrintHive - Web-Plattform fuer On-Demand 3D-Druck

> **Schulfach**: SWP / PRE | **Klasse**: 3AHWII | **Schuljahr**: 2026/27 | **HTL Spengergasse**  
> **Auftraggeber**: Prof. Bierbamer | **Projektleiter**: Eric Morgenthaler | **Backend & Architektur**: Roger Avdiyskiy

---

## 1. Schnellstart fuer Entwickler

### Voraussetzungen
- **Node.js**: Version 24 LTS (siehe `.nvmrc`)
- **npm**: Version 10+
- **Docker & Docker Compose**: Fuer lokale Datenbank (PostgreSQL) und S3-Speicher (MinIO)

### Installation & Lokaler Start
```bash
# 1. Repository klonen (nach Einladung)
git clone https://github.com/PrintHive-Project/PrintHive.git
cd PrintHive

# 2. Abhaengigkeiten im gesamten Monorepo installieren
npm install

# 3. Umgebungsvariablen initialisieren
cp .env.example .env

# 4. Lokale Infrastruktur starten (PostgreSQL, MinIO, Adminer)
npm run docker:up

# 5. Gemeinsame Typen bauen (einmalig und nach Typ-Änderungen)
npm run build -w packages/shared-types

# 6. Entwicklungs-Server starten
# Frontend (Next.js 16 & Three.js):
npm run dev

# Backend API (Express):
npm run dev:api
```

---

## Backend lokal starten

Die API liest die `.env` im Repo-Root. `DATABASE_URL` und `BETTER_AUTH_SECRET` sind immer Pflicht, sonst startet weder die API noch die Migration.

| Variable | Pflicht | Standard | Bedeutung |
| :--- | :--- | :--- | :--- |
| `DATABASE_URL` | ja | - | z. B. `postgres://BENUTZER:PASSWORT@localhost:5432/printhive_db` |
| `BETTER_AUTH_SECRET` | ja | - | zufällige Zeichenfolge, mindestens 32 Zeichen: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `PORT` | nein | `5000` | Port der API |
| `API_URL` | in production | `http://localhost:<PORT>` | öffentliche Adresse der API (ohne Pfad) |
| `WEB_ORIGIN` | in production | `http://localhost:3000` | erlaubte Frontend-Adressen, kommagetrennt |
| `TRUST_PROXY` | nein | `0` | Anzahl der Proxys davor (hinter Nginx: `1`, sonst teilen sich alle ein Rate-Limit) |
| `UPLOAD_DIR` | nein | `storage/` im Repo | Ablage der hochgeladenen Dateien |
| `MAX_UPLOAD_MB` | nein | `100` | größte erlaubte Datei |
| `MIN_FREE_DISK_GB` | nein | `5` | freie Reserve auf dem Datenträger von `UPLOAD_DIR`; darunter werden Uploads mit 507 `STORAGE_FULL` abgelehnt (`0` = aus) |
| `BUILD_VOLUME_MM` | nein | `220x220x250` | Bauraum des Druckers |
| `STORAGE_DRIVER` | nein | `filesystem` | Speicher für Uploads: `filesystem` oder `s3` |
| `S3_ENDPOINT` | bei `s3` | - | Adresse des S3-Speichers, z. B. `http://localhost:9000` |
| `S3_ACCESS_KEY` | bei `s3` | - | Zugangsschlüssel |
| `S3_SECRET_KEY` | bei `s3` | - | geheimer Schlüssel |
| `S3_REGION` | nein | `eu-central-1` | Region |
| `S3_BUCKET_MODELS` | nein | `printhive-raw-models` | Bucket für Modelle, wird beim Start angelegt |
| `S3_PUBLIC_ENDPOINT` | nein | wie `S3_ENDPOINT` | Adresse, die der Browser in Download-Links sieht |

```bash
npm install
npm run docker:up                          # PostgreSQL starten
npm run build -w packages/shared-types
npm run db:migrate -w apps/api             # Tabellen anlegen bzw. aktualisieren
npm run dev:api
```

**Grenzen beim Upload:** Ist die Plattenreserve unterschritten, antwortet die API mit 507 `STORAGE_FULL`. Warten schon 10 Modelle auf die Prüfung, kommt 503 `BUSY` mit `Retry-After`. Beim Start entfernt die API Temp-Dateien unter `UPLOAD_DIR/tmp`, die älter als eine Stunde sind.

**Erster Admin:** Es gibt kein Standard-Konto. Zuerst normal registrieren, dann mit Zugriff auf Server bzw. Datenbank die Rolle setzen (`customer`, `operator` oder `admin`):

```bash
npm run user:role -w apps/api -- name@example.com admin
```

**S3-Speicher:** Für `STORAGE_DRIVER=s3` startet `npm run docker:up` auch den S3-Server. Die S3-Tests laufen nur, wenn `TEST_S3_ENDPOINT` gesetzt ist (dazu `TEST_S3_ACCESS_KEY` und `TEST_S3_SECRET_KEY`), in der CI immer.

**Tests:** Sie brauchen eine eigene Datenbank, deren Name auf `_test` endet, weil sie alle Tabellen leeren. `TEST_DATABASE_URL` in der Shell setzen, dann `npm run test -w apps/api`.

**Hinweise fürs Frontend:**
- Login und Registrierung liegen unter `/api/v1/auth/...` (`sign-up/email`, `sign-in/email`, `sign-out`, `get-session`, `update-user`, `change-password`, `list-sessions`, `revoke-other-sessions`, alle anderen Better-Auth-Routen sind gesperrt und liefern 404) und antworten im Better-Auth-Format (bei Fehlern `{ code, message }`), nicht als `ApiResponse`. Ausnahme sind Fehler, die schon vorher entstehen (z. B. Rate-Limit, fremde Herkunft).
- Der Name braucht bei der Registrierung und beim Ändern 1 bis 100 Zeichen (400 `INVALID_NAME`). Ein Passwortwechsel beendet alle anderen Sitzungen.
- Alle anderen Routen antworten als `ApiResponse<T>`.
- `fetch` immer mit `credentials: 'include'`, sonst fehlt das Session-Cookie.
- Clients ohne Browser (curl, Skripte) müssen bei schreibenden Anfragen den Header `Origin` mit einer erlaubten Adresse mitsenden.

---

**Staging:** Jeder Stand von `main` mit grüner CI läuft automatisch auf dem Team-Server, erreichbar über Tailscale. Einrichten und Betrieb: [infra/staging/README.md](infra/staging/README.md).

---

## 2. Ports & Lokale Dienste

| Dienst | URL / Port | Beschreibung | Standard-Zugangsdaten |
| :--- | :--- | :--- | :--- |
| **Frontend Web** | `http://localhost:3000` | Next.js Benutzeroberflaeche & 3D-Viewer | - |
| **Backend API** | `http://localhost:5000` | Express REST-API (`/api/v1/health`) | - |
| **PostgreSQL DB** | `localhost:5432` | Relationale Datenbank `printhive_db` | User: `printhive_user` / PW: `printhive_dev_password` |
| **MinIO Console** | `http://localhost:9001` | S3 Web-Interface fuer 3D-Uploads | User: `minio_admin` / PW: `minio_dev_password` |
| **Adminer** | `http://localhost:8080` | Datenbank-Verwaltung im Webbrowser | System: `PostgreSQL` / Server: `postgres` |

---

## 3. Teamrollen & Zustaendigkeiten

- **Eric Morgenthaler**: Projektleiter (Gesamtleitung, Organisation, Release-Freigabe, Co-Admin)
- **Roger Avdiyskiy**: Backend & Infrastruktur (REST-API, PostgreSQL, MinIO, Server-Admin & Owner)
- **Nicolai Djambazov-Bichler**: Frontend & 3D-Viewer (Next.js, Three.js STL-Rendering)
- **David Kovats**: 3D-Pipeline & Slicing (Mesh-Validierung, Volumenberechnung, Preiskalkulation)
- **Yasin Sadeqi**: Qualitaetssicherung & Testing (Jest/Vitest, CI/CD, Bug-Tracking)

---

## 4. Git-Regeln & Branch-Workflow
1. **Niemals direkt auf `main` pushen**: Der `main`-Branch ist geschuetzt.
2. **Feature-Branches erstellen**: `git checkout -b feat/<kuerzel>-<beschreibung>`
3. **Pull Requests (PR)**: Keine Pflicht-Freigabe durch eine zweite Person. Roger entscheidet und merged, die CI muss grün sein ([E02](docs/entscheidungen/README.md)).
4. **Keine 3D-Binaerdateien (> 1 MB) in Git**: Testmodelle gehoeren ausschliesslich in `packages/test-assets/`. Echte Uploads laufen ueber den MinIO-Speicher oder Rogers Server.
5. **Strikte Typografie**: Ausschließlich Standard-ASCII-Minus `-` verwenden.

---

## 5. Systemarchitektur

![Systemarchitektur PrintHive](docs/architektur/systemarchitektur.png)

Client-Server-Architektur mit Schichten: Browser -> Nginx (443) -> Next.js Web (3000) und Express API (5000) -> PostgreSQL (5432) und MinIO (9000). Details, Ports und Upload-Ablauf: [docs/architektur/ARCHITECTURE.md](docs/architektur/ARCHITECTURE.md). Regeln für KI-Agents: [AGENTS.md](AGENTS.md).

---

## 6. Projektdokumentation
Alle technischen Spezifikationen, Architekturdiagramme und Sicherheitsrichtlinien befinden sich im Ordner:
-> **[docs/](docs/)**
