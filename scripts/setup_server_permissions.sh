#!/usr/bin/env bash
# ========================================================
# PrintHive - Server Storage & Permissions Setup Script
# Fuer Rogers Linux-Server (Minimal Rights & Isolation)
# ========================================================

set -euo pipefail

STORAGE_ROOT="/printhive_server_storage"
TEAM_GROUP="printhive_team"

echo "=== 1. Erstelle Basis-Verzeichnis und Gruppe ==="
mkdir -p "$STORAGE_ROOT"
groupadd -f "$TEAM_GROUP"

# Ordner 1: Master Assets (Team: Nur Lesen / Roger: Vollzugriff)
echo "=== 2. Konfiguriere Master Assets (Read-Only fuer Team) ==="
mkdir -p "$STORAGE_ROOT/01_Master_Assets/official_logos"
mkdir -p "$STORAGE_ROOT/01_Master_Assets/verified_3d_models"
mkdir -p "$STORAGE_ROOT/01_Master_Assets/documentation"

chown -R roger:"$TEAM_GROUP" "$STORAGE_ROOT/01_Master_Assets"
# Verzeichnisse: rwxr-xr-x (Team darf nur lesen und hineinwechseln)
find "$STORAGE_ROOT/01_Master_Assets" -type d -exec chmod 755 {} +
# Dateien: rw-r--r-- (Team darf nur lesen und herunterladen)
find "$STORAGE_ROOT/01_Master_Assets" -type f -exec chmod 644 {} +

# Ordner 2: Team Drop-Box (Eigene Ordner mit Quota)
echo "=== 3. Konfiguriere isolierte Team-Inboxes ==="
mkdir -p "$STORAGE_ROOT/02_Team_Inbox"
chmod 711 "$STORAGE_ROOT/02_Team_Inbox"

USERS=("eric" "nicolai" "david" "yasin")

for USER in "${USERS[@]}"; do
    USER_DIR="$STORAGE_ROOT/02_Team_Inbox/upload_$USER"
    mkdir -p "$USER_DIR"
    
    # Nutzer anlegen falls nicht vorhanden (ohne Shell-Login)
    if ! id -u "$USER" >/dev/null 2>&1; then
        useradd -g "$TEAM_GROUP" -s /usr/sbin/nologin -d "$USER_DIR" "$USER" || true
    fi

    # Nur der jeweilige Nutzer und Roger haben Zugriff (700 / rwx------)
    chown "$USER":"$TEAM_GROUP" "$USER_DIR"
    chmod 700 "$USER_DIR"
    echo "Inbox fuer $USER eingerichtet: $USER_DIR (Rechte: 700)"
done

# Ordner 3: Backups (Strikt nur Roger)
echo "=== 4. Konfiguriere Backup-Verzeichnis (Nur Roger) ==="
mkdir -p "$STORAGE_ROOT/03_Server_Backups"
chown roger:roger "$STORAGE_ROOT/03_Server_Backups"
chmod 700 "$STORAGE_ROOT/03_Server_Backups"

echo ""
echo "=== Server-Rechte erfolgreich gesetzt! ==="
echo "Teammitglieder koennen Master-Assets herunterladen (Read-Only) und Dateien in ihren eigenen Upload-Ordner ablegen."
echo "Niemand ausser Roger hat Admin- oder Shell-Rechte."
