---
title: Projektdateien
description: Bewahre die Automatisierungen, Leitfäden, Panels und einige Einstellungen eines Repositorys neben seinem Code auf, in einem Ordner .infinitary, damit alle, die daran arbeiten, sie teilen.
---

Ein Repository kann einige seiner eigenen Einstellungen, seine Automatisierungen, seine Leitfäden und seine Panels neben seinem Code aufbewahren, in einem Ordner `.infinitary` ganz oben.
Alle, die das Repository zu Infinitary hinzufügen, teilen dann seine Einstellungen, Automatisierungen, Leitfäden und Panels, und eine Änderung daran wird geprüft und zusammengeführt wie jede andere Änderung.
Infinitary liest den Ordner nur aus dem Standard-Branch des Repositorys, deshalb ändert eine Bearbeitung in einem anderen Branch, oder eine noch nicht committete, nichts.
Eine Datei kann eine Einstellung, eine Automatisierung, einen Leitfaden oder ein Panel beschreiben, aber nie etwas für dich freigeben: Eine neue Automatisierung, ein neuer Leitfaden und ein neues Panel warten jeweils, bis du sie einschaltest.

## Der Ordner {#the-folder}

```
.infinitary/
  settings.json
  rules/
    weekly-tidy.json
    weekly-tidy.md
  runbooks/
    release/
      runbook.json
      firstmate.md
  panels/
    deploys/
      manifest.json
      panel.tsx
```

- `settings.json` legt die eigenen Einstellungen des Repositorys fest.
- Jede Automatisierung ist ein Dateipaar in `rules`: eine `.json`-Datei mit ihrem Namen und wann sie läuft, und eine `.md`-Datei mit ihrer Nachricht.
- Jeder Ordner in `runbooks` ist ein Leitfaden für das Projekt.
- Jeder Ordner in `panels` ist ein Panel für das Projekt.

Infinitary liest keine andere Datei im Ordner und nennt jede andere Datei, die es dort findet, auf der Seite des Projekts.
Jede Datei ist optional, und jede Datei außerhalb von `runbooks` und `panels` enthält höchstens 64 KB Text.

## Einstellungen {#settings}

`settings.json` kann vier der Einstellungen auf der Seite eines Projekts unter **Einstellungen → Projekte** festlegen.
Jede ist optional:

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-settings.schema.json",
  "scope": "The website and its blog.",
  "rigor": "reviewed",
  "requireChecks": true,
  "workingBranch": "staging"
}
```

- `scope` ist der **Umfang** des Projekts: welche Arbeit hineingehört, so wie dein erster Offizier es liest, in höchstens 4.000 Zeichen.
- `rigor` ist seine **Sorgfalt**: `quick`, `standard` oder `reviewed`, für **Schnell**, **Standard** oder **Sorgfältig**.
  Neue Aufgaben im Projekt beginnen mit dieser Sorgfalt.
- `requireChecks` ist **Überprüfungen für Pull Requests verlangen**.
  `false` sagt, dass das Repository keine Überprüfungen für seine Pull Requests ausführt, deshalb werden seine Änderungen zusammengeführt, ohne auf Überprüfungen zu warten.
- `workingBranch` ist sein **Arbeitsbranch**: der Branch, von dem neue Arbeit ausgeht und in den sie geht.
  Die Datei selbst wird weiterhin vom Standard-Branch gelesen.

Eine Einstellung, die die Datei nennt, steht auf der Seite des Projekts mit der Datei und der Version, aus der sie stammt, und ändert sich nur in der Datei.
Eine Einstellung, die die Datei weglässt, änderst du weiter in den Einstellungen, und wenn du eine Einstellung aus der Datei entfernst, gilt wieder der Wert, den die Einstellungen behalten haben.
In einem Projekt mit mehreren Repositorys legt die Datei jedes Repositorys nur dessen eigene Einstellungen fest.

## Automatisierungen {#automations}

Jede Automatisierung besteht aus zwei Dateien mit demselben Namen, ihrem Schlüssel: Kleinbuchstaben und Ziffern in Wörtern, die mit Bindestrichen verbunden sind, wie `weekly-tidy`, höchstens 64 Zeichen.

`rules/weekly-tidy.json` gibt ihren Namen an, höchstens 80 Zeichen, und wann sie läuft:

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-rule.schema.json",
  "name": "Weekly tidy",
  "when": {
    "kind": "weekly",
    "days": ["monday"],
    "times": ["09:00"],
    "timeZone": "Europe/Berlin"
  }
}
```

`rules/weekly-tidy.md` ist ihre Nachricht, so wie dein erster Offizier sie bekommt:

```md
List the tasks in this project that waited over a week.
Say which ones to drop.
```

`when` nimmt eine von vier Arten, dieselben Zeitpläne, die **Einrichtung** anbietet, außer **Wenn etwas passiert**:

