# PrintHive - Coding Standards & Entwickler-Richtlinien

## 1. Strikte Typografie-Regel (Bindestriche)
- **Verbot von langen Gedankenstrichen**: Die Verwendung von En-Dash (U+2013) und Em-Dash (U+2014) ist strengstens verboten.
- **Ausschließlich Standard-ASCII-Minus**: Es darf ausnahmslos nur das Standard-Minus `-` verwendet werden.
- **Geltungsbereich**: Quellcode, Kommentare, Markdown-Dateien, API-Fehlermeldungen und Commit-Nachrichten.

## 2. TypeScript & Code-Qualitaet
- **Strict Mode**: `strict: true` ist in allen `tsconfig.json` Pflicht.
- **Kein `any`**: Wann immer moeglich typisieren oder `unknown` mit Typ-Guards nutzen.
- **Shared Types zuerst**: Werden neue Entitaeten (z. B. Material, Drucker, Status) eingefuehrt, muessen diese zuerst in `packages/shared-types` definiert werden.

## 3. Git- und Commit-Konventionen
- **Branch-Namen**: `<typ>/<kuerzel>-<beschreibung>`
  - `feat/ra-user-auth`
  - `fix/nd-viewer-resize`
  - `test/ys-slicing-benchmark`
- **Commit-Nachrichten (Conventional Commits)**:
  - `feat(api): add health check route`
  - `fix(web): correct canvas aspect ratio`
  - `docs: update server security guidelines`
- **Keine Secrets & keine grossen 3D-Dateien**:
  - Niemals `.env` oder Passwoerter committen.
  - Niemals STL- oder OBJ-Dateien committen (ausser unter `packages/test-assets`).

## 4. REST-API Standards (Roger & David)
- Pfad-Praefix: `/api/v1/<ressource>`
- Einheitliches Response-Format via `ApiResponse<T>` aus `@printhive/shared-types`:
  ```json
  {
    "success": true,
    "data": { ... }
  }
  ```
- Im Fehlerfall:
  ```json
  {
    "success": false,
    "error": {
      "code": "ORDER_NOT_FOUND",
      "message": "Der angeforderte Druckauftrag existiert nicht."
    }
  }
  ```
