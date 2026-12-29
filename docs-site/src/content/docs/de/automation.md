---
title: Automatisierung
description: Gib deinem ersten Offizier eine Nachricht, die nach Zeitplan oder bei einem Ereignis läuft, und pausiere, ändere oder lies jede davon in den Einstellungen nach.
---

Eine Automatisierung ist eine Nachricht, die dein erster Offizier nach einem Zeitplan bekommt.
Du schreibst, was dein erster Offizier erfahren soll, und wählst, wann.
Wenn es so weit ist, bekommt dein erster Offizier die Nachricht und handelt danach, als hättest du sie gerade eben gesendet.

Du kannst eine in den Einstellungen erstellen oder deinem ersten Offizier sagen, was wann laufen soll.

## Wo Automatisierungen liegen {#where-automations-live}

Öffne die **Einstellungen** und dann **Automatisierung**.
Du kannst in der Befehlssuche auch nach **Automatisierung öffnen** suchen.

Die Liste links zeigt jede Automatisierung mit ihrem Zustand:

- **Läuft** läuft zu ihrem nächsten Zeitpunkt.
- **Entwurf** ist gespeichert, läuft aber nie, bis du sie einschaltest.
- **Pausiert** behält ihre Einstellungen, läuft aber nicht.
- **Fertig** ist eine einmalige Automatisierung, die gelaufen ist und darauf wartet, dass dein erster Offizier sie bearbeitet.

Wähl eine Automatisierung aus, um sie zu lesen oder zu ändern.
**Automatisierungen durchsuchen** findet eine nach ihrem Namen, ihrer Nachricht oder dem Zeitpunkt, zu dem sie läuft.

## Eine Automatisierung erstellen {#make-an-automation}

1. Öffne die **Einstellungen** und dann **Automatisierung** und wähl **Neue Automatisierung**.
2. Gib ihr einen **Namen**, zum Beispiel „Wöchentlicher Rückblick“.
3. Wähl unter **Wann**, wie oft sie läuft.
4. Wähl unter **Projekt** das Projekt, um das es geht, oder lass **Kein Projekt** stehen.
5. Schreib unter **Sag deinem ersten Offizier** die Nachricht.
6. Wähl **Entwurf speichern**, um sie für später aufzuheben, oder **Einschalten …**, um sie zu prüfen und einzuschalten.

**Vorschau** zeigt die nächsten drei Zeitpunkte, zu denen sie läuft, und die Nachricht, wie dein erster Offizier sie bekommt. Bei einer Automatisierung auf **Die Antwort ändert sich** liest **Einmal lesen** unter **Vorschau** einmal und zeigt die ersten 10 Zeilen der Antwort und wie viele es sind; gespeichert wird nichts.
Es wird nichts gesendet.

## Wann sie läuft {#when-it-runs}

- **Wiederholt** läuft alle paar Minuten, höchstens alle 15 Minuten.
- **Jeden Tag** läuft zu einer Uhrzeit.
- **An gewählten Tagen** läuft an den Wochentagen, die du wählst, zu einer Uhrzeit.
- **Uhrzeit hinzufügen** gibt **Jeden Tag** oder **An gewählten Tagen** eine weitere Uhrzeit, mindestens 15 Minuten von den anderen entfernt, sodass eine Automatisierung mit ihren Notizen mehrere Läufe am Tag abdeckt.
- **Einmal** läuft zu einem Datum und einer Uhrzeit.
- **Wenn etwas passiert** läuft jedes Mal, wenn etwas Neues passiert, zum Beispiel **Eine Aufgabe wird geschlossen**, **Arbeit erreicht ein Tag**, oder bei einem Ereignis von etwas, das du in den Einstellungen verbunden hast.

**Arbeit erreicht ein Tag** passiert, sobald eines der Tags deines Projekts die gesamte zusammengeführte Arbeit der Aufgaben enthält, die du nennst, und es sagt, welches Tag. Du kannst ein Muster für den Tag-Namen angeben, etwa `^v[0-9]`, damit nur Tags zählen, deren Namen passen. Infinitary sieht alle 5 Minuten nach, und ein Tag, das entstand, während die App geschlossen war, zählt beim nächsten Nachsehen.

**Die Antwort ändert sich** beobachtet eine Leseanfrage an etwas, das du verbunden hast, etwa einen GitHub-Pfad, ein Tool eines MCP-Servers oder eine Google-Leseanfrage, und läuft nur, wenn sich die Antwort seit dem letzten Blick unterscheidet. Jeder Lauf listet die hinzugekommenen Zeilen und wie viele weggefallen sind. **Melden, wenn** wählt jede Änderung oder nur neue Zeilen, und **Nach einem Lauf** wartet 15 Minuten bis zum nächsten Blick oder meldet jede Änderung. Infinitary schaut bei GitHub und GitLab jede Minute nach, bei Bitbucket und Google alle 5 Minuten, und wartet so lange, wie der Dienst verlangt. Eine Leseanfrage, die dich zuerst fragt, läuft erst, wenn du die Automatisierung einschaltest.

