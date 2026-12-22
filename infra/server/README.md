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

## Sicherung

Taeglich um 22:10 schreibt `backup.sh` ein gepacktes `pg_dumpall` nach `/srv/printhive/backups` (nur root) und behaelt 14 Tage. War der Server aus, wird der Lauf nach dem Einschalten nachgeholt. Die Dateien enthalten alle Daten und die Passwort-Hashes der Rollen: nicht weitergeben. Nicht mitgesichert sind `/srv/printhive/.env`, `secrets/` und `credentials/`.

### Einrichten

`backup.sh`, `restore-test.sh`, `printhive-backup.service` und `printhive-backup.timer` auf den Server kopieren, dann im selben Ordner:

```bash
sudo install -d -o root -g root -m 700 /srv/printhive/backups
sudo install -o root -g root -m 700 backup.sh restore-test.sh /srv/printhive/
sudo install -o root -g root -m 644 printhive-backup.service printhive-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now printhive-backup.timer
```

Empfohlen ist eine zweite Kopie auf einem anderen Laufwerk unter `/mnt`:

```bash
echo 'SECOND_TARGET=/mnt/<laufwerk>/printhive-backups' | sudo tee /etc/default/printhive-backup
```

Den Ordner nicht dorthin legen, wo Container ihn einhaengen, eine Freigabe ihn zeigt oder ein anderes Skript Besitzer aendert. Ist das Laufwerk nicht eingehaengt, bleibt es bei der ersten Kopie und im Journal steht eine Warnung. Fuer ein Ziel ausserhalb von `/mnt` braucht der Dienst zusaetzlich `ReadWritePaths=` (`sudo systemctl edit printhive-backup`).

### Pruefen

```bash
sudo systemctl start printhive-backup.service
sudo journalctl -u printhive-backup.service -n 20 --no-pager
sudo /srv/printhive/restore-test.sh
systemctl list-timers printhive-backup.timer
```

`restore-test.sh` spielt die neueste Sicherung in einen Wegwerf-Container ohne Netz ein und zeigt je Datenbank die Zahl der Tabellen. Er braucht kurz bis zu 512 MB Arbeitsspeicher; waechst die Datenbank ueber etwa 200 MB, muessen die Grenzen im Skript angehoben werden. Ab und zu und nach jedem PostgreSQL-Update ausfuehren.

### Eine Datenbank zurueckspielen

Zuerst in eine neue Datenbank, die vorhandene bleibt unangetastet. Beispiel fuer `printhive_roger`:

```bash
DB=printhive_roger
FILE=/srv/printhive/backups/printhive_<datum>.sql.gz
adm() { sudo docker exec -i printhive-postgres sh -c 'PGPASSWORD="$(cat /run/secrets/pg_admin_password)" exec psql -X -q -v ON_ERROR_STOP=1 -U printhive_admin "$@"' sh "$@"; }

adm -d postgres -c "CREATE DATABASE ${DB}_neu OWNER $DB"
adm -d postgres -c "REVOKE ALL ON DATABASE ${DB}_neu FROM PUBLIC"
sudo zcat "$FILE" \
  | awk -v db="$DB" '$0 == "\\connect " db {f=1; next} f && /^-- PostgreSQL database dump complete/ {exit} f' \
  | adm -d "${DB}_neu"
```

Inhalt pruefen. Erst dann tauschen (die App vorher stoppen, offene Verbindungen verhindern das Umbenennen):

```bash
adm -d postgres -c "ALTER DATABASE $DB RENAME TO ${DB}_alt"
adm -d postgres -c "ALTER DATABASE ${DB}_neu RENAME TO $DB"
```

Zurueck geht es mit denselben Befehlen in umgekehrter Richtung. `${DB}_alt` erst loeschen, wenn alles stimmt.

### Abschalten

```bash
sudo systemctl disable --now printhive-backup.timer
sudo rm /etc/systemd/system/printhive-backup.service /etc/systemd/system/printhive-backup.timer
sudo systemctl daemon-reload
```

Die vorhandenen Sicherungen bleiben liegen.

## Grenzen

- Die Sicherung (siehe oben) ersetzt keine Kopie ausser Haus.
- Updates: Der Image-Digest steht in `/srv/printhive/.env`. Fuer ein neueres 16er-Patch nach einem Backup die Zeile `PG_IMAGE=` entfernen und `setup.sh` erneut ausfuehren.
- Keine TLS-Verschluesselung durch PostgreSQL. Unterwegs verschluesselt nur Tailscale.
- Docker vor Version 28 kann an `127.0.0.1` gebundene Ports fuer Rechner im selben LAN-Segment erreichbar machen. Die Anmeldung verlangt trotzdem ein Passwort.
