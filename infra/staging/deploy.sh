#!/usr/bin/env bash
# Rollt den neuesten Stand von main aus, wenn dessen CI grün ist.
# Läuft über printhive-staging.timer aus der von root installierten Kopie.
# --force: aktuellen Stand noch einmal ausrollen (auch nach einem Fehlschlag).
set -euo pipefail
umask 077

readonly BASE="${PH_BASE:-/srv/printhive-staging}"
readonly BACKUP="${PH_BACKUP:-/srv/printhive/backup.sh}"
readonly REPO="${PH_REPO:-PrintHive-Project/PrintHive}"
readonly REPO_URL="${PH_REPO_URL:-https://github.com/$REPO.git}"
readonly CHECK="Lint, Typecheck & Test"
readonly GATEWAY=http://127.0.0.1:18446
readonly DB_CONTAINER=printhive-postgres
readonly DB_NET=printhive_staging_db
readonly STATE="$BASE/state"
readonly WORK="$BASE/src"
readonly IMAGES=(printhive-staging-api printhive-staging-web)

# <4> und <3> erscheinen im Journal als Warnung und Fehler.
info() { printf '%s\n' "$*"; }
warn() { printf '<4>WARNUNG: %s\n' "$*" >&2; }
die() { printf '<3>FEHLER: %s\n' "$*" >&2; exit 1; }

read_state() { if [[ -f "$STATE/$1" ]]; then cat "$STATE/$1"; fi; }
write_state() { printf '%s\n' "$2" >"$STATE/$1"; }

compose() { # <image-tag> <befehl...>
  local tag="$1"
  shift
  IMAGE_TAG="$tag" docker compose --project-name printhive-staging --project-directory "$BASE" \
    --env-file "$BASE/.env" -f "$BASE/docker-compose.yml" "$@"
}

# Internes Netz zwischen API und Datenbank. Läuft bei jedem Aufruf, weil ein neu
# angelegter Datenbank-Container die Verbindung verliert. Kein Neustart.
connect_database() {
  docker network inspect "$DB_NET" >/dev/null 2>&1 \
    || docker network create --internal "$DB_NET" >/dev/null
  local networks
  networks="$(docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$DB_CONTAINER")" \
    || die "Container $DB_CONTAINER fehlt."
  grep -qx "$DB_NET" <<<"$networks" || docker network connect "$DB_NET" "$DB_CONTAINER"
}

# Erfolgreich nur, wenn jeder Lauf des Checks von GitHub Actions bestanden ist
ci_state() { # <commit>  -> success | pending | failure
  local json
  json="$(curl -fsS --max-time 30 --get -H 'Accept: application/vnd.github+json' \
    --data-urlencode "check_name=$CHECK" \
    "https://api.github.com/repos/$REPO/commits/$1/check-runs")" || return 1
  python3 -I -c '
import json, sys
runs = [r for r in json.load(sys.stdin)["check_runs"]
        if r["name"] == sys.argv[1] and r["app"]["slug"] == "github-actions"]
if not runs or any(r["status"] != "completed" for r in runs):
    print("pending")
elif all(r["conclusion"] == "success" for r in runs):
    print("success")
else:
    print("failure")
' "$CHECK" <<<"$json"
}

healthy() {
  local try
  for try in 1 2 3 4 5 6; do
    if curl -fsS --max-time 10 -o /dev/null "$GATEWAY/api/v1/health" \
      && curl -fsS --max-time 10 -o /dev/null "$GATEWAY/login"; then
      return 0
    fi
    ((try == 6)) || sleep 5
  done
  return 1
}

# Bei --force: Container neu anlegen, sonst sieht nginx eine neue nginx.conf nicht
RECREATE=()

start() { # <image-tag>
  compose "$1" up -d --wait --wait-timeout 180 --remove-orphans "${RECREATE[@]}" && healthy
}

# Behält nur den laufenden und den vorherigen Stand, nur eigene Bilder, kein prune
remove_old_images() {
  local image tag current previous
  current="$(read_state current)"
  previous="$(read_state previous)"
  for image in "${IMAGES[@]}"; do
    while read -r tag; do
      [[ -z "$tag" || "$tag" == "$current" || "$tag" == "$previous" ]] \
        || docker image rm "$image:$tag" >/dev/null || warn "Bild $image:$tag bleibt liegen."
    done < <(docker image ls --format '{{.Tag}}' "$image")
  done
}

