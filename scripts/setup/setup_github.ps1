# ========================================================
# PrintHive - GitHub Repository & Permissions Setup Script
# Fuehrt die Git-Initialisierung aus und konfiguriert den Remote
# ========================================================

param (
    [string]$GitHubOrgOrUser = "roger-avdiyskiy", # Name der GitHub-Organisation oder deines Accounts
    [string]$RepoName = "printhive"
)

Write-Host "=== PrintHive Git Setup ===" -ForegroundColor Cyan

# 1. Pruefe ob git initialisiert ist
if (-not (Test-Path ".git")) {
    Write-Host "[1/4] Initialisiere lokales Git-Repository..." -ForegroundColor Yellow
    git init -b main
} else {
    Write-Host "[1/4] Git-Repository ist bereits initialisiert." -ForegroundColor Green
}

# 2. Stage alle Dateien
Write-Host "[2/4] Fuege Dateien zum Staging-Bereich hinzu..." -ForegroundColor Yellow
git add .

# 3. Initialer Commit
Write-Host "[3/4] Erstelle Initial-Commit..." -ForegroundColor Yellow
git commit -m "feat: initial printhive monorepo infrastructure setup with ai context"

# 4. Remote hinzufuegen
$remoteUrl = "https://github.com/$GitHubOrgOrUser/$RepoName.git"
Write-Host "[4/4] Konfiguriere Remote ($remoteUrl)..." -ForegroundColor Yellow

$existingRemote = git remote get-url origin 2>$null
if ($existingRemote) {
    git remote set-url origin $remoteUrl
} else {
    git remote add origin $remoteUrl
}

Write-Host ""
Write-Host "=== Fertig! Naechste Schritte fuer GitHub ===" -ForegroundColor Green
Write-Host "1. Erstelle das PRIVATE Repository auf GitHub:" -ForegroundColor White
Write-Host "   URL: https://github.com/organizations/$GitHubOrgOrUser/repositories/new" -ForegroundColor Gray
Write-Host "   - Name: $RepoName" -ForegroundColor Gray
Write-Host "   - Visibility: Private (STRIKT PRIVAT)" -ForegroundColor Gray
Write-Host "   - Kein README / .gitignore anhaengen (bereits lokal vorhanden)" -ForegroundColor Gray
Write-Host ""
Write-Host "2. Fuehre den Push nach GitHub aus:" -ForegroundColor White
Write-Host "   git push -u origin main" -ForegroundColor Yellow
Write-Host ""
Write-Host "3. Lade das Team mit den definierten Rollen ein:" -ForegroundColor White
Write-Host "   - Eric Morgenthaler: Admin / Co-Owner (Settings -> Collaborators -> Admin)" -ForegroundColor Gray
Write-Host "   - Nicolai Djambazov-Bichler: Write (Collaborators -> Write)" -ForegroundColor Gray
Write-Host "   - David Kovats: Write (Collaborators -> Write)" -ForegroundColor Gray
Write-Host "   - Yasin Sadeqi: Write (Collaborators -> Write)" -ForegroundColor Gray
Write-Host "   - Prof. Bierbamer: Read (fuer Abnahmen/Reviews)" -ForegroundColor Gray
Write-Host ""
Write-Host "4. Aktiviere Branch Protection fuer 'main':" -ForegroundColor White
Write-Host "   - Settings -> Branches -> Add branch ruleset -> Pattern: main" -ForegroundColor Gray
Write-Host "   - Checkbox: 'Require a pull request before merging' (1 approval)" -ForegroundColor Gray
Write-Host "   - Checkbox: 'Require status checks to pass before merging' (CI Pipeline)" -ForegroundColor Gray
Write-Host "   - Checkbox: 'Do not allow bypassing the above settings'" -ForegroundColor Gray
