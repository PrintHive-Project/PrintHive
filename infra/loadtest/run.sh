#!/usr/bin/env bash
# Lasttest auf dem Server: bash infra/loadtest/run.sh [Optionen für load.mjs]
# Fasst nur das Compose-Projekt printhive-loadtest an. Kein sudo, kein prune, kein git.
set -euo pipefail

PROJECT=printhive-loadtest
DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
OUT="$DIR/results/$(date +%Y%m%d-%H%M%S)"
compose() { docker compose -p "$PROJECT" -f "$DIR/docker-compose.yml" "$@"; }
own_ids() { docker ps -aq --filter "label=com.docker.compose.project=$PROJECT"; }
die() { echo "ABBRUCH: $*" >&2; exit 1; }

load1() { awk '{print $1}' /proc/loadavg; }
mem_mb() { awk '/^MemAvailable:/ {print int($2/1024)}' /proc/meminfo; }
swap_mb() { awk '/^SwapTotal:/ {t=$2} /^SwapFree:/ {f=$2} END {print int((t-f)/1024)}' /proc/meminfo; }
disk_gb() { df -Pk / | awk 'NR==2 {print int($4/1048576)}'; }
over() { awk -v a="$1" -v b="$2" 'BEGIN {exit !(a > b)}'; }

# Zustand aller anderen Container: Name, Status, Health, Neustarts, Startzeit
others() {
  local id
  for id in $(docker ps -aq --no-trunc); do
    docker inspect --format '{{if ne (index .Config.Labels "com.docker.compose.project") "printhive-loadtest"}}{{.Name}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}ohne{{end}} {{.RestartCount}} {{.State.StartedAt}}{{end}}' "$id" 2>/dev/null || true
  done | sed '/^$/d' | sort
}

# Nennt den ersten Container aus dem Ausgangsstand, der unhealthy wurde, neu startete oder stoppte
others_changed() {
  awk 'FILENAME==ARGV[1] { s[$1]=$2; h[$1]=$3; r[$1]=$4; t[$1]=$5; next }
       { seen[$1]=1 }
       !($1 in s) { if ($3=="unhealthy") { print $1 " ist unhealthy"; exit } next }
       $3=="unhealthy" && h[$1]!="unhealthy" { print $1 " wurde unhealthy"; exit }
       $4+0>r[$1]+0 || $5!=t[$1] { print $1 " wurde neu gestartet"; exit }
       s[$1]=="running" && $2!="running" { print $1 " läuft nicht mehr"; exit }
       END { for (n in s) if (s[n]=="running" && !(n in seen)) { print n " ist verschwunden"; exit } }' \
    "$OUT/andere-vorher.txt" "$1"
}

