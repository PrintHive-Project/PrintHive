# PrintHive: Staging

## Zweck

Das Team öffnet den Stand von `main` im Browser über Tailscale. Alle 5 Minuten prüft der Server, ob `main` neu und die CI ("Lint, Typecheck & Test") für genau diesen Commit grün ist. Dann baut er die Bilder, migriert die Datenbank `printhive_staging` und startet neu. Staging ist zum Ausprobieren da, nicht für echte Kundendaten.

| Teil | Aufgabe | Netze |
| :--- | :--- | :--- |
| `gateway` (nginx) | `/api/` zur API, sonst zum Web, Port nur `127.0.0.1:18446` | `public`, `front` |
| `api` | Express-API, Uploads im Volume `printhive_staging_uploads` | `front`, `db` |
| `web` | Next.js | `front` |

`front` und `db` sind intern: API und Web haben keinen Weg nach außen, das Web erreicht die Datenbank nicht. An `printhive_staging_db` hängt `deploy.sh` den vorhandenen Container `printhive-postgres` an, ohne Neustart.

## Einrichten

Voraussetzungen: die Team-Datenbank aus [`infra/server`](../server/README.md), `sudo apt install git curl python3 openssl`, Docker mit Compose v2 und BuildKit, Tailscale mit eingeschaltetem HTTPS (Admin-Konsole, "DNS", "HTTPS Certificates").

Diesen Ordner auf den Server kopieren, dann darin:

```bash
sudo PH_STAGING_URL=https://<server>:<port> bash setup.sh
sudo tailscale serve status                                   # ist <port> noch frei?
sudo tailscale serve --bg --https=<port> http://127.0.0.1:18446
sudo /srv/printhive-staging/deploy.sh --force                 # erster Stand, nur 08:00 bis 22:00
```

`<server>` ist der volle Tailscale-Name. Ohne HTTPS funktioniert die Anmeldung nicht. `setup.sh` kann mehrfach laufen, `BETTER_AUTH_SECRET` bleibt erhalten.

**Änderungen an diesem Ordner** kommen nie von allein auf den Server, sonst könnte jeder mit Merge-Recht Ordner des Servers einbinden. Ordner neu kopieren, `bash setup.sh`, dann `deploy.sh --force`. Weicht eine Datei im Repo ab, steht eine Warnung im Journal.

## Zugang fürs Team

Jede Person braucht Tailscale und eine Freigabe auf diesen Server. **Erst einladen, wenn eine Zugriffsregel (ACL bzw. Grant) nur diesen HTTPS-Port erlaubt.** Wer die Seite erreicht, kann sich selbst als Kunde registrieren.

## Konto zum Admin machen

Zuerst im Browser registrieren, dann:

```bash
cd /srv/printhive-staging
sudo docker compose --env-file .env --env-file image.env exec api node dist/scripts/userRole.js <email> admin
```

Weitere Rollen: `operator`, `customer`.

## Prüfen

```bash
curl -fsS http://127.0.0.1:18446/api/v1/health
sudo docker ps --filter label=com.docker.compose.project=printhive-staging
systemctl list-timers printhive-staging.timer
sudo cat /srv/printhive-staging/state/current     # ausgerollter Commit
```

## Protokoll

```bash
sudo journalctl -u printhive-staging.service -n 100 --no-pager
cd /srv/printhive-staging && sudo docker compose --env-file .env --env-file image.env logs --tail 100 api
```

Von Hand gestartete Läufe von `deploy.sh` schreiben ins Terminal, nicht ins Journal.

## Wenn etwas schiefgeht

- Bau, Migration oder Start schlagen fehl: Der alte Stand läuft weiter bzw. wird wieder gestartet. Der Commit wird gemerkt und nicht erneut versucht. Nach Behebung der Ursache: `sudo /srv/printhive-staging/deploy.sh --force`.
- Eine eingespielte Migration wird **nicht** zurückgenommen. Vor jeder neuen Migration läuft `/srv/printhive/backup.sh`, falls vorhanden.
- Zwischen 22:00 und 08:00 wird nicht gebaut.
- Aufgehoben werden nur die Bilder des laufenden und des vorherigen Stands. Den Build-Cache verwaltet Docker selbst, `prune` läuft nie.

## Abschalten

```bash
sudo systemctl disable --now printhive-staging.timer
sudo tailscale serve --https=<port> off
cd /srv/printhive-staging && sudo docker compose --env-file .env --env-file image.env stop
```

Wieder an: `sudo systemctl enable --now printhive-staging.timer`, die Freigabe neu setzen und `deploy.sh --force`.

## Rückbau ohne Datenverlust

Nach dem Abschalten:

```bash
cd /srv/printhive-staging && sudo docker compose --env-file .env --env-file image.env down
sudo docker network disconnect printhive_staging_db printhive-postgres
sudo docker network rm printhive_staging_db
sudo rm /etc/systemd/system/printhive-staging.service /etc/systemd/system/printhive-staging.timer
sudo systemctl daemon-reload
```

Datenbank, Volume `printhive_staging_uploads` und `/srv/printhive-staging` (mit dem Geheimnis) bleiben. **Nie `down -v` verwenden.**

## Grenzen

- Wer auf `main` mergt, bestimmt Code und Dockerfiles: Der läuft im Staging mit Zugriff auf `printhive_staging`, und `RUN`-Schritte beim Bau haben Netzzugang.
- Der Server wird nachts abgeschaltet, Staging ist dann nicht erreichbar.