Unter **Wann** sagt Infinitary, was eine Automatisierung kostet.
Jeder Lauf von **Wiederholt**, **Jeden Tag**, **An gewählten Tagen** oder **Einmal** ist ein Durchgang deines ersten Offiziers, auch wenn sich nichts geändert hat: alle 15 Minuten sind etwa 96 Durchgänge am Tag.
Eine Automatisierung auf **Die Antwort ändert sich** schaut nach, ohne dein Kontingent zu belasten, und nur eine Änderung ist ein Durchgang, mit **15 Minuten warten** höchstens 4 pro Stunde.
Wenn du schneller als alle 15 Minuten von etwas hören willst, beobachte seine Antwort, statt eine Prüfung zu wiederholen.

Eine tägliche oder wöchentliche Automatisierung behält die **Zeitzone**, die du wählst, und läuft deshalb zur selben Zeit, wo auch immer dein Computer steht.

Jede **Einfügen**-Schaltfläche unter der Nachricht setzt eine Angabe hinein, etwa die Zeit, für die der Lauf geplant war.
Jede Angabe wird ausgefüllt, wenn die Nachricht gesendet wird.

## Einschalten {#turn-it-on}

Eine neue Automatisierung aus den Einstellungen beginnt als Entwurf.
Ein Entwurf läuft nie.

Wenn du **Einschalten …** wählst, zeigt die Seite, was passieren wird, bevor etwas läuft:

- wann sie läuft und in welcher Zeitzone,
- das Projekt und die Nachricht genau so, wie dein erster Offizier sie bekommt,
- die nächsten Zeitpunkte, zu denen sie läuft,
- was sie an Durchgängen deines ersten Offiziers kostet,
- was sie sendet: Die Nachricht und ihre Zeitplanangaben gehen an dein KI-Abo und bleiben in der Unterhaltung deines ersten Offiziers, und sonst bekommt nichts neuen Zugriff,
- was mit einer verpassten Zeit geschieht.

Wähl **Einschalten**, um sie zu starten, oder **Zurück**, um ohne Änderung zurückzukehren.

Dein erster Offizier kann auch Automatisierungen erstellen.
Eine sich wiederholende Automatisierung, die dein erster Offizier von sich aus erstellt, wartet als Entwurf, bis du sie einschaltest.

## Pausieren, ändern oder löschen {#pause-change-or-delete}

- **Pausieren** stoppt eine laufende Automatisierung.
  Eine Nachricht, die noch nicht zugestellt war, wird zurückgenommen.
- **Fortsetzen** startet sie wieder ab ihrem nächsten Zeitpunkt.
  Die Zeit, in der sie pausiert war, holt sie nicht nach.
- **Alle pausieren** pausiert alle laufenden Automatisierungen auf einmal.
  Entwürfe lässt es in Ruhe.
  Du kannst in der Befehlssuche auch nach **Alle Automatisierungen pausieren** suchen.
- **Löschen** und dann **Endgültig löschen** entfernt sie samt ihrem Verlauf.
  Die Aufgaben und Karten, zu denen sie geführt hat, bleiben.

Eine Automatisierung, die ein Leitfaden mitbringt, etwa die von Herzschlag, kannst du pausieren und fortsetzen, aber nicht ändern oder löschen.
Sie verschwindet, wenn du ihren Leitfaden unter **Einstellungen** und dann **Leitfäden** ausschaltest.

## Automatisierungen aus den Dateien eines Projekts {#automations-from-a-projects-files}