# ---------- Vorprüfung ----------
command -v docker >/dev/null || die "docker fehlt"
docker compose version >/dev/null || die "docker compose fehlt"
hour=$((10#$(date +%H)))
((hour >= 8 && hour < 22)) || die "Start nur zwischen 08:00 und 22:00 Serverzeit"
(($(mem_mb) >= 6144)) || die "weniger als 6 GB RAM verfügbar ($(mem_mb) MB)"
(($(swap_mb) <= 500)) || die "mehr als 500 MB Swap belegt ($(swap_mb) MB)"
(($(disk_gb) >= 20)) || die "weniger als 20 GB frei auf / ($(disk_gb) GB)"
over 4 "$(load1)" || die "Load ist $(load1), erwartet unter 4"
exec 9>"$DIR/.lock"
flock -n 9 || die "es läuft schon ein Lasttest"
[[ -z $(own_ids) ]] || die "Reste eines alten Laufs, erst: (cd /tmp && docker compose -p $PROJECT down -v --remove-orphans)"

mkdir -p "$OUT"
DB_PASSWORD=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
AUTH_SECRET=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
export DB_PASSWORD AUTH_SECRET

# ---------- Aufräumen läuft immer ----------
monitor_pid=""
step_pid=""
cleanup() {
  local code=$?
  trap '' INT TERM HUP
  set +e
  [[ -n $monitor_pid ]] && kill "$monitor_pid" 2>/dev/null
  [[ -n $step_pid ]] && { pkill -TERM -P "$step_pid"; kill "$step_pid"; } 2>/dev/null
  local api
  api=$(compose ps -aq api 2>/dev/null | head -n1)
  if [[ -n $api ]]; then
    docker inspect --format 'api: OOMKilled={{.State.OOMKilled}} Status={{.State.Status}} ExitCode={{.State.ExitCode}}' "$api" | tee "$OUT/api-zustand.txt"
    compose logs --no-color api db >"$OUT/container.log" 2>&1
  fi
  compose down -v --remove-orphans --timeout 15 >/dev/null 2>&1
  # Nur eigene Container, falls ein abgebrochener "run" noch steht
  own_ids | xargs -r docker rm -f >/dev/null 2>&1
  others >"$OUT/andere-nachher.txt"
  [[ -s $OUT/abbruch.txt ]] && { echo "NOT-AUS: $(cat "$OUT/abbruch.txt")"; code=2; }
  if [[ -s $OUT/server.csv ]]; then
    awk -F, 'NR>1 { if ($2+0>l) l=$2+0; if (m=="" || $3+0<m) m=$3+0; if ($4+0>s) s=$4+0 }
             END { printf "Server: Load max %.2f, RAM verfügbar min %d MB, Swap max %d MB\n", l, m, s }' "$OUT/server.csv" | tee "$OUT/server.txt"
  fi
  echo "Reste: $(own_ids | wc -l) Container. Ergebnisse in $OUT"
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT HUP
trap 'exit 143' TERM

others >"$OUT/andere-vorher.txt"

# ---------- Überwachung alle 5 s ----------
monitor() {
  set +e
  local main=$1 high_since="" load mem swap disk reason ids changed
  echo "zeit,load1,ram_verfuegbar_mb,swap_mb,frei_gb" >"$OUT/server.csv"
  echo "zeit,container,cpu,speicher,pids" >"$OUT/stats.csv"
  while :; do
    load=$(load1) mem=$(mem_mb) swap=$(swap_mb) disk=$(disk_gb) reason=""
    echo "$(date +%T),$load,$mem,$swap,$disk" >>"$OUT/server.csv"
    ids=$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT")
    # shellcheck disable=SC2086
    [[ -n $ids ]] && docker stats --no-stream --format '{{.Name}},{{.CPUPerc}},{{.MemUsage}},{{.PIDs}}' $ids |
      sed "s/^/$(date +%T),/" >>"$OUT/stats.csv"
    others >"$OUT/andere-aktuell.txt"
    changed=$(others_changed "$OUT/andere-aktuell.txt")
    if over "$load" 8; then
      high_since=${high_since:-$SECONDS}
      ((SECONDS - high_since >= 30)) && reason="Load über 8 seit 30 s ($load)"
    else
      high_since=""
    fi
    ((mem < 4096)) && reason="verfügbarer RAM unter 4 GB ($mem MB)"
    ((swap > 500)) && reason="Swap über 500 MB ($swap MB)"
    ((disk < 20)) && reason="weniger als 20 GB frei auf / ($disk GB)"
    [[ -n $changed ]] && reason="anderer Container: $changed"
    if [[ -n $reason ]]; then
      echo "$reason" >"$OUT/abbruch.txt"
      kill -TERM "$main"
      return
    fi
    sleep 5
  done
}
monitor $$ 9>&- &
monitor_pid=$!

# Im Hintergrund mit wait, damit der Not-Aus sofort greift
step() {
  "$@" 9>&- &
  step_pid=$!
  local code=0
  wait "$step_pid" || code=$?
  step_pid=""
  return "$code"
}

echo "== Bild bauen"
step compose build api >"$OUT/build.log" 2>&1 || { tail -n 30 "$OUT/build.log"; die "Build fehlgeschlagen"; }
echo "== Datenbank starten und migrieren"
step compose up -d --wait --wait-timeout 90 db
step compose run --rm --no-deps -T api node dist/db/migrate.js
echo "== API starten"
step compose up -d --wait --wait-timeout 90 api
echo "== Lasttest"
result=0
load_run() { compose run --rm --no-deps -T load "$@" </dev/null 2>&1 | tee "$OUT/lasttest.txt"; }
step load_run "$@" || result=$?
sed -n 's/^JSON //p' "$OUT/lasttest.txt" >"$OUT/ergebnisse.jsonl"
exit "$result"