# Diesen Commit nicht noch einmal versuchen
give_up() { # <commit> <grund>
  write_state failed "$1"
  remove_old_images
  die "$2 Commit $1 wird nicht erneut versucht (erneut: deploy.sh --force)."
}

# Neuere Fassungen im Repo werden nur gemeldet, nie übernommen
report_newer_files() {
  local file
  for file in docker-compose.yml nginx.conf deploy.sh; do
    cmp -s "$WORK/infra/staging/$file" "$BASE/$file" \
      || warn "infra/staging/$file im Repo weicht ab. Übernehmen nur mit setup.sh."
  done
}

main() {
  local force=0 commit current ci hour schema tag image

  if [[ "${1:-}" == --force ]]; then
    force=1
    RECREATE=(--force-recreate)
  fi
  [[ "$(id -u)" -eq 0 ]] || die "Bitte als root ausführen."
  [[ -f "$BASE/.env" && -f "$BASE/docker-compose.yml" ]] || die "Zuerst setup.sh ausführen."
  mkdir -p "$STATE"
  exec 9>"$BASE/.lock"
  if ! flock -n 9; then
    info "Es läuft schon ein Deploy, nichts zu tun."
    return 0
  fi

  connect_database

  # Kein Bau zwischen 22:00 und 08:00
  hour=$((10#$(date +%H)))
  if ((hour < 8 || hour >= 22)); then
    ((force == 0)) || info "Zwischen 22:00 und 08:00 wird nicht gebaut."
    return 0
  fi

  # git ls-remote zählt nicht zum Ratenlimit der API
  commit="$(git ls-remote "$REPO_URL" refs/heads/main | cut -f1)" \
    || { warn "GitHub nicht erreichbar."; return 0; }
  [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { warn "Stand von main nicht lesbar."; return 0; }

  current="$(read_state current)"
  if ((force == 0)); then
    [[ "$commit" != "$current" && "$commit" != "$(read_state failed)" ]] || return 0
  fi

  ci="$(ci_state "$commit")" || { warn "CI-Status nicht abrufbar (Netz oder Ratenlimit)."; return 0; }
  if [[ "$ci" != success ]]; then
    info "CI für $commit: $ci, es wird nicht ausgerollt."
    return 0
  fi

  docker exec "$DB_CONTAINER" pg_isready -h 127.0.0.1 -q \
    || { warn "Datenbank noch nicht bereit."; return 0; }

  # Aus dem Repo kommt nur der Build-Kontext
  rm -rf -- "$WORK"
  git init -q "$WORK"
  # core.symlinks=false: kein Verweis aus dem Repo auf Dateien des Servers
  git -C "$WORK" config core.symlinks false
  git -C "$WORK" fetch -q --depth 1 "$REPO_URL" "$commit" || die "Holen von $commit fehlgeschlagen."
  git -C "$WORK" checkout -q FETCH_HEAD
  report_newer_files

  tag="$commit"
  for image in api web; do
    DOCKER_BUILDKIT=1 docker build --quiet --label de.printhive.staging=1 \
      -f "$WORK/apps/$image/Dockerfile" -t "printhive-staging-$image:$tag" "$WORK" \
      || give_up "$commit" "Bau von $image fehlgeschlagen."
  done

  schema="$(git -C "$WORK" rev-parse FETCH_HEAD:apps/api/drizzle)"
  if [[ "$schema" != "$(read_state schema)" ]]; then
    if [[ -x "$BACKUP" ]]; then
      "$BACKUP" || die "Sicherung vor der Migration fehlgeschlagen, nichts geändert."
    fi
  fi
  compose "$tag" run --rm --no-deps -T api node dist/db/migrate.js \
    || give_up "$commit" "Migration fehlgeschlagen, der alte Stand läuft weiter."
  write_state schema "$schema"

  if ! start "$tag"; then
    if [[ -n "$current" && "$current" != "$tag" ]]; then
      warn "Start von $commit fehlgeschlagen, zurück auf $current."
      start "$current" || warn "Auch der alte Stand ist nicht gesund."
    fi
    give_up "$commit" "Start oder Gesundheitsprüfung fehlgeschlagen."
  fi

  if [[ "$current" != "$tag" ]]; then
    write_state previous "$current"
    write_state current "$tag"
  fi
  rm -f -- "$STATE/failed"
  # Für "docker compose exec" von Hand
  printf 'IMAGE_TAG=%s\n' "$tag" >"$BASE/image.env"
  remove_old_images
  rm -rf -- "$WORK"
  info "Ausgerollt: $commit"
}

main "$@"