| Art | Felder | Beispiel |
| --- | --- | --- |
| `every` | `minutes`, mindestens 15 | `{ "kind": "every", "minutes": 60 }` |
| `daily` | `times` und optional `timeZone` | `{ "kind": "daily", "times": ["09:00", "17:30"] }` |
| `weekly` | `days`, `times` und optional `timeZone` | `{ "kind": "weekly", "days": ["monday", "thursday"], "times": ["08:00"] }` |
| `once` | `at`, ein Datum und eine Uhrzeit mit ihrem Versatz | `{ "kind": "once", "at": "2027-03-01T09:00:00+01:00" }` |

- Uhrzeiten stehen im 24-Stunden-Format, wie `"17:30"`, und zwei Uhrzeiten eines Tages liegen mindestens 15 Minuten auseinander.
- Tage werden auf Englisch und kleingeschrieben angegeben, von `"sunday"` bis `"saturday"`.
- `timeZone` ist ein Name wie `"America/New_York"`.
  Ohne ihn läuft eine tägliche oder wöchentliche Automatisierung in der Zeitzone des Computers, auf dem dein erster Offizier lebt.

Infinitary zeigt jede Automatisierung unter **Einstellungen → Automatisierung** mit der Datei und der Version, aus der sie stammt.
Eine neue beginnt als Entwurf und läuft erst, wenn du sie einschaltest, wie jede Automatisierung (siehe [Einschalten](/de/automation/#turn-it-on)).
**Einrichtung** zeigt ihren Namen, ihre Zeiten und ihre Nachricht, bearbeitet sie aber nicht: Ändere stattdessen ihre Dateien.
Pausieren und fortsetzen kannst du sie weiterhin.
Um sie zu löschen, entferne beide Dateien aus dem Standard-Branch.

## Leitfäden {#runbooks}

Jeder Ordner in `runbooks`, etwa `runbooks/release/`, ist ein Leitfaden für das Projekt, zu dem das Repository gehört.
Er wird geschrieben wie jeder Leitfaden, den du erstellst (siehe [Eigene erstellen](/de/runbooks/#make-your-own)): eine `runbook.json`, deren `id` der Name des Ordners ist, und die Dateien, die sie nennt.
Ein Leitfaden-Ordner enthält höchstens 400 Dateien und 8 MB.
Ein Repository bringt höchstens 20 Leitfäden mit.

Ein Leitfaden aus einem Repository leitet nur sein eigenes Projekt an, deshalb darf seine `runbook.json` weder `wakes`, `offers`, `startsOff`, `projects` noch `naming` nennen.
Sie darf in `replaces` einen mitgelieferten Leitfaden nennen: Solange deiner an ist, leitet dieser mitgelieferte in diesem Projekt niemanden an und leitet deine anderen Projekte weiterhin an.
Panels, die sie nennt, werden in diesem Projekt angezeigt, solange der Leitfaden an ist, und seine Karte nennt, was jedes davon liest und tut.

Ein neuer Leitfaden kommt ausgeschaltet an und leitet niemanden an.
Schalte ihn unter **Einstellungen → Leitfäden** bei **Aus deinen Projekten** ein und wähle **Hinzufügen** auf der Karte, die das Repository, die Version, worauf er zugreift und jeden mitgelieferten Leitfaden nennt, den er ausschaltet.
Infinitary behält eine Kopie dieser Version, und nur die Kopie leitet jemanden an: deinen ersten Offizier und die Crew der Aufgaben dieses Projekts.

## Panels {#panels}

Jeder Ordner in `panels`, etwa `panels/deploys/`, ist ein Panel für das Projekt, zu dem das Repository gehört.
Er enthält eine `manifest.json` und eine `panel.tsx`, wie jedes hinzugefügte Panel, ohne `name` oder `version`, denn das Repository ist sein Ersteller und jeder Commit eine Version.
Ein Panel-Ordner darf keine `server.ts` enthalten: Ein Panel aus einem Projekt führt in Infinitary keinen eigenen Code aus, und der Ordner wird auf der Seite des Projekts genannt.
Ein Repository bringt höchstens 20 Panels mit, und der Name eines Ordners besteht aus kleingeschriebenen Wörtern, die mit Bindestrichen verbunden sind.

Ein neues Panel kommt ausgeschaltet an und wird nirgends angezeigt.
Schalte es unter **Einstellungen → Panels** bei **Aus deinen Projekten** ein und wähle **Hinzufügen** auf der Karte, die das Repository und die Version nennt und sagt, was das Panel liest, welche Dienste es erreicht, ob es Aufgaben verschiebt und welche Einstellungen es ändert.
Infinitary behält eine Kopie dieser Version, zeigt sie nur in diesem Projekt und behält, wozu du zugestimmt hast.
Wie es angezeigt wird, steht unter [Panels aus deinen Projekten](/de/panels/#panels-from-your-projects).

## Wann eine Änderung gilt {#when-a-change-takes-effect}

- Eine Änderung, die Infinitary zusammengeführt hat, gilt, sobald sie auf dem Standard-Branch ist, ob du auf ihre Karte zum Zusammenführen geklickt hast oder sie von selbst zusammengeführt wurde, wie es die Einstellungen deines Projekts oder eine Vorgabe erlauben.
  Kommt sie vom Arbeitsbranch in einem einzigen zusammengefassten Commit dorthin, wartet sie stattdessen auf **Übernehmen**.
  Sie wartet auch auf **Übernehmen**, wenn der Host des Projekts einen Push zusammengeführt hat, der nach der Freigabe des Zusammenführens kam.
- Jede andere Änderung wartet, etwa eine, die jemand anderes außerhalb von Infinitary zusammengeführt hat, oder eine, die direkt in den Standard-Branch gepusht wurde.
  Die Seite des Projekts oder die Seite der Automatisierung zeigt **Vorher**, **Nachher** und **Übernehmen** und behält, was du freigegeben hast, bis du **Übernehmen** wählst.
- Wenn du ein Repository hinzufügst, dessen Ordner schon etwas festlegt, warten seine Einstellungen auf **Übernehmen**, seine Automatisierungen kommen als Entwürfe an, und seine Leitfäden kommen ausgeschaltet an.
- Für einen Leitfaden gilt dieselbe Regel: Eine Änderung, die auf dich wartet, zeigt jede geänderte Datei unter **Aus deinen Projekten** in **Einstellungen → Leitfäden**, mit **Vorher**, **Nachher** und **Übernehmen**, und die Version, die du hinzugefügt hast, leitet weiter an, bis du **Übernehmen** wählst.
- Für ein Panel gilt dieselbe Regel, solange die neue Version nicht mehr liest und tut, als du erlaubt hast.
  Eine Version, die mehr verlangt, gilt nie durch ein Zusammenführen: Die Version, die du hinzugefügt hast, wird weiter angezeigt, ihr Punkt sagt, dass eine neuere Version mehr verlangt, und **Erlauben** dort oder unter **Einstellungen → Panels** zeigt die Karte erneut.
- Wenn du ein Repository in ein anderes Projekt verschiebst, sind seine Leitfäden und Panels dort aus, bis du sie erneut hinzufügst, und wenn du das Repository entfernst, enden sie sofort und die gespeicherten Daten seiner Panels werden gelöscht.

Bevor du eine Änderung am Ordner zusammenführst, sagt ihre Karte zum Zusammenführen, was das Zusammenführen bewirkt, etwa „Das Zusammenführen setzt die Sorgfalt dieses Repositorys auf Sorgfältig.“

## Was in den Einstellungen bleibt {#what-stays-in-settings}

Eine Datei kann nie eine Automatisierung einschalten, Arbeit freigeben oder erweitern, was jemand darf.
Tags, **Wohin Änderungen gehen**, **Vor dem Zusammenführen fragen**, **Hinweis zeigen, wenn Arbeit von selbst zusammengeführt wird**, **Entscheidungskarten**, das Kostenlimit, Geheimnisse, der Computer, auf dem ein Projekt läuft, und **Läuft in** bleiben in den Einstellungen.
Eine Datei, die eines davon nennt, wird nicht verwendet, und die Seite des Projekts nennt die Einstellung, die sie festlegen wollte.

## Wenn eine Datei ein Problem hat {#when-a-file-has-a-problem}

Eine Datei, die Infinitary nicht verwenden kann, etwa weil sie kein gültiges JSON ist, eine Einstellung nennt, die es nicht kennt, eine Automatisierungsdatei ohne ihr Gegenstück hat, eine leere Nachricht hat oder öfter als alle 15 Minuten läuft, wird auf der Seite des Projekts unter **Einstellungen → Projekte** genannt, mit der Version, die Infinitary gelesen hat.
Dein erster Offizier sagt es dir außerdem in einem Hinweis, einmal für jede Version mit einem Problem.
Ein Problem hält nur seine eigene Datei zurück: Eine Automatisierung behält ihre zuletzt übernommene Version, die Einstellungen behalten ihre, und alles andere im Ordner gilt weiter.

## Eine Datei beim Schreiben prüfen {#check-a-file-as-you-write-it}

Ein Editor, der JSON Schema versteht, wie Visual Studio Code, prüft eine Datei und schlägt ihre Felder vor, wenn die Datei ihr Schema in `$schema` nennt:

- `https://docs.getinfinitary.com/schemas/project-settings.schema.json` für `settings.json`
- `https://docs.getinfinitary.com/schemas/project-rule.schema.json` für die `.json`-Datei jeder Automatisierung
- `https://docs.getinfinitary.com/schemas/project-runbook.schema.json` für die `runbook.json` jedes Leitfadens

## Weiter {#next}

- [Projekte](/de/projects/): ein Projekt hinzufügen und wählen, wie seine Änderungen zusammengeführt werden.
- [Automatisierung](/de/automation/): eine Nachricht nach Zeitplan ausführen.
