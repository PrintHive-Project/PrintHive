# PrintHive - Web-Plattform fuer On-Demand 3D-Druck

> **Schulfach**: SWP / PRE | **Klasse**: 3AHWII | **Schuljahr**: 2026/27 | **HTL Spengergasse**  
> **Auftraggeber**: Prof. Bierbamer | **Projektleiter**: Eric Morgenthaler | **Backend & Architektur**: Roger Avdiyskiy

---

## 1. Schnellstart fuer Entwickler

### Voraussetzungen
- **Node.js**: Version 24 LTS (für das eingebaute `node:sqlite` der API)
- **npm**: Version 10+
- **Docker & Docker Compose**: Fuer lokale Datenbank (PostgreSQL) und S3-Speicher (MinIO)

### Installation & Lokaler Start
```bash
# 1. Repository klonen (nach Einladung)
git clone https://github.com/roger-avdiyskiy/printhive.git
cd printhive

# 2. Abhaengigkeiten im gesamten Monorepo installieren
npm install

# 3. Umgebungsvariablen initialisieren (danach SMTP eintragen, siehe unten!)
cp .env.example .env

# 4. Lokale Infrastruktur starten (PostgreSQL, MinIO, Adminer)
npm run docker:up

# 5. Entwicklungs-Server starten
# Frontend (Next.js & Three.js):
npm run dev

# Backend API (Express):
npm run dev:api
```

### Pflicht: Eigene `.env` mit E-Mail-Versand (SMTP)

> **Jedes Teammitglied muss sich seine eigene `.env` anlegen.** Die Datei steht in `.gitignore` und kommt nie ins Repository, weil sie Passwörter enthält. Wer frisch klont, hat also keine `.env`.

Ohne SMTP-Daten verschickt die API keine Bestätigungscodes. Registrieren geht dann nur, indem man den Code aus dem Terminal von `npm run dev:api` abliest (`[Mail] SMTP ist nicht eingerichtet. Bestätigungscode für ...`).

So richtest du es mit Gmail ein:

1. Eigenes Gmail-Konto verwenden, am besten eines nur für das Projekt.
2. Bestätigung in zwei Schritten einschalten: https://myaccount.google.com/security
3. App-Passwort erstellen: https://myaccount.google.com/apppasswords (Name z. B. „PrintHive“). Google zeigt das 16-stellige Passwort **nur einmal** an. Wenn es weg ist, das alte löschen und ein neues erstellen.
4. In der `.env` eintragen (`SMTP_USER` und `MAIL_FROM` müssen dieselbe Adresse sein):
   ```
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=465
   SMTP_SECURE=true
   SMTP_USER=deine.adresse@gmail.com
   SMTP_PASS=<16-stelliges App-Passwort ohne Leerzeichen>
   MAIL_FROM="PrintHive <deine.adresse@gmail.com>"
   ```
5. `npm run dev:api` neu starten. Die Meldung „SMTP ist nicht eingerichtet“ darf danach nicht mehr erscheinen.

Passwörter aus der `.env` nie committen, in Chats posten oder einer KI schicken.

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
3. **Pull Requests (PR)**: Mindestens 1 Review erforderlich (Roger/David fuer Backend, Nicolai/Eric fuer Frontend, Yasin fuer QA).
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
