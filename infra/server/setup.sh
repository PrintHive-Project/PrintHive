#!/usr/bin/env bash
# Richtet PostgreSQL 16 fuer das PrintHive-Team ein. Mehrfach ausfuehrbar:
# vorhandene Passwoerter, Rollen und Daten werden nicht veraendert.
# Aufruf: sudo PH_DB_HOST=<server> ./setup.sh
set -euo pipefail
umask 077

readonly BASE=/srv/printhive
readonly SECRET="$BASE/secrets/pg_admin_password"
readonly CREDS="$BASE/credentials"
readonly ENV_FILE="$BASE/.env"
readonly PROJECT=printhive
readonly CONTAINER=printhive-postgres
readonly VOLUME=printhive_pg_data
readonly PORT=15432
readonly USERS=(roger david nicolai yasin eric staging)

die() { printf 'FEHLER: %s\n' "$*" >&2; exit 1; }
warn() { printf 'WARNUNG: %s\n' "$*" >&2; }
info() { printf '%s\n' "$*"; }

TMP=""
cleanup() { if [[ -n "$TMP" ]]; then rm -f -- "$TMP"; fi; }
trap cleanup EXIT

# --- 1. Voraussetzungen ------------------------------------------------------
[[ $EUID -eq 0 ]] || die "Bitte als root ausfuehren."
for cmd in docker openssl ss; do
  command -v "$cmd" >/dev/null 2>&1 || die "Befehl '$cmd' fehlt."
done
docker info >/dev/null 2>&1 || die "Docker-Daemon nicht erreichbar."
docker compose version >/dev/null 2>&1 || die "'docker compose' (v2) fehlt."

PH_DB_HOST="${PH_DB_HOST:-}"
[[ -n "$PH_DB_HOST" ]] || die "PH_DB_HOST fehlt (Tailscale-Name des Servers)."
[[ "$PH_DB_HOST" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]] \
  || die "PH_DB_HOST enthaelt ungueltige Zeichen."

SRC_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
[[ -f "$SRC_DIR/docker-compose.yml" ]] || die "docker-compose.yml fehlt neben setup.sh."

# Kein fremdes Projekt und keinen fremden Container gleichen Namens anfassen
# (z. B. die Entwicklungs-Compose aus dem Repo-Root).
project_ids="$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT")"
name_id="$(docker ps -aq --filter "name=^/${CONTAINER}\$")"
for id in $project_ids $name_id; do
  dir="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$id")"
  [[ "$dir" == "$BASE" ]] \
    || die "Container $id belegt Name oder Projekt '$PROJECT', stammt aber nicht aus $BASE."
done

# Port frei oder vom eigenen Container belegt. Listener auf anderen Adressen
# (etwa tailscaled auf der Tailnet-Adresse) stoeren die Loopback-Bindung nicht.
listeners="$(ss -Hltn "sport = :$PORT" | awk '{print $4}')"
if grep -Eq '^(127\.0\.0\.1|0\.0\.0\.0|\*|\[::\]):' <<<"$listeners"; then
  own_port="$(docker port "$CONTAINER" 5432/tcp 2>/dev/null || true)"
  [[ "$own_port" == "127.0.0.1:$PORT" ]] || die "Port $PORT ist bereits belegt."
fi

# --- 2. Verzeichnisse und Compose-Datei --------------------------------------
install -d -o root -g root -m 700 "$BASE" "$BASE/secrets" "$CREDS"
install -o root -g root -m 600 "$SRC_DIR/docker-compose.yml" "$BASE/docker-compose.yml"

# --- 3. Image per Digest festlegen -------------------------------------------
if [[ ! -f "$ENV_FILE" ]] || ! grep -q '^PG_IMAGE=' "$ENV_FILE"; then
  docker pull postgres:16-alpine
  digests="$(docker image inspect -f '{{range .RepoDigests}}{{println .}}{{end}}' postgres:16-alpine)"
  digest="$(grep -E '(^|/)postgres@sha256:[0-9a-f]{64}$' <<<"$digests" | head -n 1 || true)"
  [[ -n "$digest" ]] || die "Repo-Digest von postgres:16-alpine nicht ermittelbar."
  printf 'PG_IMAGE=postgres@%s\n' "${digest##*@}" >>"$ENV_FILE"
fi
chmod 600 "$ENV_FILE"

# --- 4. Admin-Passwort -------------------------------------------------------
# Compose-Secrets aus Dateien sind Bind-Mounts und behalten root:root 600.
# Der Entrypoint liest die Datei als root, bevor er zum Benutzer postgres wechselt.
if [[ ! -s "$SECRET" ]]; then
  if docker volume inspect "$VOLUME" >/dev/null 2>&1; then
    die "Volume $VOLUME existiert, aber $SECRET fehlt. Datei wiederherstellen."
  fi
  TMP="$(mktemp "$SECRET.XXXXXX")"
  openssl rand -hex 32 >"$TMP"
  mv -- "$TMP" "$SECRET"
  TMP=""
