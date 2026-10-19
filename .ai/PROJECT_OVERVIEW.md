# PrintHive - Projektuebersicht fuer KIs & Entwickler

## Projekt-Stammdaten
- **Projektname**: PrintHive
- **Untertitel**: Web-Plattform fuer On-Demand 3D-Druck
- **Schulfach**: SWP (Softwareprojekt) / PRE (Projektentwicklung)
- **Schule / Klasse**: HTL Spengergasse | 3AHWII | Schuljahr 2026/27
- **Projektauftraggeber / Betreuer**: Prof. Bierbamer
- **Projektstart**: 15.10.2026 | **Projektende**: 02.06.2027
- **Geplanter Gesamtaufwand**: ca. 400 Stunden (~80 Stunden pro Teammitglied)

## Kernaufgabe & Problemstellung
Bisher laufen 3D-Druckauftraege an Schulen und bei Kleinanbietern haeufig ueber unstrukturierte E-Mails ab. Dateien muessen muehsam manuell auf Fehler geprueft werden (Loecher im Mesh, nicht-mannigfaltige Geometrie, falsche Skalierung), was zu Zeitverlust und Fehldrucken fuehrt.

PrintHive automatisiert diesen Prozess:
1. **Upload & Visualisierung**: STL- und OBJ-Dateien werden hochgeladen und interaktiv im Webbrowser mit Three.js gerendert.
2. **Automatische Geometriepruefung**: Schnelle serverseitige Validierung (Wasserdichtigkeit, Wandstaerken, Bounding Box, Dreiecksanzahl).
3. **Preiskalkulation (Optional / Kannziel)**: Berechnung basierend auf Materialvolumen und Druckzeit.
4. **Auftrags- und Statusverwaltung**: Transparenter Workflow vom Upload ueber den Druck bis zur Fertigstellung.

## Grenzen & Nichtziele
- Keine KI-Modellierung oder Bildgenerierung.
- Keine Tutorials oder Anleitungen zur 3D-CAD-Konstruktion.
- Keine Entwicklung oder Modifikation von 3D-Drucker-Hardware.
