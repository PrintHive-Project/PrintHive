# apps/web - PrintHive Frontend (Walking Skeleton)

Jede Funktion der API lässt sich hier einmal durchklicken. Gestaltung ist bewusst minimal.

## Starten

Im Repo-Root, API und Datenbank müssen laufen (siehe Haupt-README):

```bash
npm ci
npm run build -w packages/shared-types   # einmalig und nach Typ-Änderungen
npm run dev                              # http://localhost:3000
```

Die Adresse der API steht in `NEXT_PUBLIC_API_URL` (Standard `http://localhost:5000`, wird beim Build fest eingebaut).
Die Adresse des Webs muss in der API unter `WEB_ORIGIN` erlaubt sein.

## Aufbau (`src/`)

| Datei | Aufgabe |
| :--- | :--- |
| `lib/api.ts` | Einzige Stelle für alle API-Aufrufe und Fehlermeldungen |
| `lib/hooks.ts` | `useLoad` (Daten holen), `useAction` (Aktion mit Sperre und Fehlertext) |
| `lib/format.ts` | Datum und Zahlen |
| `components/Shell.tsx` | Rahmen der Seiten mit Anmeldung und Rollenprüfung |
| `components/Header.tsx` | Kopfzeile, Abmelden, Skeleton-Hinweis |
| `components/ModelViewer.tsx` | 3D-Ansicht mit fehlerhaften Kanten |
| `components/Pager.tsx`, `components/Feedback.tsx` | Seitenblättern, Fehler und Ladetext |
| `app/login` | Anmelden und Registrieren |
| `app/page.tsx` | Upload und eigene Aufträge |
| `app/auftrag/[id]` | Modell, Prüfergebnis, Absenden, Statusverlauf |
| `app/betreiber` | Aufträge abarbeiten |
| `app/admin` | Konten verwalten |
| `app/globals.css` | Alle Stile |

## Noch zu tun (Frontend-Team)

- [ ] Design nach CI (Vorlage `Frontend/index.html`, E05)
- [ ] Startseite für Besucher (derzeit geht es direkt zur Anmeldung)
- [ ] Ladezustände (derzeit nur Text)
- [ ] Drag-and-drop beim Upload
- [ ] Fortschrittsbalken beim Upload
- [ ] Sofortige lokale Vorschau vor dem Upload (Zielbild in der Architektur)
- [ ] Barrierefreiheit im Detail (Fokus nach Aktionen, Meldungen bei Erfolg, Screenreader-Test)
- [ ] Viewer-Komfort (Ansicht zurücksetzen, Bauraum anzeigen, dickere Fehlerkanten, große Modelle)
- [ ] Rückfrage vor dem Sperren und vor Rollenwechseln
- [ ] Zurück-Ziel nach der Anmeldung merken
- [ ] Komponenten-Tests
- [ ] Playwright (#24)
- [ ] Ungenutzte Pakete entfernen oder einsetzen (`tailwindcss`, `postcss`, `autoprefixer`, `clsx`, `tailwind-merge`, `lucide-react`)
