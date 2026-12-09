# PrintHive - Hinweise für KI-Agents und Coding-Assistenten

Dieses Repository enthält den kompletten Code von PrintHive, einer Web-Plattform für 3D-Druckaufträge (Next.js, Three.js, Express, PostgreSQL, MinIO).

## Architektur auf einen Blick

- **Muster:** Client-Server-Architektur mit Schichten (Eingang, Logik, Daten).
- **Weg einer Anfrage:** Browser -> Nginx (443, einziger offener Port) -> Next.js Web (3000) bzw. Express API (5000) -> PostgreSQL (5432) und MinIO (9000).
- **Mesh-Prüfung:** Modul in der API, läuft in einem Worker Thread. Ziel: 50 MB in höchstens 10 Sekunden. Upload-Limit: 100 MB.
- **Betrieb:** Alle Container laufen per Docker Compose auf einem eigenen Server.
- **Details:** Ports, Verbindungen, Upload-Ablauf und Abweichungen im aktuellen Stand stehen in [docs/architektur/ARCHITECTURE.md](docs/architektur/ARCHITECTURE.md). Diagramm: [docs/architektur/systemarchitektur.png](docs/architektur/systemarchitektur.png).

## Zuerst prüfen: lokale `.env` (vor jeder Aufgabe)

Bevor du irgendeine Aufgabe in diesem Repository bearbeitest, prüfe, ob `PrintHive/.env` existiert und `SMTP_HOST`, `SMTP_USER` und `SMTP_PASS` gesetzt sind. Fehlt die Datei oder ist einer der Werte leer, sag das dem Benutzer **als Erstes**, bevor du mit der eigentlichen Aufgabe anfängst: Jedes Teammitglied muss sich eine eigene `.env` anlegen, sonst kommen keine Bestätigungscodes per Mail an und niemand kann sich registrieren. Verweise auf die Anleitung in [README.md](README.md) (Abschnitt „Pflicht: Eigene `.env` mit E-Mail-Versand (SMTP)“). Danach darfst du mit der Aufgabe weitermachen.

- Lies und zeige dabei niemals den Wert von `SMTP_PASS` oder andere Passwörter an. Prüfe nur, ob die Zeile einen Wert hat.
- Lege die `.env` nicht mit erfundenen Zugangsdaten an und committe sie nie.

## Regeln

1. **Typografie:** Nie typografische Gedankenstriche (En-Dash U+2013, Em-Dash U+2014) verwenden, nur das ASCII-Minus `-`.
2. **Datenmodelle:** Vor dem Anlegen oder Ändern von API-Modellen immer zuerst `packages/shared-types` lesen.
3. **Keine 3D-Binärdateien in Git:** STL, OBJ und G-Code gehören nicht ins Repo, außer kleine Testobjekte in `packages/test-assets/`. Laufzeitdateien liegen in MinIO.
4. **Architektur aktuell halten:** Wer Container, Ports oder Verbindungen ändert, aktualisiert `docs/architektur/ARCHITECTURE.md` und das Diagramm (`docs/architektur/systemarchitektur.drawio` und den PNG-Export) im selben PR.
5. **Dokumentation:** Architektur, Rollen und Sicherheitsvorgaben liegen in `docs/` (`architektur/`, `projekt/`, `richtlinien/`).
