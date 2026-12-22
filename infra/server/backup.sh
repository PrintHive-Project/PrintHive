#!/usr/bin/env bash
# Sichert die Team-Datenbank mit pg_dumpall. Taeglich ueber printhive-backup.timer.
# Optional: SECOND_TARGET=<Ordner auf einem anderen Laufwerk> fuer eine zweite Kopie.
set -euo pipefail
umask 077

readonly CONTAINER=printhive-postgres
readonly DEST="${BACKUP_DIR:-/srv/printhive/backups}"
readonly SECOND="${SECOND_TARGET:-}"
readonly KEEP_DAYS=14
readonly PATTERN='printhive_????-??-??_??????.sql.gz'
readonly WAIT_SECONDS="${WAIT_SECONDS:-120}"

# <4> und <3> erscheinen im Journal als Warnung und Fehler.
info() { printf '%s\n' "$*"; }
warn() { printf '<4>WARNUNG: %s\n' "$*" >&2; }
die() { printf '<3>FEHLER: %s\n' "$*" >&2; exit 1; }

TMP=""
cleanup() { [[ -z "$TMP" ]] || rm -f -- "$TMP"; }
trap cleanup EXIT

# Loescht eigene Sicherungen ab KEEP_DAYS Tagen, nie die gerade erstellte.
prune() { # <ordner> <behalten>
  find "$1" -maxdepth 1 -type f -name "$PATTERN" ! -name "$2" \
    -mtime "+$((KEEP_DAYS - 1))" -delete
}

[[ "$(id -u)" -eq 0 ]] || die "Bitte als root ausfuehren."

mkdir -p "$DEST"
chmod 700 "$DEST"
exec 9>"$DEST/.lock"
if ! flock -n 9; then
  info "Es laeuft schon eine Sicherung, nichts zu tun."
  exit 0
fi
rm -f -- "$DEST"/printhive_*.sql.gz.tmp

# Nach dem Einschalten des Servers braucht der Container etwas Zeit.
waited=0
until docker exec "$CONTAINER" pg_isready -h 127.0.0.1 -q; do
  ((waited < WAIT_SECONDS)) || die "Datenbank nicht erreichbar."
  sleep 5
  waited=$((waited + 5))
done

name="printhive_$(date +%F_%H%M%S).sql.gz"
TMP="$DEST/$name.tmp"

# Das Passwort liest die Shell im Container, es steht nie in Argumenten auf dem Host.
# shellcheck disable=SC2016  # Expansion soll erst im Container passieren.
docker exec "$CONTAINER" sh -c \
  'PGPASSWORD="$(cat /run/secrets/pg_admin_password)" exec pg_dumpall -w -U "$POSTGRES_USER"' \
  | gzip >"$TMP" || die "pg_dumpall fehlgeschlagen."

gzip -t "$TMP" || die "Sicherung ist beschaedigt."
ending="$(gzip -dc "$TMP" | tail -n 20)"
[[ "$ending" == *"PostgreSQL database cluster dump complete"* ]] \
  || die "Sicherung ist leer oder unvollstaendig."

mv -- "$TMP" "$DEST/$name"
TMP=""
info "Gesichert: $DEST/$name ($(stat -c %s "$DEST/$name") Bytes)"
prune "$DEST" "$name"

# --- Zweite Kopie ------------------------------------------------------------
[[ -n "$SECOND" ]] || exit 0
[[ "$SECOND" == /* ]] || die "SECOND_TARGET muss ein absoluter Pfad sein."

# Nur kopieren, wenn das Ziel auf einem eigenen, eingehaengten Laufwerk liegt.
# Sonst landete die Kopie unbemerkt auf der Systemplatte.
probe="$SECOND"
while [[ ! -e "$probe" ]]; do probe="$(dirname -- "$probe")"; done
target_mount="$(findmnt -n -o TARGET --target "$probe" || true)"
source_mount="$(findmnt -n -o TARGET --target "$DEST" || true)"
if [[ -z "$target_mount" || "$target_mount" == / || "$target_mount" == "$source_mount" ]]; then
  warn "Zweites Laufwerk ist nicht eingehaengt, KEINE zweite Kopie."
  exit 0
fi

mkdir -p "$SECOND" || die "Ordner fuer die zweite Kopie nicht anlegbar."
rm -f -- "$SECOND"/printhive_*.sql.gz.tmp
TMP="$SECOND/$name.tmp"
cp -- "$DEST/$name" "$TMP" || die "Zweite Kopie fehlgeschlagen."
cmp -s -- "$DEST/$name" "$TMP" || die "Zweite Kopie weicht ab."
mv -- "$TMP" "$SECOND/$name"
TMP=""
info "Zweite Kopie: $SECOND/$name"
prune "$SECOND" "$name"
