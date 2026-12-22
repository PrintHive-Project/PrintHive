# PrintHive - Systemarchitektur

> **Stand:** 09.12.2026 (PRE404-Übung, Team PrintHive, überarbeitet nach Feedback: ohne Kannziele und Nutzer-Box)
> **Status:** Zielbild. Was im aktuellen Code noch anders läuft, steht unter [Abweichungen im aktuellen Stand](#abweichungen-im-aktuellen-stand).

![Systemarchitektur PrintHive](systemarchitektur.png)

Bearbeitbare Quelle: [systemarchitektur.drawio](systemarchitektur.drawio) (öffnen mit [app.diagrams.net](https://app.diagrams.net), danach als PNG mit gleichem Namen exportieren).

## Überblick

PrintHive ist eine Web-Plattform für 3D-Druckaufträge. Kunden laden ein 3D-Modell hoch, sehen es sofort im Browser und bekommen wenige Sekunden später das Prüfergebnis.

- **Architekturmuster:** Client-Server-Architektur mit Schichten (Eingang, Logik, Daten). Das deckt alle Abläufe ab und bleibt für ein Team mit fünf Personen gut wartbar.
- **Verworfen:** Microservices, SOA, eventgesteuerte Architektur und P2P. Für fünf Personen und einen Server bringen sie mehr Betriebsaufwand als Nutzen.
- **Betrieb:** Alle Container laufen per Docker Compose auf einem eigenen Server. Jedes Teammitglied hat lokal dieselbe Umgebung.

## Schichten und Komponenten

| Schicht | Komponente | Technik | Container | Port (intern) | Aufgabe |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Client | Browser-Client | Next.js 16, React, Three.js (react-three-fiber) | - | - | Oberfläche für Kunde, Betreiber und Admin. STL-Vorschau sofort lokal (STLLoader) |
| Eingang | Nginx | Reverse Proxy | ja | 443 | Einziger Eingang von außen, HTTPS, verteilt Anfragen an die Container |
| Logik | Next.js Web | `apps/web` | ja | 3000 | Liefert die Seiten an den Browser aus |
| Logik | Express API | `apps/api`, Node.js 24, TypeScript | ja | 5000 | Login und Benutzer, Modell-Upload, Mesh-Prüfung, Aufträge und Status, Download-Links |
| Logik | Mesh-Prüfung | Modul in der API, Node `worker_threads` | - | - | Prüft, ob das Modell dicht ist und in den Drucker passt |
| Daten | PostgreSQL 16 | `printhive_db` | ja | 5432 | Benutzer, Rollen, Aufträge, Statusverlauf, Prüfergebnisse (als JSON) |
| Daten | MinIO | S3-kompatibler Object Storage | ja | 9000 | 3D-Originaldateien, Thumbnails, G-Code, befristete Download-Links |

## Verbindungen (Ports und Protokolle)

Jede Verbindung ist ein Pfeilpaar aus Anfrage und Antwort.

| Nr. | Von | Nach | Port | Protokoll | Zweck |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | Browser | Nginx | 443 | HTTPS / REST (JSON) | Alle Anfragen von außen |
| 2 | Nginx | Next.js Web | 3000 | HTTP | Seiten ausliefern |
| 3 | Nginx | Express API | 5000 | HTTP / REST (JSON) | API-Aufrufe (`/api/v1/...`) |
| 4 | Express API | PostgreSQL | 5432 | SQL (pg-Client) | Daten lesen und schreiben |
| 5 | Express API | MinIO | 9000 | S3 (AWS S3 SDK) | 3D-Dateien speichern und lesen |
| 6 | Nginx | MinIO | 9000 | HTTP, signierter Link | Download für Betreiber über befristeten Link |

**Netz-Regel:** Nach außen ist nur Port 443 offen. Alle anderen Verbindungen laufen im internen Docker-Netz.

## Ablauf beim Datei-Upload

1. Der Kunde wählt eine Datei (z. B. `test.stl`). Der Browser zeigt sie sofort lokal an (Three.js, STLLoader).
2. Der Browser sendet `POST /api/v1/orders/upload` (Multipart FormData) über Nginx (443) an die API (5000).
3. Die API prüft Datei-Header und Größenlimit (**max. 100 MB**).
4. Die API speichert die Originaldatei in MinIO (Bucket `printhive-raw-models`).
5. Die Mesh-Prüfung läuft in einem Worker Thread, damit die API für andere Nutzer frei bleibt. Sie berechnet Vertices, Facets, Volumen und BoundingBox und prüft, ob das Modell dicht ist und in den Drucker passt. **Leistungsziel:** 50 MB in höchstens 10 Sekunden.
6. Die API speichert Metadaten und Prüfergebnis (JSON) in PostgreSQL.
7. Die API gibt Auftrags-ID, Status und Prüfergebnis zurück. Der Browser zeigt das Ergebnis am 3D-Modell an.

## Routen der API

| Methode und Pfad | Anmeldung | Zweck |
| :--- | :--- | :--- |
| `GET /api/v1/health` | nein | API und Datenbank erreichbar |
| `/api/v1/auth/*` | teils | Nur Registrieren, Anmelden, Abmelden, Sitzungen, Name und Passwort ändern (Better-Auth), alles andere 404 |
| `GET /api/v1/me` | ja | eigener Benutzer |
| `POST /api/v1/orders/upload` | ja | STL oder OBJ hochladen, prüfen, Entwurf anlegen |
| `GET /api/v1/orders` | ja | eigene Aufträge (neueste zuerst, höchstens 100) |
| `GET /api/v1/orders/:id` | ja | ein Auftrag mit Statusverlauf (eigene; Betreiber und Admin auch fremde außer Entwürfe) |
| `POST /api/v1/orders/:id/submit` | Eigentümer | Entwurf mit bestandener Prüfung absenden (Material, Menge, Farbe, Notiz) |
| `PATCH /api/v1/orders/:id/status` | Betreiber, Admin | Statuswechsel nach `ORDER_STATUS_TRANSITIONS` (shared-types), Ablehnen nur mit Grund |
| `GET /api/v1/operator/orders` | Betreiber, Admin | alle Aufträge außer Entwürfe (`status`, `page`), älteste zuerst, 50 pro Seite |
| `GET /api/v1/admin/users` | Admin | Benutzer suchen (`search`, `page`), 50 pro Seite |
| `PATCH /api/v1/admin/users/:id` | Admin | Rolle ändern, sperren, entsperren (nie das eigene Konto; eigene Route statt Better-Auth-Admin-Plugin, ohne Impersonate) |
| `GET /api/v1/orders/:id/download` | ja | Download-Link, 5 Minuten gültig (Eigentümer; Betreiber und Admin außer fremde Entwürfe) |
| `GET /api/v1/files/:key` | signierter Link | Datei ausliefern, nur beim Speicher im Dateisystem |

## Legende zum Diagramm

- **Großer Rahmen:** logische Grenze (eigener Server, Browser-Client)
- **Box mit Docker-Logo:** eigener Docker-Container
- **Pfeilpaar:** Anfrage (Hinpfeil) und Antwort (Rückpfeil), beschriftet mit Port und Protokoll
- **Gelbe Säule:** Nginx als einziger Eingang von außen, nur Port 443 (HTTPS) ist offen, alles andere läuft im internen Docker-Netz

## Begründung je Service

- **Browser-Client (Next.js, React, Three.js):** Läuft in jedem aktuellen Browser, also ohne Installation. Next.js bringt Routing und Build fertig mit, und Three.js zeigt das STL-Modell sofort an, noch während der Server prüft.
- **Nginx (Reverse Proxy):** Es gibt nur einen offenen Port (443), und HTTPS wird an einer einzigen Stelle eingerichtet.
- **Next.js Web (Container):** Weil er vom Backend getrennt ist, lassen sich Oberfläche und Logik unabhängig voneinander starten und testen.
- **Express API (Container):** Wie das Frontend in TypeScript geschrieben, also teilen beide dieselben Datentypen (`packages/shared-types`). Express ist schlank und schnell gelernt.
- **Mesh-Prüfung (Worker Thread):** Die rechenintensive Prüfung blockiert die API nicht für andere Nutzer.
- **Login (Better-Auth, Drizzle):** Fertige Bibliothek statt Eigenbau (E07). Sitzungen und Passwort-Hashes liegen über Drizzle in PostgreSQL, der Browser bekommt nur ein HttpOnly-Cookie.
- **PostgreSQL:** Tabellen mit klaren Beziehungen, Prüfergebnisse direkt als JSON, kostenlos.
- **MinIO:** Speichert die 3D-Dateien so wie ein Ordner am Server, nur mit befristeten Download-Links. Große Dateien bleiben aus der Datenbank draußen, und es kostet nichts.
- **Eigener Server mit Docker Compose** (API-Bild: `apps/api/Dockerfile`, Lasttest: `infra/loadtest`)**:** Startet alles mit einem einzigen Befehl und verursacht keine laufenden Kosten.

## Monorepo-Struktur

Das Projekt ist als npm-Monorepo aufgebaut:

- `apps/web`: Frontend (Next.js 16 App Router, Three.js, React Three Fiber, Tailwind CSS)
- `apps/api`: Backend REST-API (Node.js, Express, TypeScript, Better-Auth, Drizzle ORM für PostgreSQL, AWS S3 SDK für MinIO)
- `packages/shared-types`: gemeinsame Typdefinitionen und Datenverträge (User, Order, BoundingBox, MeshAnalysisResult)
- `packages/test-assets`: kleine, versionierte Kalibrierobjekte (< 500 KB) für Unit- und Integrationstests

## Abweichungen im aktuellen Stand

Stand 03.12.2026. Diese Punkte weichen vom Zielbild ab und werden schrittweise angeglichen:

- `docker-compose.yml` startet nur `postgres`, `minio` und `adminer`. Container für Nginx, Next.js Web und Express API fehlen noch. Web und API laufen lokal per `npm run dev` bzw. `npm run dev:api`.
- PostgreSQL (5432), MinIO (9000, Konsole 9001) und Adminer (8080) sind auf den Host gemappt, aber nur an `127.0.0.1`. Im Zielbild ist nur 443 offen. Adminer und die Konsole sind nur für die Entwicklung gedacht.
- Staging (`infra/staging`, seit 22.12.2026) hat eigene Container: nginx-Gateway (nur `127.0.0.1:18446`, HTTPS über `tailscale serve`), Web und API in internen Netzen, Datenbank `printhive_staging`, Uploads im Dateisystem (kein MinIO). Das Diagramm zeigt weiter das Zielbild.
- Der erste Frontend-Prototyp liegt noch im Ordner `Frontend/` und nicht in `apps/web`.
- Die API speichert Uploads standardmäßig im Dateisystem (E10), mit `STORAGE_DRIVER=s3` im S3-Speicher. Sie prüft die Datei, bevor sie gespeichert wird.
- MinIO ist eingestellt (`minio/minio` archiviert, Images entfernt). Stattdessen läuft der gepflegte Fork `pgsty/silo` (früher `pgsty/minio`) mit fester Version. Die API nutzt nur das S3-Protokoll.
- Uploads werden abgelehnt, wenn der Datenträger weniger als `MIN_FREE_DISK_GB` frei hat (507 `STORAGE_FULL`) oder schon 10 Prüfungen warten (503 `BUSY`).
- Die Wandstärke wird nur als Hinweis an einer Stichprobe geprüft (höchstens 2000 Dreiecke, 2 s), nie als Fehler gewertet.

## Pflege dieser Datei

Wer Container, Ports oder Verbindungen ändert, aktualisiert diese Datei und das Diagramm (`systemarchitektur.drawio` und den PNG-Export) im selben PR.
