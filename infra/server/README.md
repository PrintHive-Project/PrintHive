# PrintHive: Team-Datenbank

## Was laeuft

- PostgreSQL 16 (alpine, per Digest fixiert), Container `printhive-postgres`, Compose-Projekt `printhive`
- Eigenes Netz `printhive_net`, Daten im Volume `printhive_pg_data`
- Port nur auf `127.0.0.1:15432`, im Tailnet erreichbar ueber `tailscale serve`
- Alles Weitere unter `/srv/printhive` (nur root)
- Pro Person (`roger`, `david`, `nicolai`, `yasin`, `eric`) eine Rolle `printhive_<name>` mit den Datenbanken `printhive_<name>` und `printhive_<name>_test`; `staging` hat keine `_test`-Datenbank

Andere Container auf dem Server werden nicht angefasst. Die `docker-compose.yml` im Repo-Root ist nur fuer lokale Entwicklung und darf auf diesem Server nicht gestartet werden.

## Einrichten

Voraussetzungen: Debian 13, Docker mit `docker compose` v2, `openssl`, `ss` (iproute2), Tailscale. Die Dateien `setup.sh` und `docker-compose.yml` gemeinsam auf den Server kopieren, dann:

```bash
sudo PH_DB_HOST=<server> bash setup.sh
```

`<server>` ist der Tailscale-Name. Das Skript kann mehrfach laufen und aendert vorhandene Passwoerter und Daten nicht. Ein spaeter geaendertes `PH_DB_HOST` wird in vorhandene Zugangsdateien nicht uebernommen.

Freigabe im Tailnet (macht `setup.sh` nicht selbst):

```bash
sudo tailscale serve --bg --tcp 15432 tcp://127.0.0.1:15432
```

Rueckbau der Freigabe:

```bash
sudo tailscale serve --tcp=15432 off
```

## Zugang fuer eine Person

**Erst einladen, wenn eine Tailscale-Zugriffsregel (ACL bzw. Grant) diesen Personen ausschliesslich Port 15432 auf dem Server erlaubt.** Ohne Regel erreichen sie auch andere Dienste des Servers.

```bash
sudo cat /srv/printhive/credentials/<name>.env
```

Den Inhalt nur per Direktnachricht an genau diese Person weitergeben. Nie ins Repo, nie in Gruppenchats, Issues oder Pull Requests. Die Person traegt die Zeilen in ihre lokale `.env` ein.

## Rueckbau ohne Datenverlust

```bash
sudo tailscale serve --tcp=15432 off
cd /srv/printhive && sudo docker compose down
```

Das Volume `printhive_pg_data` und `/srv/printhive` bleiben erhalten. **Nie `down -v` und nie `docker volume prune -a` verwenden**, solange die Daten gebraucht werden. Erneuter Start: `setup.sh` noch einmal ausfuehren.

`/srv/printhive/secrets` gehoert zum Volume: ohne die Passwortdatei bricht `setup.sh` bei vorhandenem Volume ab.

## Grenzen

- Kein Backup eingerichtet. Sichern zum Beispiel mit `pg_dumpall` aus dem Container.
- Updates: Der Image-Digest steht in `/srv/printhive/.env`. Fuer ein neueres 16er-Patch nach einem Backup die Zeile `PG_IMAGE=` entfernen und `setup.sh` erneut ausfuehren.
- Keine TLS-Verschluesselung durch PostgreSQL. Unterwegs verschluesselt nur Tailscale.
- Docker vor Version 28 kann an `127.0.0.1` gebundene Ports fuer Rechner im selben LAN-Segment erreichbar machen. Die Anmeldung verlangt trotzdem ein Passwort.
