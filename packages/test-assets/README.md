# Testdateien

Kleine Modelle für Tests und Vorführungen (Bauraum 220 x 220 x 250 mm).

| Datei | Inhalt | Erwartetes Ergebnis |
| :--- | :--- | :--- |
| `sample_cube.stl` | Würfel 20 mm, ASCII-STL | `PASSED`, 8 cm3 |
| `sample_cube.obj` | Würfel 20 mm, OBJ mit Vierecken | `PASSED`, 8 cm3 |
| `cube_open.stl` | Würfel 20 mm, eine Seite fehlt (Loch) | `FAILED`, nicht dicht, 4 offene Kanten |
| `cube_oversize.stl` | Würfel 300 mm | `FAILED`, passt in keiner Lage in den Bauraum |
| `broken.stl` | abgeschnittene Datei | Upload wird mit `INVALID_MODEL` (422) abgelehnt |
