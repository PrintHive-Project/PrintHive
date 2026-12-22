#!/usr/bin/env bash
# Richtet das PrintHive-Staging ein. Mehrfach ausführbar, das Geheimnis bleibt erhalten.
# Aufruf: sudo PH_STAGING_URL=https://<server>:<port> bash setup.sh
# Ohne PH_STAGING_URL gilt die zuletzt eingerichtete Adresse.
set -euo pipefail
umask 077

readonly BASE="${PH_BASE:-/srv/printhive-staging}"
readonly DB_ENV="${PH_DB_ENV:-/srv/printhive/credentials/staging.env}"
readonly UNITS="${PH_UNIT_DIR:-/etc/systemd/system}"
readonly ENV_FILE="$BASE/.env"

die() { printf 'FEHLER: %s\n' "$*" >&2; exit 1; }
info() { printf '%s\n' "$*"; }

TMP=""
cleanup() { [[ -z "$TMP" ]] || rm -f -- "$TMP"; }
trap cleanup EXIT

[[ "$(id -u)" -eq 0 ]] || die "Bitte als root ausführen."
for cmd in docker openssl git curl python3 flock systemctl; do
  command -v "$cmd" >/dev/null 2>&1 || die "Befehl '$cmd' fehlt."
done
docker info >/dev/null 2>&1 || die "Docker-Daemon nicht erreichbar."
docker compose version >/dev/null 2>&1 || die "'docker compose' (v2) fehlt."

SRC_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
readonly FILES=(docker-compose.yml nginx.conf deploy.sh printhive-staging.service printhive-staging.timer)
for file in "${FILES[@]}"; do
  [[ -f "$SRC_DIR/$file" ]] || die "$file fehlt neben setup.sh."
done

# Liest einen Wert, ohne die Datei als Skript auszuführen
value_of() { # <datei> <name>
  [[ -f "$1" ]] || return 0
  sed -n "s/^$2=//p" "$1" | head -n 1 | tr -d '\r'
}

url="${PH_STAGING_URL:-$(value_of "$ENV_FILE" PUBLIC_URL)}"
url="${url%/}"
# Das Session-Cookie ist "Secure", ohne HTTPS gibt es keine Anmeldung
[[ "$url" =~ ^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?$ ]] \
  || die "PH_STAGING_URL fehlt oder ist ungültig (erwartet: https://<server>[:<port>])."

database_url="$(value_of "$DB_ENV" DATABASE_URL)"
[[ -n "$database_url" ]] || die "DATABASE_URL fehlt in $DB_ENV (zuerst infra/server/setup.sh)."
# Die Container erreichen die Datenbank über das Docker-Netz, nicht über den Tailscale-Namen
database_url="$(printf '%s' "$database_url" | sed -E 's#@[^@/]+/#@printhive-postgres:5432/#')"
[[ "$database_url" == *@printhive-postgres:5432/* ]] || die "DATABASE_URL in $DB_ENV hat ein unerwartetes Format."

install -d -m 700 "$BASE"

secret="$(value_of "$ENV_FILE" BETTER_AUTH_SECRET)"
[[ -n "$secret" ]] || secret="$(openssl rand -hex 32)"
TMP="$(mktemp "$ENV_FILE.XXXXXX")"
printf 'PUBLIC_URL=%s\nDATABASE_URL=%s\nBETTER_AUTH_SECRET=%s\n' "$url" "$database_url" "$secret" >"$TMP"
chmod 600 "$TMP"
mv -- "$TMP" "$ENV_FILE"
TMP=""
unset secret database_url

install -m 600 "$SRC_DIR/docker-compose.yml" "$BASE/docker-compose.yml"
# Lesbar für den nginx-Benutzer im Container, der Ordner selbst bleibt 700
install -m 644 "$SRC_DIR/nginx.conf" "$BASE/nginx.conf"
install -m 700 "$SRC_DIR/deploy.sh" "$BASE/deploy.sh"
install -m 644 "$SRC_DIR/printhive-staging.service" "$SRC_DIR/printhive-staging.timer" "$UNITS/"
systemctl daemon-reload
systemctl enable --now printhive-staging.timer

port="${url#https://}"
if [[ "$port" == *:* ]]; then port="${port##*:}"; else port=443; fi

info "Eingerichtet in $BASE. Der Timer prüft alle 5 Minuten."
info "Sofort ausrollen (auch nach geänderter Konfiguration): sudo $BASE/deploy.sh --force"
info "Freigabe im Tailnet (vorher mit 'tailscale serve status' prüfen, ob Port $port frei ist):"
info "  sudo tailscale serve --bg --https=$port http://127.0.0.1:18446"
