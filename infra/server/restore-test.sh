#!/usr/bin/env bash
# Spielt eine Sicherung in einen Wegwerf-Container ein und zaehlt die Tabellen.
# Aufruf: sudo ./restore-test.sh [datei.sql.gz]   (ohne Datei: die neueste)
set -euo pipefail
umask 077

readonly SOURCE=printhive-postgres
readonly DEST="${BACKUP_DIR:-/srv/printhive/backups}"
readonly PATTERN='printhive_????-??-??_??????.sql.gz'
readonly NAME="printhive-restore-test-$$"

die() { printf 'FEHLER: %s\n' "$*" >&2; exit 1; }

[[ "$(id -u)" -eq 0 ]] || die "Bitte als root ausfuehren."

file="${1:-}"
if [[ -z "$file" ]]; then
  file="$(find "$DEST" -maxdepth 1 -type f -name "$PATTERN" | sort | tail -n 1)"
fi
[[ -n "$file" && -f "$file" ]] || die "Keine Sicherung gefunden."
gzip -t "$file" || die "Sicherung ist beschaedigt."

# Gleiches Image wie die echte Datenbank. Sie selbst wird nur abgefragt, nie veraendert.
image="$(docker inspect -f '{{.Config.Image}}' "$SOURCE")"

cleanup() { docker rm -f -v "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

# Ohne Netz, Daten nur im Arbeitsspeicher, "trust" gilt nur in diesem Container.
docker run -d --rm --name "$NAME" --network none \
  --memory 512m --memory-swap 512m --pids-limit 200 \
  --security-opt no-new-privileges \
  --tmpfs /var/lib/postgresql/data:size=320m \
  -e POSTGRES_USER=restore_test -e POSTGRES_DB=postgres \
  -e POSTGRES_HOST_AUTH_METHOD=trust \
  "$image" -c shared_buffers=32MB -c max_wal_size=64MB -c min_wal_size=32MB -c fsync=off \
  >/dev/null

# Ueber TCP pruefen: der temporaere Server waehrend initdb hoert nur auf dem Socket.
tries=0
until docker exec "$NAME" pg_isready -h 127.0.0.1 -q -U restore_test; do
  ((tries < 60)) || die "Wegwerf-Datenbank startet nicht."
  sleep 1
  tries=$((tries + 1))
done

# Fehlertexte koennen Daten enthalten, deshalb nur die Zeilennummer ausgeben.
if ! errors="$(gzip -dc "$file" | docker exec -i "$NAME" \
  psql -X -q -v ON_ERROR_STOP=1 -U restore_test -d postgres 2>&1 >/dev/null)"; then
  line="$(grep -o -m1 'stdin>:[0-9]*' <<<"$errors" | grep -o '[0-9]*$' || true)"
  die "Einspielen fehlgeschlagen (Zeile ${line:-unbekannt})."
fi

query() { # <datenbank> <sql>
  docker exec "$NAME" psql -X -q -t -A -v ON_ERROR_STOP=1 -U restore_test -d "$1" -c "$2"
}

databases="$(query postgres \
  "SELECT datname FROM pg_database WHERE NOT datistemplate AND datname <> 'postgres' ORDER BY 1")"
[[ -n "$databases" ]] || die "Keine Datenbank in der Sicherung."

printf 'Datenbank|Tabellen\n'
while IFS= read -r db; do
  count="$(query "$db" "SELECT count(*) FROM information_schema.tables
    WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')")"
  printf '%s|%s\n' "$db" "$count"
done <<<"$databases"
