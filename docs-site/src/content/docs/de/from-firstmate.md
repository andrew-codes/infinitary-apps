---
title: Von kunchenguid/firstmate umziehen
description: Übernimm Projekte, geplante Aufgaben, feste Vorgaben und Geheimnisdateien aus einem kunchenguid/firstmate-Ordner in Infinitary, ohne diesen Ordner zu verändern.
---

Wenn du deine Projekte bisher mit [kunchenguid/firstmate](https://github.com/kunchenguid/firstmate) im Terminal geführt hast, kann Infinitary dein Setup in zwei Schritten übernehmen.
Dein `kunchenguid/firstmate`-Ordner wird nie verändert, sodass er während und nach dem Umzug weiterarbeitet.

## So läuft ein Umzug ab {#how-a-move-works}

1. Drück unter den Einstiegen beim ersten Start **Meine Projekte übernehmen**, in den Einstellungen → **Projekte** **Ein kunchenguid/firstmate-Setup übernehmen** (oder führe den gleichnamigen Befehl aus) oder bitte deinen Ersten Offizier direkt und nenne den Pfad zu deinem `kunchenguid/firstmate`-Ordner.
   Auf dem Computer deines Ersten Offiziers öffnen die Schaltflächen und der Befehl die Ordnerauswahl und entwerfen die Bitte mit dem Pfad dieses Ordners im Nachrichtenfeld, ohne sie abzuschicken.
2. Ein Crewmitglied liest diesen Ordner und alle lokalen Second-Mate-Ordner ohne eine Datei zu ändern und meldet die gefundenen Projekte.
3. Dein Erster Offizier schlägt diese Projekte auf der eigenen Projekt-Einrichtungskarte von Infinitary vor.
   Wähle aus, was hinzugefügt wird, und passe die Einstellungen einzelner Projekte vor dem Bestätigen an.
4. Sobald die Projekte hinzugefügt sind, zeigt das Crewmitglied eine Karte für den Rest: geplante Aufgaben je Projekt, feste Vorgaben als Richtlinien, Geheimnisdateien nach Pfad und laufende Arbeit.
5. Wähle **Bring these over**, um die ausgewählten Aufgaben anzulegen, die ausgewählten Richtlinien zu speichern und für jede gewählte Datei eine Geheimnis-Übernahme zu starten.

Wenn du keinen Ordner genannt hast, fragt dein Erster Offizier in einer Zeile nach dem Pfad und durchsucht nie deine Festplatte.

## Was übernommen wird {#what-comes-over}

- **Projekte**: Jedes registrierte Projekt mit lokalem Klon wird ein Projekt unter Einstellungen → **Projekte**, mit vorgeschlagenen Einstellungen für Auslieferung, Zusammenführen und Sorgfalt anhand seines Modus in `kunchenguid/firstmate`.
  Ein sauberer Klon mit Remote landet als frischer Klon in deinem Projekte-Ordner; ein Projekt ohne Remote oder mit rein lokalen Änderungen wird an seinem Ort verknüpft und entsprechend markiert.
- **Geplante Aufgaben**: Einträge in der Warteschlange werden geplante Aufgaben samt Abhängigkeiten und Notizen, und Punkte, die auf deine Entscheidung warten, werden Planungsaufgaben, die dich per Karte fragen.
- **Feste Vorgaben**: Vorgaben aus `data/captain.md` und Zuständigkeiten von Second Mates werden einzeln angeboten, damit du entscheidest, was als feste Richtlinie gilt.
  Eine Vorgabe, die Agenten ohne Rückfrage handeln ließe, ist nie vorausgewählt.
- **Geheimnisdateien**: `.env`-Dateien werden nur über ihren Pfad angeboten und während des Umzugs nie geöffnet.
  Jede angekreuzte Datei startet eine eigene Aufgabe über [Geheimnisse](/de/secrets/), in der du auswählst, welche Schlüssel übernommen werden, ohne dass ein Agent einen Wert sieht.

## Was dort bleibt {#what-stays-behind}

- **Laufende Arbeit**: Aktive Aufgaben in `kunchenguid/firstmate` bleiben standardmäßig dort, damit nie zwei Systeme gleichzeitig an demselben Branch oder Pull Request arbeiten.
  Wenn ein Branch vollständig gepusht ist, kannst du den dortigen Agenten auch selbst stoppen und Infinitary übernehmen lassen.
- **Verlauf und Berichte**: Erledigte Aufgaben, Archive und ältere Berichte bleiben in deinem `kunchenguid/firstmate`-Ordner.
- **Werkzeuge ohne Entsprechung**: Watcher, Session-Backends, Worktree-Pools und Abwesenheitsmodi werden durch die eigene Überwachung, Arbeitskopien und Begleit-App von Infinitary ersetzt.
- **Ordner auf anderen Computern**: Entfernte Second-Mate-Ordner über SSH werden genannt, aber nicht gelesen; füge diesen Computer unter [Deine anderen Computer](/de/your-other-computers/) hinzu, um auch ihn umzuziehen.

Das Beenden von `kunchenguid/firstmate` oder das Löschen seines Ordners bleibt immer dein eigener Schritt, sobald laufende Arbeit gelandet ist.

## Das Handbuch ausschalten {#turning-the-runbook-off}

Das Handbuch **Von kunchenguid/firstmate umziehen** ist unter Einstellungen → **Handbücher** standardmäßig eingeschaltet.
Schalte es dort aus, wenn du nicht von `kunchenguid/firstmate` umziehen möchtest; siehe [Handbücher](/de/runbooks/).