fi

# --- 5. Start (nur dieses Projekt) -------------------------------------------
unset PG_IMAGE COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES
docker compose --project-name "$PROJECT" --project-directory "$BASE" \
  --env-file "$ENV_FILE" -f "$BASE/docker-compose.yml" \
  up -d --wait --wait-timeout 180

# --- 6./7. Rollen, Datenbanken und Zugangsdateien ----------------------------
# SQL kommt immer ueber stdin. Das Admin-Passwort liest die Shell im Container
# aus dem Secret, es steht nie in den Argumenten eines Host-Prozesses.
psql_admin() {
  # shellcheck disable=SC2016  # Expansion soll erst im Container passieren.
  docker exec -i "$CONTAINER" sh -c \
    'PGPASSWORD="$(cat /run/secrets/pg_admin_password)" exec psql -X -q -t -A -v ON_ERROR_STOP=1 -U printhive_admin -d postgres'
}

sql() { printf '%s\n' "$1" | psql_admin; }

role_exists() {
  local out
  out="$(sql "SELECT 1 FROM pg_roles WHERE rolname = '$1';")" || die "Abfrage der Rollen fehlgeschlagen."
  [[ "$out" == 1 ]]
}

ensure_database() { # <datenbank> <owner>
  local out
  out="$(sql "SELECT 1 FROM pg_database WHERE datname = '$1';")"
  if [[ "$out" != 1 ]]; then
    sql "CREATE DATABASE $1 OWNER $2;"
  fi
  sql "REVOKE ALL ON DATABASE $1 FROM PUBLIC;"
}

sql "REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;"

for name in "${USERS[@]}"; do
  role="printhive_$name"
  db="$role"
  file="$CREDS/$name.env"
  exists=0
  if role_exists "$role"; then exists=1; fi

  # Erst die Datei schreiben, dann die Rolle anlegen. Bricht der Lauf dazwischen
  # ab, legt der naechste Lauf die Rolle mit dem Passwort aus der Datei an.
  if [[ ! -s "$file" && $exists -eq 0 ]]; then
    pw="$(openssl rand -hex 24)"
    TMP="$(mktemp "$file.XXXXXX")"
    {
      printf 'DATABASE_URL=postgresql://%s:%s@%s:%s/%s\n' \
        "$role" "$pw" "$PH_DB_HOST" "$PORT" "$db"
      if [[ "$name" != staging ]]; then
        printf 'TEST_DATABASE_URL=postgresql://%s:%s@%s:%s/%s_test\n' \
          "$role" "$pw" "$PH_DB_HOST" "$PORT" "$db"
      fi
    } >"$TMP"
    mv -- "$TMP" "$file"
    TMP=""
    unset pw
  fi

  if [[ $exists -eq 0 ]]; then
    pw="$(sed -n "s|^DATABASE_URL=postgresql://$role:\([0-9a-f]\{48\}\)@.*|\1|p" "$file")"
    [[ -n "$pw" ]] || die "Passwort in $file nicht lesbar, Rolle $role nicht angelegt."
    # Logging aus, damit die Anweisung auch bei Fehlern nicht im Server-Log landet.
    printf '%s\n' \
      "SET log_statement = 'none';" \
      "SET log_min_duration_statement = -1;" \
      "SET log_min_error_statement = 'panic';" \
      "CREATE ROLE $role LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 20 PASSWORD '$pw';" \
      | psql_admin
    unset pw
  elif [[ ! -s "$file" ]]; then
    warn "Rolle $role existiert, aber $file fehlt. Passwort bleibt unveraendert."
  fi
  if [[ -f "$file" ]]; then chmod 600 "$file"; fi

  ensure_database "$db" "$role"
  if [[ "$name" != staging ]]; then
    ensure_database "${db}_test" "$role"
  fi
done

# --- 8. Uebersicht (ohne Geheimnisse) ----------------------------------------
info ""
info "Rollen:"
sql "SELECT rolname FROM pg_roles WHERE rolname LIKE 'printhive\_%' ORDER BY 1;"
info ""
info "Datenbanken (Name|Owner):"
sql "SELECT d.datname, r.rolname FROM pg_database d JOIN pg_roles r ON r.oid = d.datdba
WHERE d.datname LIKE 'printhive\_%' ORDER BY 1;"
info ""
info "Fertig. Zugangsdateien: $CREDS (nur root). Freigabe im Tailnet siehe README.md."
