---
title: Deine anderen Computer
description: Füge deine anderen Computer hinzu, damit du deinen ersten Offizier von jedem aus steuern kannst, sie die Arbeit deiner Projekte ausführen lassen kannst und eine Kopie behältst, die übernehmen kann.
---

Wenn Ihre Organisation den Fernzugriff auf einem verwalteten Computer deaktiviert, sind Erster Offizier und Crew nur über das lokale Fenster und die Befehlszeile erreichbar. Gekoppelte Geräte bleiben in der Liste und können sich nach Aufhebung der Richtlinie wieder verbinden.
Der erste Start von Infinitary bietet auf einem solchen Computer nur **Dieser Computer** an.

Dein erster Offizier lebt auf einem Computer.
Seine Aufgaben, Karten und Unterhaltung bleiben dort.
Von jedem Computer, den du hinzufügst, kannst du deinen ersten Offizier steuern, und jeder Computer, den du hinzufügst, kann die Arbeit eines Projekts ausführen.

Das alles findest du in den Einstellungen unter **Geräte**, bei **Deine Geräte**.
Öffne die Einstellungen mit ⌘, (Strg+, unter Linux und Windows).

## Der Computer, auf dem dein erster Offizier lebt {#the-computer-where-your-first-mate-lives}

Wähl einen Computer, der möglichst oft eingeschaltet bleibt.
Deine anderen Computer und dein Telefon brauchen ihn wach und mit geöffnetem Infinitary.
Beim ersten Start fragt Infinitary, wo dein erster Offizier wohnen soll: **Dieser Computer**, **Ein anderer Computer** oder **Einer, der schon läuft** (siehe [Der erste Start](/de/first-launch/)).
Du kannst deinen ersten Offizier später [umziehen](#move-your-first-mate).

Solange er schläft oder außer Reichweite ist:

- Ein anderer Computer zeigt den letzten Stand, den er gesehen hat, und sagt „Änderungen sind aus“.
  Eine Nachricht, die du dort tippst, wird nicht gesendet, und deine Worte bleiben im Nachrichtenfeld, bis dieser Computer wieder da ist.
- Automatisierungen laufen nur, solange Infinitary dort geöffnet und der Computer wach ist.
  Ein Lauf, der in der Zwischenzeit ausfällt, wird einmal nachgeholt, wenn er zurückkommt.

## Die Karte deiner Geräte {#the-map-of-your-devices}

Unter **Deine Geräte** zeichnen die Einstellungen → **Geräte** deine Geräte als Karte.

<img class="picture-dark" src="/pictures/devices-map-dark.webp" alt="Die Karte in den Einstellungen unter Geräte: „Dieser Computer“ mit dem Wort „Heimcomputer“ in der Mitte, darum build-box, MacBook Air, iPhone und iPad. Auf den Linien steht „Verbunden“, „Nicht erreichbar“ und in Orange „Kein Tailscale“; die Leiste darüber zeigt „3 von 4 verbunden“ und „2 von 5 mit Tailscale“ neben „Karte“ und „Liste“, und eine Legende darunter benennt jede Linie." width="1056" height="486" />
<img class="picture-light" src="/pictures/devices-map-light.webp" alt="Die Karte in den Einstellungen unter Geräte: „Dieser Computer“ mit dem Wort „Heimcomputer“ in der Mitte, darum build-box, MacBook Air, iPhone und iPad. Auf den Linien steht „Verbunden“, „Nicht erreichbar“ und in Orange „Kein Tailscale“; die Leiste darüber zeigt „3 von 4 verbunden“ und „2 von 5 mit Tailscale“ neben „Karte“ und „Liste“, und eine Legende darunter benennt jede Linie." width="1056" height="486" />

Der Computer, auf dem dein erster Offizier lebt, steht in der Mitte, mit dem Wort **Heimcomputer**, und deine anderen Computer und Telefone stehen um ihn herum.
Die Karte zeigt bis zu acht von ihnen auf einmal; sind es mehr, blättern **Zurück** und **Weiter** darunter um.
Eine Linie verbindet jedes Gerät mit der Mitte, und ihre Worte sagen, wie es um diese Verbindung steht:

- **Verbunden**, auf einer durchgezogenen Linie.
- **Verbindet**, auf einer gepunkteten Linie.
- **Nicht erreichbar**, auf einer unterbrochenen Linie.
- **Anmeldung läuft**, während sich dieses Gerät bei Tailscale anmeldet.
- **Kein Tailscale**, in Orange, wenn diese Verbindung Tailscale nicht nutzen kann (siehe [Integriertes Tailscale](#built-in-tailscale)).

Ein Gerät kann unter seinem Namen mehr sagen, etwa **Aktualisierung**, **Neustart**, **Verbunden · keine neue Arbeit**, wenn es ein Update braucht, bevor es neue Arbeit übernimmt, oder **Fenster verbunden · Arbeit nicht bereit**, solange Infinitary dort geöffnet ist und seine Arbeit noch nicht begonnen hat.
Die Leiste über der Karte zählt deine Geräte, etwa „3 von 4 verbunden“ und „2 von 5 mit Tailscale“; die zweite Zahl schließt den Computer ein, auf dem dein erster Offizier lebt.

Wähl ein Gerät aus, um seine Zeile unter der Karte zu zeigen, mit seinen Angaben, seinen Schaltern und seinem Menü.
Wenn du Geräte öffnest, ist der Computer ausgewählt, auf dem dein erster Offizier lebt.
Wo immer diese Seite die Zeile eines Computers nennt, wähl zuerst diesen Computer aus.

**Liste**, neben **Karte** oben rechts, zeigt alle Geräte auf einmal, jedes mit seinem Zustand in Worten, und behält das Gerät, das du ausgewählt hast.
Ein Fenster, das für die Karte zu schmal ist, zeigt stattdessen die Liste.
Über die Tastatur erreichst du mit der Tabulatortaste **Karte**, **Liste** und die Geräte; auf einem Gerät gehen die Pfeiltasten zum nächsten oder zum vorherigen, und die Eingabetaste wählt es aus.

## Einen Computer hinzufügen {#add-a-computer}

1. Öffne auf dem Computer, auf dem dein erster Offizier lebt, die Einstellungen → **Geräte**.
2. Drück **+ Einen Computer**.
3. Tipp die Adresse des anderen Computers ein und drück **Hinzufügen**.

Einen Computer über seine Adresse hinzuzufügen ist der Weg für den Anfang: Der Computer, auf dem dein erster Offizier lebt, hält den anderen dann aktuell und erreicht ihn von selbst, ohne dass du nach der Einrichtung dorthin musst.
Tipp die Adresse ein, die du mit SSH für den anderen Computer benutzt, etwa `you@mini.local`.
Dort muss die „Entfernte Anmeldung“ aktiviert sein; unter Linux sein SSH-Server.
Computer im selben Netzwerk stehen unter **In diesem Netzwerk**, du kannst also einen auswählen.
Du kannst auch deinen ersten Offizier bitten, einen Computer hinzuzufügen, und er empfiehlt die Adresse.

Auf einem neuen Mac oder einem neuen x64- oder ARM64-Linux-Computer zeigt der erste Start von Infinitary die Adresse, die du eintippst: Wähl **Einer, der schon läuft** und dann **Vom Computer deines ersten Offiziers einrichten**.
Es zeigt zuerst die Adresse des Computers, den du gerade nutzt, im privaten Netzwerk, etwa die von Tailscale, dann seine Adresse im lokalen Netzwerk, jeweils mit **Kopieren**.
Sobald der Computer, auf dem dein erster Offizier lebt, ihn hinzufügt, öffnet jenes Fenster deinen ersten Offizier von selbst, solange darin noch nichts eingerichtet wurde.
Ein Fenster, in dem du dich schon angemeldet, ein Projekt hinzugefügt oder mit seinem ersten Offizier gesprochen hast, behält seinen eigenen ersten Offizier, und ebenso ein Fenster neben einem Infinitary, das du selbst im Terminal gestartet hast.
War Infinitary auf jenem Computer geschlossen, als er hinzugefügt wurde, öffnet es beim nächsten Start deinen ersten Offizier, egal was darin eingerichtet wurde.
Ein Windows-PC tritt stattdessen mit **Link einfügen** bei, ebenfalls unter **Einer, der schon läuft**.

Unter der Adresse bietet **Kannst du dort „Entfernte Anmeldung“ nicht aktivieren?** zwei andere Wege.
Jeder fügt einen Computer hinzu, der kann, was die Schalter darüber sagen (siehe [Einen Computer hinzufügen, der nur Arbeit übernimmt](#add-a-computer-that-only-takes-work)).

**Einen Link dort in Infinitary einfügen**, wenn du an jenem Computer bist oder er ein Windows-PC ist.
Kopier den Link und öffne dann Infinitary auf dem anderen Computer zum ersten Mal.
Wenn dein erster Offizier fragt, wo er wohnen soll, wähl **Einer, der schon läuft**.
Wähl dann unter **Dein erster Offizier ist auf einem anderen Computer** die Option **Link einfügen**, füg den Link ein und drück **Weiter**.
Infinitary fragt einmal, ob du deinen ersten Offizier von dort aus steuern willst; drück **Von hier aus steuern**.

**Dort einen Befehl ausführen**, wenn du dort im Terminal tippen kannst, aber die „Entfernte Anmeldung“ aus ist.
Kopier den Befehl und führ ihn einmal im Terminal auf dem anderen Computer aus, als der Benutzer, der dessen Arbeit ausführen soll.
Er holt Infinitary von dem Computer, auf dem dein erster Offizier lebt, daher brauchen beide dasselbe Netzwerk.

Wenn dein erster Offizier auf einem Windows-PC lebt, bietet **+ Einen Computer** nur den Link und den Befehl an.

Ein Link oder Befehl funktioniert einmal, zehn Minuten lang, und du kannst vorher **Stoppen** drücken.
Du kannst auch vom anderen Computer aus beitreten: Wähl beim ersten Start **Einer, der schon läuft**, dann **Über die Adresse beitreten**, und tipp die Adresse des Computers ein, auf dem dein erster Offizier lebt.

## Deinen ersten Offizier von einem anderen Computer steuern {#control-your-first-mate-from-another-computer}

Sobald ein Computer beigetreten ist, zeigt Infinitary dort deinen ersten Offizier.
Oben im Fenster steht der Name dieses Computers hinter einem Punkt; bleib mit dem Zeiger auf dem Punkt, oder erreiche ihn mit Tab, um zu lesen, dass dieser Computer gesteuert wird.
Deine Karten, Aufgaben und Unterhaltung bleiben auf dem Computer, auf dem dein erster Offizier lebt.

Jeder Computer behält seine Einstellungen für Erscheinungsbild, Tastatur und Panels sowie seine Diktattaste, seinen Diktatschalter und sein eigenes Sprachmodell.
Deine eigenen Designs und Musikstile sind die Ausnahme: Jeder Computer zeigt dieselben, gespeichert auf dem Computer, auf dem dein erster Offizier lebt, und jeder Computer wählt weiterhin selbst, welches Design er trägt und welchen Stil er spielt.
Wenn du deinen ersten Offizier von einem Computer aus bittest, eine dieser Einstellungen zu ändern, liest und ändert er sie auf diesem Computer, sofern du keinen anderen nennst.
Die anderen Bereiche der Einstellungen werden auf dem Computer gelesen und geändert, auf dem dein erster Offizier lebt.
Ein Panel, das Einstellungen ändert, etwa **Bündel**, funktioniert dort auch: Die Einstellungen deines ersten Offiziers ändern sich auf dem Computer, auf dem er lebt, und das Aussehen des Computers, den du gerade nutzt, ändert sich auf ihm.
Unter Einstellungen → **Allgemein** kannst du **Bei Anmeldung starten** ändern oder **Deine Panels** nach einem Absturz wieder einschalten, auch wenn dort kein Fenster offen ist.

Um aufzuhören, öffne auf diesem Computer die Einstellungen → **Geräte** und drück **Verlassen**.
Um einen Computer vom Computer deines ersten Offiziers abzutrennen, öffne sein Menü, die drei Punkte in seiner Zeile, und wähl **Entfernen**.
Ein Computer, der deinen ersten Offizier nur steuert, braucht einen neuen Link, um zurückzukommen.

## Über einen Webbrowser steuern {#control-from-a-web-browser}

Ein Browser, den du koppelst, zeigt dasselbe Fenster wie Infinitary, mit deinen Karten, Aufgaben und deiner Unterhaltung.
Er steuert deinen ersten Offizier wie ein anderer Computer.

1. Öffne auf dem Computer, auf dem dein erster Offizier lebt, die Einstellungen → **Geräte**.
2. Drück unter **Browser** auf **Über einen Webbrowser steuern**.
3. Drück auf diesem Computer **Öffnen**, oder kopier den Link dort in ein aktuelles Chrome, Edge, Firefox oder Safari.
   Scann auf einem anderen Gerät in deinem Tailscale-Netzwerk den Code oder öffne den zweiten Link.

Jeder Link funktioniert einmal, zehn Minuten lang.
Der Browser behält einen Schlüssel, der ihn nie verlässt, und braucht deshalb keinen Link mehr.

Um ihn von einem anderen Gerät aus zu öffnen, schalte **Integriertes Tailscale** unter Einstellungen → **Geräte** auf dem Computer ein, auf dem dein erster Offizier lebt, oder starte dort die Tailscale-App, und schalte MagicDNS und HTTPS in den DNS-Einstellungen von Tailscale ein.
Drück dann **Zertifikat abrufen**.
Das Zertifikat von Tailscale schreibt den Namen dieses Computers in öffentliche Zertifikatsprotokolle, die jeder lesen kann.
Solange integriertes Tailscale eingeschaltet ist, verwendet der zweite Link dessen eigenen Namen, der mit `infinitary-` beginnt.

Auf einem Handy oder in jedem Browserfenster, das schmaler als 960 Pixel ist, bekommst du die Bildschirme von Infinitary auf dem iPhone: **Übersicht**, **Aufgaben**, **Aktivität** und **Panels**, mit den Einstellungen oben.
Wisch über eine Karte, um die nächste zu sehen.

Ein Browser hat kein Diktat, keine Taste, die Karten über anderen Apps zeigt, und keine eigenen Updates.

Ein Browser kann dich über neue Karten und über Antworten auf deine Nachrichten benachrichtigen, auch wenn seine Seite geschlossen ist.
Öffne in diesem Browser die Einstellungen → **Geräte**, drück **Benachrichtigungen einschalten** und erlaube sie, wenn der Browser fragt.
Auf einem Handy findest du das in den Einstellungen → **Dieses Telefon** → **Mitteilungen**.
In der Zeile jedes Browsers steht, ob seine Benachrichtigungen an sind und wann zuletzt eine angezeigt wurde.
Nichts wird gesendet, solange du an einem Computer oder einer Seite bist, die deinen ersten Offizier zeigt.
Leg die Seite auf einem iPhone oder iPad zuerst über das Menü **Teilen** in Safari auf deinen Home-Bildschirm und kopple sie dort mit einem neuen Link aus **Über einen Webbrowser steuern**.

Um einen Browser abzutrennen, drück **Entfernen** in seiner Zeile; jeder Tab, den er offen hat, hält sofort an.

## Mehrere erste Offiziere behalten {#keep-several-first-mates}

Ein Computer kann mehrere erste Offiziere behalten, etwa seinen eigenen und einen auf einem anderen Computer, und sein Fenster zeigt jeweils einen.
Um einen hinzuzufügen, öffne die Einstellungen → **Geräte** und wähl unter **Weiteren ersten Offizier hinzufügen** **Link einfügen** oder **Über die Adresse beitreten**.
Deine anderen ersten Offiziere bleiben, und ein erster Offizier auf dem Computer, den du gerade nutzt, läuft weiter.
Beim ersten Start, bevor etwas eingerichtet wurde, ersetzt der Beitritt stattdessen den ersten Offizier des Computers, den du gerade nutzt, und die Frage vor dem Beitritt sagt, was passiert.
Ein Computer, der einen eigenen ersten Offizier hat oder Arbeit für einen ausführt, steuert die ersten Offiziere, die er hinzufügt, nur, und ihre Arbeit läuft dort nicht.

Bei mehr als einem nennt die obere linke Ecke des Fensters den gezeigten ersten Offizier.
Drück darauf oder auf ⌘I (Strg+I unter Linux und Windows), um zu wechseln: Das Menü listet jeden ersten Offizier und ob er von hier antwortet, dann **Weiteren ersten Offizier hinzufügen** und **Erste Offiziere verwalten**.
Jeder erste Offizier, den du behältst und der gerade nicht gezeigt wird, schickt seine Karten hierher als Mitteilungen, jede mit seinem Namen; klick auf eine, um diesen ersten Offizier und seine Karte zu zeigen.

Die Zeile jedes ersten Offiziers in Einstellungen → **Geräte** bietet **Verlassen**, ob er gezeigt wird oder nicht.
Verlässt du den gezeigten, zeigt das Fenster den, den du davor gezeigt hast.

## Einen Computer umbenennen {#rename-a-computer}

Jeder Computer, den du hinzufügst, dein Telefon und der Computer, auf dem dein erster Offizier lebt, können einen Namen tragen, den du wählst.
Öffne das Menü in seiner Zeile, die drei Punkte, und wähl **Umbenennen**, oder bitte deinen ersten Offizier, ihn umzubenennen.
Tipp den Namen ein und drück die Eingabetaste: Überall in Infinitary steht dann dieser Name, und sein eigener Name wählt ihn weiterhin aus, wenn du danach fragst.
Lass den Namen leer, um zu seinem eigenen Namen zurückzukehren.
Ein Name, den schon ein anderes deiner Geräte trägt, wird abgelehnt.

## Festlegen, was ein Computer kann {#choose-what-a-computer-can-do}

Jeder Computer in deiner Liste hat in seiner Zeile unter Einstellungen → Geräte Schalter unter **Was er kann**.
**Kann deinen ersten Offizier steuern**: Dort geöffnetes Infinitary zeigt deinen ersten Offizier und seine Karten.
Schaltest du ihn aus, werden die Fenster dieses Computers sofort getrennt; er bleibt in deiner Liste und führt weiter Arbeit aus.
**Kann Arbeit übernehmen**: Dort können neue Aufgaben starten.
Schaltest du ihn aus, enden die Aufgaben, die schon dort laufen, dort, keine neue Aufgabe startet dort, und seine Projekte laufen auf dem Computer, auf dem dein erster Offizier lebt.
Bevor ein Schalter ausgeht, wirst du gefragt, und schaltest du den letzten von **Kann deinen ersten Offizier steuern**, **Kann Arbeit übernehmen** und **Kann deinen ersten Offizier ausführen** (unten) aus, wirst du stattdessen gefragt, ob du den Computer entfernen willst.
Ein Schalter, den ein Computer nicht nutzen kann, bleibt aus und sagt, warum: Ein Telefon steuert zum Beispiel nur.

In jedem Fenster, das deinen ersten Offizier steuert, hat ein Computer, der Arbeit ausführt, zwei weitere Schalter:

- **Kann deinen ersten Offizier ausführen**: Er behält eine aktuelle Kopie deines ersten Offiziers, damit er [übernehmen](#take-over) kann.
- **Führt deinen ersten Offizier aus**: Dein erster Offizier läuft dort.
  Nur ein Computer führt ihn aus, und dieser Computer kann ihn immer steuern und ausführen.
  Schalte ihn für einen anderen Computer ein, um [deinen ersten Offizier dorthin umzuziehen](#move-your-first-mate).

Kein Schalter wartet auf einen anderen.
Auf dem Computer, der deinen ersten Offizier ausführt, fragt das Ausschalten von **Führt deinen ersten Offizier aus**, **Kann deinen ersten Offizier ausführen** oder **Kann deinen ersten Offizier steuern** zuerst, auf welchen Computer dein erster Offizier umzieht.

### Die Zeiten, zu denen ein Computer Arbeit übernimmt {#the-hours-a-computer-takes-work}

Unter **Kann Arbeit übernehmen** sagt jeder Computer, der Arbeit ausführt, auch der, auf dem dein erster Offizier lebt, wann er Arbeit übernimmt, die die App ihm von sich aus schickt: jederzeit oder nur zu den Zeiten, die du ihm gegeben hast.
**Zeiten ändern** öffnet sie an Ort und Stelle: Wähl die Tage, für jeden Zeitraum eine Uhrzeit bei **Von** und bei **Bis**, und drück **Zeiten speichern**; ein Ende vor dem Beginn reicht über Mitternacht hinaus.
**Jederzeit** löscht sie.
Du kannst deinem ersten Offizier auch in deinen eigenen Worten sagen, wann ein Computer Arbeit übernehmen soll, und er legt dieselben Zeiten nach deinen Worten fest.

Außerhalb seiner Zeiten schickt die App diesem Computer keine neue Aufgabe: Sie wählt einen anderen Computer, oder die Aufgabe wartet und sagt, wann die Zeiten des ersten Computers beginnen.
Arbeit, die schon dort ist, wenn seine Zeiten enden, zieht am Ende ihres Durchgangs auf einen anderen Computer um oder pausiert, bis die Zeiten wieder beginnen.
Eine Aufgabe, die du einem Computer namentlich schickst oder mit **Jetzt starten** startest, läuft weiterhin jederzeit los und läuft dort weiter, bis sie fertig ist.

### Einen Computer hinzufügen, der nur Arbeit übernimmt {#add-a-computer-that-only-takes-work}

**+ Einen Computer** zeigt dieselben zwei Schalter unter **Was er kann**, beide an, über der Adresse, dem Link und dem Befehl.
Um einen Computer hinzuzufügen, der nur die Arbeit deiner Projekte ausführt, schalte dort **Kann deinen ersten Offizier steuern** aus und füg ihn dann über seine Adresse, einen Link oder einen Befehl hinzu.
Um einen hinzuzufügen, der nur deinen ersten Offizier steuert, schalte stattdessen **Kann Arbeit übernehmen** aus.
Beide auszuschalten geht nicht: Schaltest du den aus, der noch an ist, geht der andere an.

Der Computer tritt mit nicht mehr bei, als du gewählt hast.
Sein Link sagt das dort, wo du ihn einfügst, und **Arbeit für ihn übernehmen** ersetzt **Von hier aus steuern**; der Befehl sagt es im Terminal; die Aktivität sagt es, wenn er beitritt.
Ein Computer, der schon einen eigenen ersten Offizier hat, kann nur beitreten, um deinen zu steuern, daher funktioniert ein Link, der nur Arbeit übernimmt, dort nicht.
Ob dein erster Offizier auf diesen Computer umzieht, wählst du nicht hier: Sobald er beigetreten ist, wählst du das in seiner Zeile.
Du kannst deinen ersten Offizier auch um einen Computer bitten, der nur Arbeit übernimmt; seine Karte öffnet **+ Einen Computer** mit diesem Schalter schon aus.

## Ein Computer, der Arbeit ausführt {#a-computer-that-runs-work}

Jeder Computer, den du hinzufügst, kann die Arbeit eines Projekts ausführen, ohne dass dort ein Fenster offen ist.
Er meldet sich bei seinen eigenen Abos an, und eine Aufgabe, die dort läuft, nutzt nur diese.
Melde ihn in den Einstellungen → **Intelligenz** bei einem Abo an, wo die Anmeldungen jedes Computers auf einem Tab mit seinem Namen stehen.
Gib ihm dann ein Projekt.

Öffne in den Einstellungen → **Projekte** ein Projekt und stell **Läuft auf** ein: **Automatisch**, **Dieser Computer**, also der Computer, auf dem dein erster Offizier lebt, oder einen von **Deine Computer**.
Solange dieser Computer außer Reichweite ist, warten die Aufgaben des Projekts und laufen nie stattdessen auf dem Computer, auf dem dein erster Offizier lebt.

Auch ein Projekt, das nur auf dem Computer liegt, auf dem dein erster Offizier lebt, kann auf deinen anderen Computern laufen.
Infinitary schickt diesem Computer den Verlauf des Projekts, und die Arbeit jeder Aufgabe kommt zurück und wird in den Ordner des Projekts gemergt.

Wenn die App den Computer für eine Aufgabe auswählt, können deine Vorgaben sagen, welcher Arbeit übernimmt, etwa „erledige Abrechnungsarbeit auf dem iMac“ oder „nicht, während ich ihn benutze“.
Sie liest sie, wenn die Aufgabe startet, und die Aufgabe wartet, solange eine Vorgabe neue Arbeit vorerst von einem Computer fernhält.
Einer Vorgabe dazu, ob jemand einen Computer benutzt, folgt sie nur, wenn eines deiner eigenen Modelle auswählt, nicht **Jev** oder ein anderes Entscheidungsmodell.
Ein Linux-Computer kann nicht erkennen, ob ihn gerade jemand benutzt.
Eine Aufgabe, die du mit **Jetzt starten** startest, startet trotzdem.
Einstellungen → **Geräte** zitiert die Vorgabe in der Zeile jedes Computers, und die **Aktivität** der Aufgabe sagt, welcher Vorgabe sie gefolgt ist.
Die Zeiten eines Computers sind seine eigene Einstellung, die oben beschrieben ist; eine Vorgabe, die Zeiten nennt, legt sie nicht fest.
Laufende Arbeit bleibt, wo sie ist, wenn jemand anfängt, ihren Computer zu benutzen.
Die Zeiten des Computers können sie weiterhin umziehen lassen oder pausieren, und ein aufwendiger Lauf, der 30 Minuten in der Warteschlange gewartet hat, kann sie weiterhin umziehen lassen.
Eine Aufgabe, die du auf einen Computer gelegt oder dort gehalten hast, bleibt, und ebenso eine, deren Umzug du nach dem Ende der Zeiten des Computers abgebrochen hast.
Verlangt eine Vorgabe etwas zu deinen Computern, das nichts befolgen kann, etwa wie viele Aufgaben einer übernimmt, sagt es dir dein erster Offizier.

Ein Computer kann auch als anderer Benutzer auf dem Computer Arbeit ausführen, auf dem dein erster Offizier lebt.
Drück **+ Als anderer Benutzer**, um seinen Befehl zu erstellen.

Wenn du einen Computer entfernst, der Arbeit ausführt, kommt seine nicht zusammengeführte Arbeit zuerst zurück.

**Infinitary neu starten** in der Zeile eines Computers startet Infinitary dort neu, als würdest du es beenden und öffnen, ohne dort etwas zu ändern.
Die Arbeit seiner Crew wird zuerst gesichert, höchstens eine Minute lang, und **Später neu starten** lässt den Neustart fallen, solange gesichert wird.
Ein Computer, den du über seine Adresse hinzugefügt hast, startet über dein SSH neu, was auch funktioniert, wenn Infinitary dort hängt.
Dein erster Offizier kann einen auch neu starten, wenn du ihn darum bittest.

Dein erster Offizier weiß, welche deiner Computer er mit deinem SSH-Schlüssel erreicht: die, die du über ihre Adresse hinzugefügt hast.
Ein Computer, auf dem Infinitary seinen eigenen Schlüssel mit einem Passwort hinterlegen musste, gehört nicht dazu.
Auf einem davon nutzt er zuerst Aktionen aus den Einstellungen, etwa das Aktualisieren oder den Neustart.
Für einen Schritt, den keine Aktion abdeckt, etwa ein Protokoll dort zu lesen, startet er eine Aufgabe auf dem Computer, auf dem er lebt, die genau diesen einen Schritt über dein SSH ausführt und alles andere dort in Ruhe lässt.

Ein verbundenes Linux-Gerät, auf dem Infinitary aus einem Paket läuft, kann sich selbst aktualisieren, wenn es eine Kopie mit eingeschalteter Sandbox ausführen kann.
Unter Geräte steht dann, dass es eine eigene Kopie von Infinitary verwendet.
Das Paket und der Befehl `infinitary` bleiben auf der installierten Version. Beim Entfernen des Geräts wird die Kopie gelöscht, das Paket bleibt installiert.
Kann das Gerät keine eigene Kopie behalten, benötigt das Update des Ubuntu-Pakets weiterhin einen Klick und das Passwort des Kontos.

## Einen Computer wach halten, während er arbeitet {#keep-a-computer-awake-while-it-works}

Während deine Crew auf einem Computer arbeitet, hält Infinitary diesen Computer davon ab, im Leerlauf in den Ruhezustand zu gehen, solange er am Strom hängt.
Das gilt auch für einen Befehl, den deine Crew im Hintergrund weiterlaufen lässt, bis er endet.
Im Akkubetrieb schläft er wie üblich.
Der Bildschirm kann trotzdem ausgehen, und ein zugeklappter Laptop geht trotzdem in den Ruhezustand.
Die Zeile jedes Computers unter Einstellungen → **Geräte** sagt, was er tut, etwa **Bleibt wach, während er arbeitet** oder **Schläft wie üblich: im Akkubetrieb**, und zitiert die Vorgabe, die es entschieden hat, falls es eine gab.
Um das zu ändern, sag es deinem ersten Offizier, zum Beispiel „Lass mein MacBook nach 22 Uhr schlafen“ oder „Halte den Mac mini auch im Akkubetrieb wach“, und behalte das als Vorgabe.
Ein Linux-Computer, dessen Desktop keine Möglichkeit bietet, den Ruhezustand aufzuhalten, und der kein `systemd-inhibit` hat, kann nicht wach gehalten werden, und seine Zeile sagt das.

## Aufwendige Läufe warten lassen, bis sie an der Reihe sind {#let-heavy-runs-wait-their-turn}

Die aufwendigen Läufe deiner Crew, etwa Installationen, Builds und Testsuiten, starten auf jedem Computer sofort, außer du schaltest den **Systemressourcen-Planer** dieses Computers ein.
Schalte ihn unter Einstellungen → **Geräte** ein, unter **Während er arbeitet** in der Zeile dieses Computers, dann warten seine aufwendigen Läufe, bis sie an der Reihe sind, damit er genug Prozessoren und Arbeitsspeicher behält.
Der Aufgabeneintrag zeigt dann einen Lauf, der auf seine Reihe wartet, und er startet von selbst, sobald Platz ist.
Wenn du ihn ausschaltest, während Läufe warten, wirst du zuerst gefragt und erfährst, wie viele sofort starten.
Läufe, die schon laufen, laufen in beiden Fällen weiter.
Nach dem Update, das ihn eingeführt hat, blieb er auf jedem Computer an, dessen Crew Läufe wartend oder laufend hatte; die anderen beginnen mit ausgeschaltetem Planer.

Kann ein anderer Computer diese Arbeit jetzt übernehmen, wartet sie nicht stundenlang.
Wenn ein Lauf 30 Minuten gewartet hat, verschiebt die App seine Aufgabe auf einen Computer, der Arbeit übernimmt, innerhalb seiner Zeiten ist, keinen aufwendigen Lauf ausführt und Platz dafür hat, außer du hast den Computer der Aufgabe gewählt oder behalten oder deine Vorgaben sagen etwas anderes.
Sie zieht am Ende ihres Zugs um, ihr Lauf behält seinen Platz in der Warteschlange, und unter **Aktivität** der Aufgabe steht, wie lange er gewartet hat und wohin sie umgezogen ist.

## Speicherplatz auf einem Computer, der Aufgaben ausführt {#disk-space-on-a-computer-that-runs-work}

Die Aktivität warnt einmal, wenn ein Datenträger voraussichtlich innerhalb von zwei Stunden voll ist oder weniger als 20 GiB frei hat, auch wenn die Crew gerade nicht arbeitet.
Dein Erster Offizier wendet sich an das Crewmitglied, dessen Aufgabe die Datei schreibt, oder fragt dich, wenn die Crew nicht helfen kann.
Eine Warnung verhindert nicht, dass neue Aufgaben starten.
Solange das Laufwerk mit der Arbeit einer Aufgabe weniger als 10 GiB frei hat, startet ihr Computer, wenn sein Systemressourcen-Planer an ist, auf diesem Laufwerk nur einen rechenintensiven Lauf nach dem anderen, etwa eine Installation, einen Build oder eine Prüfung, damit auch ein kleines Laufwerk seine Arbeit schafft; laufende Läufe laufen weiter.
Der Aufgabeneintrag zeigt einen Lauf, der auf seine Reihe wartet, als wartend auf Speicherplatz, mit dem freien Speicher, und er startet von selbst, sobald der Lauf davor endet oder das Laufwerk mehr frei hat.
Sinkt der freie Speicher auf einem Mac unter 10 GiB, kann Infinitary genau ein Aufgabenprogramm pausieren, dessen Datei weiter wächst und das Laufwerk innerhalb von 30 Minuten füllen würde.
Aktivität und Aufgabenprotokoll nennen das Programm. Andere Aufgaben laufen weiter, und dauerhaft knapper, aber unveränderter Speicher löst keine Pause aus.
Das Crewmitglied kann das Programm beenden oder fortsetzen. Infinitary setzt es nie automatisch fort.

## Eine Aufgabe auf einen anderen Computer verschieben {#move-a-task-to-another-computer}

Eine gestartete Aufgabe kann auf einen anderen Computer wechseln, der Arbeit ausführt.
Öffne ihr Protokoll und drück **Auf Computer verschieben**, dann wähl, wohin sie geht.
Sie behält ihr Kürzel, ihren Branch, ihre Dateien und ihr Protokoll.
Die Aufgabe zieht um, sobald ihr Crewmitglied beendet hat, was es gerade tut; bis dahin kannst du **Umzug abbrechen** drücken.

Ist der Computer, auf dem eine Aufgabe läuft, ausgeschaltet oder außer Reichweite, funktioniert **Auf Computer verschieben** trotzdem.
Die Aufgabe macht dann mit dem neuesten Commit weiter, den der Computer, auf dem dein erster Offizier lebt, von dort zurückgeholt hat.
Bevor du sie verschiebst, nennt eine Zeile unter den Computern diesen Commit, sagt, wie lange es her ist, dass er geholt wurde, und zählt auf, was auf dem anderen Computer zurückbleibt: Commits nach diesem, nicht committete Änderungen, Dateien, die git nicht verfolgt, und die Dateien in den Aufgabenordnern dort.
Drück **Ohne das verschieben**, um mit derselben Aufgabe, ihren Karten und ihrem Branch auf dem Computer weiterzumachen, den du auswählst, in einer neuen Unterhaltung, die erfährt, was fehlen kann.
Ein Umzug, der auf das Crewmitglied der Aufgabe wartete, als jener Computer außer Reichweite geriet, bietet **Ohne das verschieben** neben **Umzug abbrechen** an, und ebenso einer, dessen Computer verbunden bleibt, aber seit 15 Minuten nichts beantwortet.
Ist der andere Computer wieder da, hört er auf, an der Aufgabe zu arbeiten, und sichert seine nicht zusammengeführte Arbeit auf dem Computer, auf dem dein erster Offizier lebt.

## Dateien auf einem anderen Computer {#files-on-another-computer}

Ein Crewmitglied kann eine Datei von einem anderen deiner Computer in seine Aufgabe kopieren, um sie zu lesen.
Es liest nur: Auf einen anderen Computer wird nichts geschrieben.
Jede Kopie fügt der Aktivität der Aufgabe eine Zeile hinzu, die die Datei und den Computer nennt, von dem sie kam.

## Deinen ersten Offizier umziehen {#move-your-first-mate}

Du kannst deinen ersten Offizier umziehen, eine Kopie behalten oder zwischen zwei ersten Offizieren wählen, ohne auf dem Computer, auf dem dein erster Offizier lebt, ein Fenster zu öffnen.
Auch der Computer, den du gerade benutzt, kommt als Ziel infrage, wenn er Arbeit ausführt. Dein Fenster folgt deinem ersten Offizier nach dem Umzug.
Schalte in der Zeile eines Computers, der Arbeit ausführt, **Führt deinen ersten Offizier aus** ein, um deinen ersten Offizier dorthin umzuziehen.
Eine Liste zeigt zuerst, was im Weg steht, und erst **Jetzt umziehen** startet den Umzug.
Die Liste prüft auch, ob deine anderen Geräte deinen ersten Offizier dort erreichen würden: Dieser Computer lauscht kurz unter jeder Adresse, die er ihnen geben würde, und der Computer, auf dem dein erster Offizier lebt, wählt sie an.
Ist dort das integrierte Tailscale an, horcht er auch über Tailscale, und der Computer, auf dem dein erster Offizier lebt, versucht diese Adresse über sein eigenes integriertes Tailscale; sobald eine Adresse antwortet, nennt die Liste sie und sagt, wenn sie über Tailscale antwortete.
Antwortet keine, nennt die Liste jede Adresse mit dem Grund, und **Jetzt umziehen** bleibt aus; hält die Firewall dieses Computers deine Geräte womöglich fern, zeigt die Liste den Befehl, der sie hereinlässt.
Wenn du eine andere Adresse für den Computer kennst, etwa einen weitergeleiteten Port, wähle **Andere Adresse eingeben**, gib sie ein und wähle **Prüfen**.
Antwortet der neue Computer dort, versuchen deine Geräte diese Adresse nach dem Umzug zuerst.
Auf einem Mac, auf dem macOS Infinitary dein lokales Netzwerk nicht nutzen lässt, sagt die Liste das und nennt, wo du es erlaubst: Systemeinstellungen › Datenschutz & Sicherheit › Lokales Netzwerk.
Deine anderen verbundenen Computer, Fenster und Telefone wählen sie ebenfalls an, jedes über sein eigenes integriertes Tailscale, wenn es an ist, und die Liste nennt die, die ihn erreicht haben; eines, das es nicht konnte, steht als Warnung mit jeder Adresse da, die es versucht hat, und **Jetzt umziehen** geht trotzdem, da du deinen ersten Offizier nach dem Umzug vielleicht auf anderem Weg erreichst.
Die Liste bietet auch **Den ersten Offizier bei der Anmeldung auf Mac mini starten** an, mit dem Namen dieses Computers, und das ist an, solange du das Häkchen nicht entfernst.
Wenn dein erster Offizier ankommt, steht unter Aktivität, ob er dort bei der Anmeldung startet; ändern kannst du das später mit **Bei Anmeldung starten** unter Einstellungen → **Allgemein** in jedem Fenster, in dem du deinen ersten Offizier steuerst.
Sobald er dort läuft, kann dieser Computer deinen ersten Offizier steuern und ausführen.
Der Computer, den er verlassen hat, übernimmt weiter Arbeit und lässt **Kann deinen ersten Offizier steuern** und **Kann deinen ersten Offizier ausführen** eingeschaltet, außer du hast einen davon ausgeschaltet, um den Umzug zu starten.
Er behält die Abos und anderen Anmeldungen, die dein erster Offizier dort hatte, und übernimmt so Arbeit, ohne dass du dich erneut anmelden musst.
Damit deine [Geheimnisse](/de/secrets/#when-your-first-mate-moves) mitkommen, bestätige auf dem bisherigen Computer oder auf dem freigebenden Mac oder Windows-PC, den du gerade benutzt. Melde dich auf dem neuen Computer nur bei den Abos an, die ihm fehlen.
Was dieser Computer schon für dich ausgeführt hat, gehört dann deinem ersten Offizier: seine Abos, seine anderen Anmeldungen und seine Aufgaben, sodass er ein Computer in deiner Liste bleibt.
Ist dein erster Offizier mit einer früheren Version dorthin umgezogen, tut er dasselbe beim ersten Start nach einem Update, und Aktivität sagt es einmal; gelingt es nicht, sagt es die Zeile dieses Computers unter Einstellungen → **Geräte**, seine Arbeit läuft weiter wie bisher, und dein erster Offizier versucht es nach seinem nächsten Update erneut.
Fehlt einem Computer der Speicherplatz, den der Umzug braucht, bittet **Platz zum Freigeben suchen** unter dieser Zeile deinen ersten Offizier, dort nachzusehen; seine Karte listet, was weg kann, und nichts wird gelöscht, solange du es nicht auswählst.

## Eine Kopie auf einem anderen Computer behalten {#keep-a-copy-on-another-computer}

Ein Computer, der Arbeit ausführt, kann eine aktuelle Kopie des Protokolls deines ersten Offiziers behalten.
Wenn der Computer, auf dem dein erster Offizier lebt, dann verloren geht oder lange außer Reichweite ist, kann dieser Computer [übernehmen](#take-over).

1. Öffne in einem beliebigen Fenster, das deinen ersten Offizier steuert, die Einstellungen → **Geräte** und wähle den Computer für die Kopie aus.
2. Schalte in seiner Zeile **Kann deinen ersten Offizier ausführen** ein.

Er legt eine vollständige Kopie an, dann jede Änderung, die dein erster Offizier speichert.
Unter diesem Schalter sagt seine Zeile, wo die Kopie steht, etwa **Kopie aktuell** oder **Kopie holt auf · 3 Änderungen**, und solange er außer Reichweite ist, **Kopie von** einer Uhrzeit.
Du kannst auf mehr als einem Computer eine Kopie behalten.

Die Kopie enthält die Aufgaben, Karten, Unterhaltung, das Wissen und die Automatisierungen deines ersten Offiziers.
Dieser Computer öffnet sie nie, bis er übernimmt.
Für sich genommen enthält die Kopie keine deiner Projekte, Anmeldungen oder Geheimnisse:

- Wenn er übernimmt, wird jedes Projekt von dort, wo es liegt, erneut geklont.
  Ein Projekt, das nur auf dem verlorenen Computer lag, beginnt dort leer.
- **Bereit zur Übernahme** unter dem Schalter listet auf, was dieser Computer noch bräuchte, etwa eine eigene Anmeldung bei jedem Abo, das dein erster Offizier nutzt, und dort, wo deine Projekte liegen.
  Eine Schaltfläche für jeden Punkt, etwa **Dort bei GitHub anmelden**, startet diese Anmeldung aus diesem Fenster.
- **Geheimnisse dort behalten** in derselben Liste behält deine Geheimnisse bei der Kopie, sobald du auf diesem Computer selbst bestätigst.
  Siehe [Geheimnisse](/de/secrets/#when-your-first-mate-moves).

Das Ausschalten von **Kann deinen ersten Offizier ausführen** oder **Keine Kopie mehr behalten** in dieser Liste beendet es, und dieser Computer löscht seine Kopie, sobald er in Reichweite ist.

Vor einem Zusammenführen, einem Push oder der Nutzung eines Geheimnisses wartet dein erster Offizier, bis jede Kopie in Reichweite jede Änderung bis dahin hat.
Ein Computer, der dann übernimmt, weiß, was schon getan wurde, und tut es nicht noch einmal.

## Übernehmen {#take-over}

Solange der Computer, der deinen ersten Offizier ausführt, außer Reichweite ist, kann ein Computer, der deinen ersten Offizier ausführen kann, übernehmen: Dein erster Offizier startet dort aus seiner Kopie.
Nichts übernimmt von selbst, und kein Timer entscheidet: Nur dein Klick zählt.

Öffne Infinitary auf einem Computer, der deinen ersten Offizier ausführen kann, und öffne die Einstellungen → **Geräte**.
Kann dieser Computer deinen ersten Offizier nicht steuern, erscheint **Übernehmen** stattdessen in der Mitte seines Fensters.
Zeigt sein Fenster stattdessen einen anderen ersten Offizier, erscheint **Übernehmen** in der Zeile des ersten Offiziers, den er nicht steuern kann, im Menü oben im Fenster und in den Einstellungen → **Geräte**.
Unter **Steuerung** sagt **Übernehmen**, von wann diese Kopie ist und ob der Computer deines ersten Offiziers gesagt hat, dass er schlafen geht oder dass Infinitary dort beendet wurde.
Es listet auch jede andere Kopie auf, markiert mit **vielleicht neuer**, wenn sie mehr Änderungen enthalten könnte.
Wenn eine neuere Kopie in Reichweite ist, holt der Computer, den du gerade nutzt, sie zuerst.

1. Drück **Übernehmen**.
2. Drück zur Bestätigung noch einmal **Übernehmen**, oder **Bleiben**, damit alles bleibt, wie es ist.
3. Bestätige auf einem Mac mit Touch ID oder deinem Passwort, auf einem Windows-PC mit Windows Hello oder deinem Windows-Passwort.

Dein erster Offizier startet dann auf dem Computer, den du gerade nutzt, der deinen ersten Offizier nun ausführt.
Deine anderen Computer und dein Telefon finden ihn dort von selbst, ohne neuen Link.
Eine Karte dort fragt nach jeder Anmeldung, die fehlt, und du fügst deine Geheimnisse erneut hinzu, außer er hat sie behalten.

Dein Telefon kann einen Computer ebenfalls bitten zu übernehmen.
Solange der Computer, auf dem dein erster Offizier lebt, außer Reichweite ist, tipp auf die Zeile unter der oberen Leiste des Telefons, die das sagt, oder öffne die Einstellungen des Telefons und tipp auf den Namen dieses Computers.
Dort steht **Übernehmen** für jeden Computer, der deinen ersten Offizier ausführen kann, und danach wirst du nach Face ID oder deinem Code gefragt.

### Wenn der verlorene Computer zurückkommt {#if-the-lost-computer-comes-back}

Wenn der Computer, der verloren war, zurückkommt, führt er deinen ersten Offizier nicht mehr aus und behält stattdessen eine Kopie.
Unter **Abgegeben** listen seine Einstellungen → **Geräte** auf, was er nach der Kopie gespeichert hat und was deinen ersten Offizier nie erreicht hat.
Er hat dieses Protokoll beiseitegelegt, und nichts öffnet es je wieder.
Um seinen Platz freizugeben, entferne es unter **Alte Kopien von einem Umzug** in Einstellungen → **Allgemein**.

Wenn zwei Computer beide sagen, dass sie deinen ersten Offizier ausführen, fragt dich Einstellungen → **Geräte** unter **Zwei erste Offiziere**: **Diesen behalten** oder den anderen behalten.
In einem anderen Fenster nennt jede Taste den Computer, den du damit behältst.
Zusammenführungen, Pushes und Nutzungen eines Geheimnisses warten, bis du wählst, und der, den du nicht behältst, führt deinen ersten Offizier nicht mehr aus und behält eine Kopie des anderen.

## Wie Computer einander finden {#how-computers-find-each-other}

Auf dem Computer, auf dem dein erster Offizier lebt, zeigt Einstellungen → **Geräte** **Wie andere Geräte diesen Computer finden**: **In diesem Netzwerk** und **In deinem privaten Netzwerk**.
**Über das Internet** lautet „Nie. Infinitary öffnet diesen Computer nicht zum Internet.“
Um deinen ersten Offizier von anderswo zu steuern, bring beide Computer in dasselbe private Netzwerk.

### Deinen ersten Offizier unter einer anderen Adresse erreichen {#reach-your-first-mate-at-another-address}

Ein Computer kann einen seiner Ports an einen anderen weitergeben, wie ein Windows-PC an ein Linux-System, das er ausführt.
Dein erster Offizier antwortet dann unter einer Adresse, die sein eigener Computer nicht kennt.
Öffne auf einem Computer, der ihn steuert, während er nicht erreichbar ist, Einstellungen → **Geräte** und drücke unter seiner Zeile **… unter einer anderen Adresse erreichen**.
Gib die Adresse ein, oder Adresse und Port, und drücke **Ausprobieren**.
Infinitary behält die Adresse nur, wenn dein erster Offizier dort mit seinem eigenen Schlüssel antwortet, und verbindet sich dann dort.
Dein erster Offizier bietet diese Adresse dann deinen anderen Geräten nach seinen eigenen an, unter **Adressen von deinen Geräten**, wo **Entfernen** sie wieder entfernt.

## Integriertes Tailscale {#built-in-tailscale}

Du kannst einen Computer mit Infinitary auch direkt mit deinem Tailscale-Netzwerk verbinden, ohne die separate Tailscale-App darauf zu installieren. Öffne **Einstellungen → Geräte**, schalte **Tailscale** ein und melde dich auf der Tailscale-Seite an. Von dem Computer, auf dem dein erster Offizier lebt, oder einem steuernden Computer aus kannst du integriertes Tailscale für jeden verbundenen Computer auch direkt in seiner Zeile unter **Einstellungen → Geräte** einschalten, anmelden und abmelden.
Auf einem Computer, der deinen ersten Offizier steuert, liegt der Schalter des Computers, den du gerade nutzt, in seiner eigenen Zeile unter **Deine Geräte**, mit dem Titel **Tailscale auf diesem Computer**. Er bleibt dort, solange der Computer, auf dem dein erster Offizier lebt, nicht erreichbar ist, dann allein in dieser Zeile.

**Deine Geräte** zeigt, welche deiner Geräte mit Tailscale verbunden sind. Jede Linie zwischen zwei Geräten zeigt **Kein Tailscale** in Orange, wenn eines der beiden Enden nicht mit Tailscale verbunden ist, und die Leiste zählt, wie viele deiner Geräte es sind. Ein Computer ohne Tailscale sagt in seiner Zeile, dass er aus einem anderen Netzwerk den Computer deines ersten Offiziers nicht erreicht. Ein Computer mit der separaten Tailscale-App zählt als verbunden. Ein iPhone oder iPad sagt, ob es mit Tailscale verbunden ist, in Infinitary oder über die Tailscale-App, und eines ohne Tailscale sagt in seiner Zeile, dass du es dort in Infinitary einschaltest, unter **Einstellungen → Geräte**. Ein Telefon mit einer älteren Infinitary-Version warnt nie von sich aus.

Solange das integrierte Tailscale aktiv ist, erscheint der Computer in deinem Tailnet als `infinitary-<computer>`, neue Kopplungslinks enthalten seine Tailscale-Adresse und ein steuernder oder Arbeitscomputer mit aktiviertem integriertem Tailscale wählt ihn direkt über sein eigenes Gerät an, wenn lokale Adressen nicht antworten. Der Zugriff erfordert weiterhin die Infinitary-Kopplung und gepinnte Geräteschlüssel; der Tailscale-Anrufername dient nur als Hinweis.

Tailscale sieht nur, dass der Computer in deinem Tailnet online ist, und leitet verschlüsselte WireGuard-Pakete weiter, wenn keine direkte Verbindung möglich ist; deine Aufgaben, Nachrichten, Dateien und Schlüssel sieht es nie, und der Tailscale-Log-Upload ist beim Kompilieren entfernt.

Siehe auch [iPhone und iPad](/de/iphone-and-ipad/) und [Fehlerbehebung](/de/troubleshooting/).