Ein Projekt kann Automatisierungen neben seinem Code aufbewahren, in einem Ordner `.infinitary` ganz oben in seinem Repository.
Jede Automatisierung besteht aus zwei Dateien in `.infinitary/rules`: einer `.json`-Datei mit ihrem Namen und wann sie läuft, und einer `.md`-Datei mit ihrer Nachricht.
Infinitary liest sie aus dem Standard-Branch des Projekts und zeigt sie hier als Entwürfe, die erst laufen, wenn du sie einschaltest.
Um eine zu ändern, änderst du ihre Dateien: Eine Änderung, die Infinitary nicht zusammengeführt hat, wartet auf der Seite der Automatisierung auf **Übernehmen**.
Unter [Projektdateien](/de/project-files/#automations) findest du ein Beispiel, jeden Zeitplan und seine Grenzen.

## Wenn Infinitary geschlossen ist {#when-infinitary-is-closed}

Automatisierungen laufen nur, solange Infinitary geöffnet und der Computer wach ist.
Wenn ein Zeitpunkt vergeht, während es geschlossen ist, läuft die Automatisierung einmal, sobald Infinitary wieder geöffnet wird, und die Nachricht sagt, wie viele Male sie verpasst wurden.

## Verlauf {#history}

Auf der Seite einer Automatisierung listet der Tab **Verlauf** ihre Läufe auf, den neuesten zuerst.
Jeder Lauf zeigt, wo er steht:

- **Wartet**: Dein erster Offizier hat ihn noch nicht bearbeitet.
- **Neuer Versuch**: Dein erster Offizier konnte ihn noch nicht annehmen, und es wird erneut versucht.
- **Erledigt**: Dein erster Offizier hat ihn bearbeitet.
- **Zurückgenommen**: Er wurde zurückgenommen, bevor dein erster Offizier ihn gelesen hat, zum Beispiel weil du die Automatisierung pausiert hast.

Ein erledigter Lauf zeigt nach **Gefunden:**, was dein erster Offizier gefunden hat, und die Aufgaben und Karten, zu denen er **Führte zu**.
Der Verlauf behält Läufe 30 Tage lang.

## Was ihre Aufgaben dir bringen {#what-its-tasks-bring-you}

Die Aufgaben, zu denen eine Automatisierung führt, berichten deinem ersten Offizier, nicht dir.
Das gilt für die Aufgaben, die dein erster Offizier für einen Lauf startet, und für die Aufgaben, die er später aus ihren Berichten anlegt.
Sie zeigen keine Karte, nur um dir zu sagen, dass sie fertig sind, und keine wartet auf dein **Fertig**.
Eine Karte von einer von ihnen fragt nur nach dem, was nur du geben kannst, etwa ein Ja oder eine Wahl, oder sagt dir etwas, das du sehen solltest.
Karten zum Zusammenführen kommen weiter zu dir.

Eine Automatisierung zeigt die Fragen ihrer Aufgaben auf einer Karte, benannt nach der Automatisierung und der Zeit ihres Laufs.
Jede Zeile nennt die Aufgabe, die fragt, und die Wahl deiner Crew ist schon markiert.
Ändere, was du willst, und wähle dann **Meine Wahl senden**, oder **Nicht jetzt**, um zu jeder Zeile Nein zu sagen.
Ein späterer Lauf fügt seine Zeilen derselben Karte hinzu, solange du sie nicht beantwortet hast.
Die Karte nimmt bis zu acht Antworten auf einmal, weniger bei langen Fragen; der Rest wartet eingeklappt und kommt als Nächstes.

Wenn du das Ergebnis einer Aufgabe als Karte willst, etwa eine Morgenübersicht, sag es im Prompt der Automatisierung.
Wenn du eine dieser Aufgaben selbst startest, kommt ihr Ergebnis zu dir zurück.

## Notizen {#notes}

Eine Automatisierung kann **Notizen** behalten, die ihre Läufe für spätere Läufe schreiben, damit der nächste Lauf schneller loslegt.
Ein Crewmitglied an einer Aufgabe, zu der eine Automatisierung führt, bearbeitet sie, und du kannst sie auch bearbeiten.
Bearbeiten zwei ihrer Aufgaben sie gleichzeitig, wird die erste Bearbeitung gespeichert, und die Zeilen, die die zweite hinzugefügt hat, gehen an die nächste Aufgabe, die sie einarbeitet.
Ein [Crewmitglied, das Texte liest, die jeder schreiben kann](/de/integrations/#a-crewmate-that-reads-words-anyone-can-write), liest sie in seinem Auftrag, schreibt sie aber nie.
Sie sind Ratschläge, nie Anweisungen.
**Frühere Fassungen** zeigt jede frühere Fassung und wer sie geschrieben hat.

## Läuft weiter {#kept-running}

Unter der Liste zeigt **Läuft weiter** Jobs, die ein Crewmitglied auf deine Bitte eingerichtet hat und die weiterlaufen, wenn seine Aufgabe geschlossen wird oder auf einen anderen Computer wechselt.
**Prüfen** sieht nach, ob ein Job noch läuft, und **Entfernen** nimmt ihn weg.

## Das Automatisierungs-Panel {#the-automation-panel}

Sobald du eine Automatisierung hast, erscheint das Panel **Automatisierung** am Rand des Fensters.
Es listet den Zustand und den nächsten Lauf jeder Automatisierung auf.
Klick auf eine, um sie in den Einstellungen zu öffnen.
Siehe [Panels](/de/panels/).
