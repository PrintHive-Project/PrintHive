# Sicherheits- und Berechtigungskonzept fuer den Dateiaustausch auf Rogers Server

## 1. Ausgangslage & Sicherheitsziel
Fuer das Projekt PrintHive muessen grosse Dateien (3D-Scans, CAD-Modelle, STL-Dateien, Schulunterlagen) ausgetauscht werden. Da diese nicht in das Git-Repository gehoeren, wird Rogers privater Server genutzt.

**Oberstes Sicherheitsprinzip (Least Privilege & Zero Trust):**
- **Roger** besitzt uneingeschraenkte Admin- und Root-Rechte.
- **Eric** erhaelt koordinierende Zugriffsrechte auf Projektdokumente.
- **Alle anderen Nutzer (Nicolai, David, Yasin)** erhalten strikt minimale, isolierte Rechte.
- Niemand ausser Roger kann Dateien im Master-Archiv loeschen, ueberschreiben oder fremde Verzeichnisse einsehen.
- Teammitglieder laden benoetigte Dateien herunter und arbeiten lokal auf ihren eigenen Rechnern ("eigene Kopie machen").

---

## 2. Ordner- und Berechtigungs-Struktur (Rollenbasiert)

```text
/printhive_server_storage/
├── 01_Master_Assets/          # [ROGER: RWX] [TEAM: READ-ONLY]
│   ├── official_logos/        # Offizielle Logos, Schriftarten
│   ├── verified_3d_models/    # Zertifizierte STL/OBJ Testdateien
│   └── documentation/         # Genehmigte Projektunterlagen, PDFs
│
├── 02_Team_Inbox/             # [ROGER: RWX] [TEAM: WRITE-ONLY DROP-BOX]
│   ├── upload_eric/           # Erics Upload-Ordner (Quota: 3 GB)
│   ├── upload_nicolai/        # Nicolais Upload-Ordner (Quota: 2 GB)
│   ├── upload_david/          # Davids Upload-Ordner (Quota: 3 GB)
│   └── upload_yasin/          # Yasins Upload-Ordner (Quota: 2 GB)
│
└── 03_Server_Backups/         # [ROGER ONLY: 700 / Kein Teamzugriff]
    └── database_dumps/        # Automatische PostgreSQL Dumps
```

### Rechte-Matrix:

| Ordner | Roger (Owner) | Eric (Lead) | Nicolai, David, Yasin (Members) |
| :--- | :--- | :--- | :--- |
| `01_Master_Assets` | Vollzugriff (RWX) | Lesen (Download) | **Strikt Read-Only** (Kopieren erlaubt, Loeschen/Aendern blockiert) |
| `02_Team_Inbox/<user>` | Vollzugriff (RWX) | Eigener Ordner RW | **Nur eigener Ordner** (Kein Einblick in Ordner anderer Mitglieder) |
| `03_Server_Backups` | Vollzugriff (RWX) | Kein Zugriff | **Vollstaendig gesperrt** (Hidden) |

---

## 3. Technische Absicherung (Sicherheitsmassnahmen)

### A. Kein SSH-Shell-Zugriff fuer Teammitglieder
- Falls SFTP verwendet wird, wird fuer alle Teammitglieder die Shell auf `/bin/false` oder `/usr/sbin/nologin` gesetzt.
- SFTP-Benutzer werden in ein `ChrootDirectory` eingesperrt: Ein Ausbrechen in das Host-Dateisystem ist technisch unmoeglich.
- Bei Nextcloud / Web-Storage: Keine Admin-Rollen, keine App-Installationsrechte, reine Standard-User mit Gruppenbeschraenkung `group_printhive_guest`.

### B. Speicherplatz-Begrenzung (Quotas gegen DoS)
- Um zu verhindern, dass ein Teammitglied versehentlich oder absichtlich die Server-Festplatte mit Gigabyte-grossen Rohscans fuellt:
  - Jeder Benutzer erhaelt ein hartes Festplatten-Kontingent (**Hard Quota max. 2 bis 3 GB**).
  - Nach Erreichen des Limits wird jeder weitere Upload serverseitig abgewiesen.

### C. Dateitypen-Whitelist (Schutz vor Malware & Schadcode)
- Auf dem Server duerfen ausschliesslich fuer 3D-Druck und Schule relevante Dateiendungen akzeptiert werden:
  - **Erlaubt (Whitelist)**: `.stl`, `.obj`, `.step`, `.stp`, `.3mf`, `.pdf`, `.docx`, `.pptx`, `.png`, `.jpg`
  - **Streng verboten & blockiert (Blacklist)**: `.exe`, `.bat`, `.cmd`, `.ps1`, `.sh`, `.vbs`, `.js`, `.py`, `.elf`
- Uploads mit doppelten Endungen (z. B. `model.stl.exe`) werden sofort vom Server verworfen.

### D. Verschluesselung & Integritaet
- Alle Dateiuebertragungen muessen ausnahmslos ueber **HTTPS / TLS 1.3** oder **SFTP (SSHv2)** mit mindestens 2048-Bit RSA oder Ed25519 Keys erfolgen.
- Keine unverschluesselten FTP- oder HTTP-Verbindungen.

---

## 4. Sofort einsatzbereite Server-Konfiguration (Beispiel Linux / Docker)

### Nextcloud Option:
1. Roger erstellt die Gruppe `printhive_extern`.
2. Fuer Ordner `01_Master_Assets`: Freigabe an Gruppe `printhive_extern` mit Haekchen `Nur Lesen` (keine Bearbeitung, kein Loeschen).
3. Fuer Ordner `02_Team_Inbox`: Jeder Nutzer erhaelt nur Schreibrechte auf seinen persoenlichen Unterordner.

### SFTP-Chroot Option (`/etc/ssh/sshd_config`):
```text
Match Group printhive_team
    ChrootDirectory /printhive_server_storage
    ForceCommand internal-sftp -u 0022
    AllowTcpForwarding no
    X11Forwarding no
    PasswordAuthentication yes
```
