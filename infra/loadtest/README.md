# Lasttest für die API

Prüft die API unter Last in einer Wegwerf-Umgebung (Compose-Projekt `printhive-loadtest`): eigenes internes Netz, keine veröffentlichten Ports, Daten nur im RAM, höchstens 4 Kerne und 4 GB. Andere Container werden nur beobachtet.

## Auf dem Server

Repo-Stand in einen neuen, leeren Ordner kopieren (git ist dort nicht nötig), dann:

```bash
bash infra/loadtest/run.sh
```

Ohne sudo (Benutzer in der Gruppe `docker`). Das Skript baut das Bild, migriert, startet DB und API, lässt `load.mjs` laufen und räumt immer auf (`down -v --remove-orphans`). Exit-Code: 0 bestanden, 1 nicht bestanden oder Fehler, 2 Not-Aus.

**Start nur, wenn:** 08:00 bis 22:00 Serverzeit, mindestens 6 GB RAM verfügbar, höchstens 500 MB Swap belegt, mindestens 20 GB frei auf `/`, Load unter 4.

**Not-Aus (Prüfung alle 5 s):** Load über 8 für 30 s, verfügbarer RAM unter 4 GB, Swap über 500 MB, unter 20 GB frei, oder ein anderer Container wird `unhealthy`, startet neu oder stoppt.

Das Bauen des Bildes ist nicht auf Kerne oder RAM begrenzt. Die Überwachung läuft dabei schon mit.

**Ergebnisse** in `infra/loadtest/results/<Zeit>/`: `lasttest.txt` (Tabellen), `ergebnisse.jsonl` (eine Zeile je Szenario), `server.csv` und `server.txt` (Load, RAM, Swap, Platte), `stats.csv` (`docker stats` der eigenen Container, auch für den Speicherverlauf der API), `andere-*.txt` (übrige Container), `api-zustand.txt`, `container.log`, `build.log`, bei Not-Aus `abbruch.txt`.

**Falls doch etwas liegen bleibt** (z. B. nach `kill -9`):

```bash
cd /tmp && docker compose -p printhive-loadtest down -v --remove-orphans
docker image rm printhive-loadtest-api:latest   # optional, das gebaute Bild bleibt sonst liegen
```

## Szenarien

Optionen gehen an `load.mjs` durch, z. B. `bash infra/loadtest/run.sh --scenarios=smoke,klasse --klasse-s=30`.

| Name | Inhalt |
| :--- | :--- |
| `smoke` | ein ganzer Durchlauf, bei Fehler Abbruch |
| `klasse` | 30 Benutzer gleichzeitig, 60 s (`--klasse-s`) |
| `login` | 100 Anmeldungen auf einmal, dabei `/health` messen |
| `lesen` | 50, 100, 200 Leser bei 10.000 Aufträgen, je 20 s (`--lesen-s`) |
| `upload` | 50-MB-STL mit 1, 2, 5, 15 gleichzeitig (`--upload-stages`) |
| `spitze` | 300 Anfragen auf einmal, `/health` innerhalb von 5 s normal |
| `grob` | 10 s langsame Clients, abgebrochene Uploads, kaputte Dateien |

Bestanden: keine unerwarteten Antworten (5xx nur als 503 `BUSY`/`STORAGE_FULL`), p95 Lesen mit 100 Benutzern unter 500 ms, 50 MB allein unter 10 s. 429 wird getrennt gezählt. Not-Aus im Skript: über 20 % Fehler in 10 s oder länger als 8 Minuten (`--max-s`).

## Speicher

API: 2560 MB. Im Upload-`tmpfs` (1 GB) liegen höchstens 15 x 50 MB = 750 MB, `load.mjs` löscht die Dateien zwischen den Stufen. Lokal gemessen (Windows, ohne Container) brauchte der API-Prozess höchstens rund 570 MB. DB 768 MB (Daten 512 MB `tmpfs`), Lastgenerator 512 MB.

## Lokal ohne Docker

API mit `TRUST_PROXY=1` starten, dann:

```bash
DATABASE_URL=<Test-DB der API> node infra/loadtest/load.mjs --base=http://127.0.0.1:<Port> --upload-dir=<UPLOAD_DIR der API>
```

Nur gegen eine Wegwerf-Datenbank: Der Test legt Benutzer an, macht einen davon zum Betreiber und schreibt 10.000 Aufträge.
