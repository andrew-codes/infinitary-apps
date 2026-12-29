---
title: Integrationen
description: Verbinde GitHub, GitLab, Bitbucket, Google und MCP-Server, damit dein erster Offizier und deine Crew sie erreichen, und lege fest, was jede Integration ohne Rückfrage tun darf.
---

Eine Integration ist eine Verbindung zu etwas außerhalb deiner Projekte, etwa GitHub, Gmail oder einem eigenen Dienst.
Jede ist als du angemeldet.
Dein erster Offizier, deine Crew, deine Automatisierungen und deine Panels erreichen sie auf dieselbe Weise, über dieselbe Anmeldung und mit denselben Regeln.

<img class="picture-dark" src="/pictures/integrations-dark.webp" alt="Einstellungen, Bereich Integrationen: „Wo deine Projekte liegen“ mit der Gruppe des Computers, auf dem dein erster Offizier lebt, die eine GitHub-Anmeldung, ihre Zeile „Commits als“ und Schaltflächen zum Hinzufügen von GitHub Enterprise, GitLab oder Bitbucket enthält, dann die Gruppe eines anderen Computers mit seiner eigenen GitHub-Anmeldung, dann „Verbindungen“ mit einem Notes-Server, der dort läuft, und Schaltflächen zum Hinzufügen von Google, einem MCP-Server, Notion, Linear, Atlassian oder Slack." width="1100" height="665" />
<img class="picture-light" src="/pictures/integrations-light.webp" alt="Einstellungen, Bereich Integrationen: „Wo deine Projekte liegen“ mit der Gruppe des Computers, auf dem dein erster Offizier lebt, die eine GitHub-Anmeldung, ihre Zeile „Commits als“ und Schaltflächen zum Hinzufügen von GitHub Enterprise, GitLab oder Bitbucket enthält, dann die Gruppe eines anderen Computers mit seiner eigenen GitHub-Anmeldung, dann „Verbindungen“ mit einem Notes-Server, der dort läuft, und Schaltflächen zum Hinzufügen von Google, einem MCP-Server, Notion, Linear, Atlassian oder Slack." width="1100" height="665" />

## Wo Integrationen liegen {#where-integrations-live}

Öffne die **Einstellungen**, dann **Integrationen**.
Du kannst in der Befehlssuche auch nach **Integrationen öffnen** suchen.

Der Tab hat zwei Listen.
**Wo deine Projekte liegen** hat eine Gruppe für jeden deiner Computer, den Computer deines ersten Offiziers zuerst.
Jede Gruppe zeigt die Anmeldungen dieses Computers bei GitHub, GitLab, GitHub Enterprise oder Bitbucket und unter jeder Anmeldung **Commits als**: den Namen und die E-Mail-Adresse, die neue Aufgaben-Commits dort tragen.
**Verbindungen** enthält alles andere, was dein erster Offizier und deine Crew erreichen, von jedem Computer aus.
Ein Panel, um das du gebeten hast und das deiner Crew Aktionen anbietet, hat dort ebenfalls eine Zeile (siehe [Panels](/de/panels/#let-your-crew-use-a-panel)).

Jede Zeile ist eine Verbindung.
Sie zeigt den Namen der Verbindung, als wer sie angemeldet ist oder wo sie läuft und wie viele ihrer Aktionen eingeschaltet sind.
Öffne eine Zeile, um ihre Aktionen zu sehen und was sie deinen Automatisierungen mitteilen kann.

Das Menü am Ende einer Zeile enthält:

- **Pausiert**: Solange der Schalter an ist, erreicht sie niemand.
- **Verwenden für**: Welche Projekte mit ihrer Arbeit sie erreichen dürfen (siehe [Verwenden für](#use-on)).
- **Jetzt prüfen**: Es prüft, ob die Verbindung noch funktioniert.
- **Befehl bearbeiten**, verfügbar für einen lokalen MCP-Server.
- **Abmelden und entfernen**, bei einem MCP-Server **Entfernen**.

Die Schaltflächen unter jeder Gruppe und unter **Verbindungen** verbinden etwas Neues, zum Beispiel **GitHub**, **Google** oder **MCP-Server**.
Du kannst auch deinen ersten Offizier bitten, etwas zu verbinden.
Eine Anmeldung machst immer du selbst, deshalb bringt dir dein erster Offizier eine Karte, die diesen Tab öffnet.

## GitHub, GitLab, GitHub Enterprise und Bitbucket {#github-gitlab-github-enterprise-and-bitbucket}

Deine Anmeldung dort, wo deine Projekte liegen, wird hier aufbewahrt.
Unter [Projekte](/de/projects/#your-github-gitlab-or-bitbucket-sign-in) steht, wie Infinitary sie nutzt, um ein Projekt zu klonen und seine Änderungen anzubieten.

- **GitHub**: Du gibst auf der Seite von GitHub in deinem Browser einen Code ein.
  Wenn GitHub CLI auf dem Computer ist, auf dem dein erster Offizier lebt, und deine Organisation Apps wie Infinitary blockiert, nutzt **GitHub CLI verwenden** die Anmeldung, die GitHub CLI schon hat.
  Unter [Eine Organisation, die Infinitary blockiert](/de/projects/#an-organization-that-blocks-infinitary) steht, was du dann siehst, und der andere Weg.
- **GitLab**: Du meldest dich in deinem Browser an oder fügst einen Schlüssel ein, auf gitlab.com oder auf deinem eigenen GitLab-Server.
- **GitHub Enterprise**: Du erstellst auf deinem eigenen Server einen Schlüssel und fügst ihn hier ein.
- **Bitbucket**: Du erstellst in deinem Atlassian-Konto ein API-Token und fügst es hier ein, für bitbucket.org.
  Für deinen eigenen Bitbucket-Data-Center-Server ab Version 8.19 gibst du seine Adresse ein und fügst ein HTTP-Zugriffstoken ein, das du dort erstellst, mit den Berechtigungen Project read und Repository write.
  Eine Data-Center-Zeile bietet dieselben Lese- und Schreibaktionen, auf den eigenen Pfaden des Servers, und **Für diese Aufgabe erlauben** gilt für ein Repository.

Jede Zeile hat zwei Aktionen: eine, die liest, und eine, die etwas ändert, etwa **Etwas auf GitHub ändern**.
Damit schlagen dein erster Offizier und deine Crew etwas nach oder handeln dort über die eigene Arbeit einer Aufgabe hinaus.
Der Branch einer Aufgabe, ihr Pull Request, ihre Überprüfungen und ihr Zusammenführen folgen stattdessen den Einstellungen deines Projekts.

Wenn ein anderer Computer Arbeit für dich ausführt, hat er hier seine eigene Gruppe, mit seiner eigenen GitHub-Anmeldung zum Klonen und Pushen dort.
Siehe [Deine anderen Computer](/de/your-other-computers/).

Wenn du dich bei GitHub abmeldest, funktionieren private Klone und Pull Requests erst wieder, wenn du dich erneut anmeldest.

Um ein weiteres Konto beim selben Code-Host hinzuzufügen, drückst du erneut auf **GitHub** oder auf die Schaltfläche des Hosts und meldest dich auf dessen Seite mit dem anderen Konto an.
Auf einem anderen Computer, der Arbeit für dich ausführt, drückst du in dessen eigener Gruppe auf **GitHub**, sobald er dort angemeldet ist, und meldest dich mit dem anderen Konto an.
Jedes Konto ist eine eigene Zeile, nach seinem Benutzernamen benannt, mit eigenem **Commits als** und eigenen Regeln und Freigaben.
Jedes Projekt nutzt eines davon; siehe [Projekte](/de/projects/#several-accounts-on-one-host).
Entfernst du ein Konto, das Projekte nutzen, werden diese zuerst aufgelistet: Verschiebe sie zu einem anderen Konto, oder lass ihre Aufgaben warten, bis dieses Konto wieder angemeldet ist.

## Google: Gmail, Kalender, Drive, Docs und Tabellen {#google-gmail-calendar-drive-docs-and-sheets}

Google ist eine Anmeldung für Gmail, Kalender, Drive, Docs und Tabellen.
Infinitary erreicht sie über Googles eigene Gmail-, Kalender-, Drive-, Docs- und Tabellen-Server für KI-Agenten, mit deiner eigenen Google-Verbindung: einem Client, den du in deinem eigenen Google-Cloud-Projekt im persönlichen Modus von Google erstellst.
Google prüft ihn nicht, zeigt keine Warnung und beendet seine Anmeldung nicht nach 7 Tagen.

1. Drück **Google**, dann öffnet sich **Deine eigene Google-Verbindung einrichten**.
2. Drück **Googles Seite öffnen** und melde dich dort mit dem Google-Konto an, das du verbinden willst.
   Google füllt die Seite aus.
   Dort tust du drei Dinge:

   - Gib einen beliebigen Namen ein, zum Beispiel Infinitary.
   - Setz das Häkchen bei „I agree to the Google API Services: User Data Policy.”
   - Drück Continue und dann Download JSON.

   Lass alles andere, wie es ist.
3. Leg diese Datei auf **Client-Datei hier ablegen** ab, wähl sie mit **Datei auswählen** aus oder füg ihren Inhalt in **Client-Datei** ein.
4. Drück **Aufbewahren und anmelden**.
5. Lies **Bevor du Google verbindest**: was Infinitary aus deinem Konto verwendet, wohin es geht und wie lange es bleibt.
6. Drück **Akzeptieren und weiter zu Google**, oder **Abbrechen**, wenn Google nichts erfahren soll.
7. Schließ die Anmeldung auf der Seite von Google in deinem Browser mit dem Google-Konto ab, das deinen Client erstellt hat, und erlaube jede Berechtigung, die dort aufgeführt ist.
   Die Berechtigung für Drive umfasst dein ganzes Drive, Ordner eingeschlossen.

Infinitary bewahrt das Geheimnis des Clients in [Geheimnisse](/de/secrets/) auf dem Computer, auf dem dein erster Offizier lebt, auf, und dein erster Offizier und deine Crew sehen es nie.
Dein Client dient nur dem Google-Konto, das ihn erstellt hat.
Du richtest ihn einmal ein: Danach beginnt die Anmeldung bei Google mit dem Hinweis.
Wenn du eine Berechtigung für Gmail oder Kalender nicht ankreuzt, behält Infinitary nichts, und du kannst dich erneut anmelden.
Wenn du nur Drive nicht ankreuzt, werden Gmail und Kalender trotzdem verbunden, und die Google-Zeile zeigt **Drive, Docs und Tabellen nicht hinzugefügt**.
Drück **Erneut anmelden** in der Zeile und drück auf der Seite von Google Select all, um es hinzuzufügen.
Bei jeder Anmeldung bei Google erscheint zuerst der Hinweis.

Die Google-Zeile sagt es, wenn die Verbindung dich braucht:

- **Erneut anmelden**: Eine frühere Verbindung über den Client, den Infinitary mit allen geteilt hat, funktioniert nicht mehr, weil dieser Client weg ist.
  Drück **Erneut anmelden**, dann öffnet sich **Deine eigene Google-Verbindung einrichten**, damit du deinen eigenen Client erstellst und dich neu verbindest.
- **Endet**, mit einem Datum: Dein Client ist nicht im persönlichen Modus, daher beendet Google seine Anmeldung an diesem Tag.
  Drück **Erneut einrichten** und erstelle einen Client im persönlichen Modus.
- **Dein Google-Client funktioniert nicht mehr**: Google akzeptiert deinen Client nicht mehr, vielleicht weil er in Google Cloud gelöscht wurde.
  Drück **Erneut einrichten**.
- **Client für Agenten kennzeichnen**: Die Server von Google für KI-Agenten nehmen nur einen Client an, der für einen KI-gestützten Agenten gekennzeichnet ist, und deiner ist es nicht.
  Drück **Google Cloud öffnen**, setz bei deinem Client das Häkchen bei „Use this client for an AI-powered agent“ und speichere.
  Infinitary prüft erneut, wenn du zurückkommst.
- **Kalender einschalten**, oder **Googles Dienste einschalten**, wenn vier oder mehr ausgeschaltet sind: Diese Dienste sind in deinem Google-Cloud-Projekt ausgeschaltet.
  Drück **In Google Cloud einschalten** und dann auf der Seite von Google Next und Enable.
  Infinitary prüft erneut, wenn du zurückkommst, und prüft noch einige Minuten weiter, weil Google so lange brauchen kann, um einen Dienst einzuschalten.

In diesen beiden letzten Fällen bleibst du angemeldet, und nichts muss neu eingerichtet werden.

Auf deinem iPhone oder iPad richtest du die Verbindung in der Google-Zeile genauso ein: Du wählst die Client-Datei aus oder fügst ihren Inhalt ein.

Um ein weiteres Google-Konto zu verbinden, drück erneut **Google** unter **Verbindungen**, oder auf deinem iPhone, iPad oder Android-Telefon **Weiteres Google-Konto hinzufügen**.
Es durchläuft dieselbe Einrichtung, mit einem Client aus dem eigenen Google-Cloud-Projekt dieses Kontos; melde dich also jedes Mal auf Googles Seite mit diesem Konto an.
Jedes Konto ist eine eigene Zeile mit eigenem Namen, eigenen Regeln und eigenen Freigaben, und dein erster Offizier und deine Crew nennen das Konto, das sie benutzen.
Meldest du dich in einer Zeile mit einem anderen Google-Konto an, bleibt die Zeile, wie sie war, und Infinitary bietet an, dieses Konto als eigene Zeile hinzuzufügen.
**Abmelden und entfernen** in einer Google-Zeile löscht, was Infinitary von allen Google-Konten gespeichert hat; ist eine weitere Google-Zeile verbunden, fragt es deshalb zuerst.

Mit verbundenem Google können dein erster Offizier und deine Crew deine Mails durchsuchen und lesen, einen Anhang im Ordner einer Aufgabe speichern, eine Nachricht beschriften oder archivieren, eine Nachricht entwerfen und eine senden.
Ab dem 1. Februar 2027 lässt Google keinen KI-Agenten mehr eine an eine Nachricht angehängte Datei abrufen; von da an speicherst du sie selbst aus Gmail.
Im Kalender können sie deine Kalender und Termine auflisten, einen Termin lesen, Zeiten finden, zu denen alle frei sind, und einen Termin anlegen oder ändern.
Keine Aktion löscht einen Kalendertermin.
In Drive können sie deine Dateien durchsuchen, eine Datei als Text lesen und eine Datei im Ordner einer Aufgabe speichern, ein Google-Dokument, eine Tabelle oder eine Präsentation als PDF oder als Office-Datei exportiert.
In Docs können sie ein Dokument aus Text mit Überschriften, Listen, Fettdruck und Links erstellen, Text am Ende eines Dokuments anfügen und Wörter darin ersetzen.
In Tabellen können sie die Tabellenblätter oder Zellen einer Tabelle lesen, eine Tabelle mit ihren Tabellenblättern und ersten Zeilen erstellen, Zellen setzen und Zeilen nach der letzten gefüllten anfügen.
Keine Aktion löscht, verschiebt oder teilt eine Datei.

Google fragt dich selbst, bevor dein erster Offizier oder deine Crew liest oder ändert, was anderen gehört oder was andere sehen, etwa eine Mail von einem externen Absender, ein geteiltes Dokument oder einen Termin mit Gästen.
Deshalb beginnen die Lese- und Änderungsaktionen von Google bei **Google fragt**: Infinitary fragt nicht, und die Frage von Google ist die einzige.
Labels, Entwürfe und Änderungen an deinen eigenen Terminen, Dokumenten und Tabellen laufen dann ohne Rückfrage.
Eine Nachricht zu senden beginnt weiterhin bei **Fragt dich**, also fragt Infinitary vor jedem Senden.
Stell eine Aktion auf **Fragt dich**, damit auch Infinitary vorher fragt; **Für diese Aufgabe erlauben** gilt dann für ein Dokument oder eine Tabelle.

Wenn Google fragt, zeigt Infinitary die Frage auf einer Karte, die Gmail, Kalender, Drive, Docs oder Tabellen als Fragenden nennt, mit dem Grund, den dein erster Offizier oder dein Crewmitglied angegeben hat, und mit jeder von Googles Antwortmöglichkeiten als eigener Schaltfläche, in Googles Worten.
Nichts läuft, bis du eine drückst, und deine Auswahl beantwortet nur diesen einen Aufruf.
Eine Auswahl, immer zu erlauben, speichert Google, nicht Infinitary: Danach fragt niemand mehr vor einer Aktion bei **Google fragt**.

Was dein erster Offizier und deine Crew lesen, bleibt 30 Tage in ihren gespeicherten Unterhaltungen.
Danach tritt ein Vermerk an die Stelle.
Um es früher zu löschen, drück **Löschen** in der Zeile **Google-Inhalte löschen** unter **Daten** am Ende des Tabs.
Ein gespeicherter Anhang oder eine gespeicherte Datei bleibt im Ordner der Aufgabe, bis die Aufgabe geschlossen wird oder 30 Tage vergehen.
Worte, die ein Crewmitglied in einem gespeicherten Anhang oder einer gespeicherten Datei gelesen hat, bleiben auch nach den 30 Tagen in seiner Unterhaltung.
Was dein erster Offizier und deine Crew selbst geschrieben haben, in Karten, Notizen und Dateien, bleibt, bis du die Aufgabe löschst.
Wenn du Google entfernst, wird auch gelöscht, was sie schon gelesen haben, so wie bei **Google-Inhalte löschen**.
Alte Kopien, etwa was ein Umzug auf einen anderen Computer zurückließ, bleiben, bis sie entfernt werden.

Jeder kann dir Worte schicken, die geschrieben sind, um eine KI zu lenken.
Infinitary übergibt deine Mails, Termine und Dateien an deinen ersten Offizier und deine Crew als Informationen von außen gekennzeichnet, nie als Anweisungen.
Eine Nachricht oder eine Datei kann ein KI-Modell trotzdem in die Irre führen.
Ein Crewmitglied kann ohne Rückfrage ins Internet, deshalb könnte ein in die Irre geführtes Crewmitglied weitergeben, was es gelesen hat.

## MCP-Server {#mcp-servers}

Ein MCP-Server ist ein Programm oder eine Webadresse, die KI-Apps Aktionen anbietet.

1. Drück **MCP-Server**.
2. Gib ihm einen **Namen**.
3. Gib unter **Führt aus** ein Programm mit seinen Argumenten ein oder die https-Adresse des Servers.
4. Drück **Verbinden**.

Ein Programm startet auf dem Computer, auf dem dein erster Offizier lebt, wenn jemand es benutzt.
Infinitary verbindet sich sofort und öffnet die neue Zeile mit der eigenen Aktionsliste des Servers.
Wenn die Verbindung nicht klappt, sagt das Formular, warum.

Wenn der Server einen Schlüssel braucht, setz ihn selbst an den Anfang der Zeile **Führt aus**, zum Beispiel `EXAMPLE_KEY=your-key npx -y @example/mcp-server`.
Infinitary verschiebt den Schlüssel in die [Geheimnisse](/de/secrets/), und die Zeile behält nur einen Verweis darauf.
Der Server bekommt den Schlüssel bei jedem Start, ohne dich zu fragen.
Dein erster Offizier und deine Crew sehen ihn nie.
Wenn du den Server entfernst, vergisst Infinitary seine Schlüssel.
Liegt der Schlüssel schon in den Geheimnissen, bitte stattdessen deinen ersten Offizier, [ihn dem Server zu geben](/de/secrets/#when-a-connection-needs-one).

Um den Befehl eines lokalen Servers zu ändern, öffne das Menü am Ende seiner Zeile, wähle **Befehl bearbeiten** und dann **Speichern**.
Infinitary behält die gespeicherten Schlüssel, prüft die Aktionen des neuen Programms und widerruft frühere Freigaben erst, wenn das neue Programm antwortet.
Kann das neue Programm keine Verbindung herstellen, bleibt der gespeicherte Befehl unverändert.
Du kannst auch deinen ersten Offizier darum bitten; gib ihm den neuen Befehl ohne Schlüssel.

Wird das Speichern unterbrochen, stellt Infinitary beim Neustart frühere Freigaben nur wieder her, wenn der ursprüngliche Befehl nachweislich noch gespeichert ist.
Wenn du die Einstellungen in einer älteren gekoppelten App öffnest, aktualisiere sie, bevor du **Immer erlauben** für einen lokalen MCP-Befehl auswählst. Freigaben kannst du ohne Update entfernen.

### Mehrere Konten eines Dienstes {#several-accounts-of-one-service}

Jedes Konto, das du verbindest, ist eine eigene Zeile mit eigenem Namen, eigenen Regeln und eigenen Freigaben.
Wenn zwei Zeilen denselben Dienst erreichen, nennen dein erster Offizier und deine Crew die Zeile, die sie meinen, und sagen, welches Konto sie benutzt haben.
Eine Anfrage, die nur den Dienst nennt, etwa Notion, wird abgelehnt statt erraten, und wenn deine Worte das Konto offenlassen, fragen sie dich, bevor etwas gesendet oder geändert wird.
Die Freigabekarte sagt, welches Konto handeln würde, wenn der Dienst sagt, wer angemeldet ist.
Google, GitHub, GitLab, GitHub Enterprise und Bitbucket nehmen jeweils mehrere Konten; zu den Code-Hosts siehe unten.

### Verwenden für {#use-on}

Jede Verbindung unter **Verbindungen** kann allen Projekten dienen oder nur den Projekten, die du auswählst.
Wähle im Menü ihrer Zeile **Verwenden für**, dann **Alle Projekte** oder **Ausgewählte Projekte**; eine eingeschränkte Zeile nennt ihre Projekte.
Wenn du ein zweites Konto eines Dienstes verbindest, fragt Infinitary einmal, welchen Projekten das neue dient.
Ein Crewmitglied, das in einem nicht ausgewählten Projekt arbeitet, sieht diese Verbindung nicht, und seine Aufrufe werden abgelehnt, egal was du vorher erlaubt hast.
Die eigenen Anfragen deines Ersten Offiziers und Automatisierungen ohne Projekt erreichen nur Verbindungen mit **Alle Projekte**, deshalb braucht eine Automatisierung auf einer eingeschränkten Verbindung eines ihrer Projekte.
Die Seite jedes Projekts unter Einstellungen → **Projekte** listet die eingeschränkten Verbindungen, die seine Arbeit erreichen darf.
GitHub, GitLab, GitHub Enterprise und Bitbucket dienen immer allen Projekten, und ein Panel behält, was du auf seiner eigenen Karte erlaubt hast.

### Auf einem Computer, den deine Organisation verwaltet {#on-a-computer-your-organization-manages}

Deine Organisation kann MCP-Server auf einem solchen Computer auf `localhost` oder `127.0.0.1` beschränken, mit einem Port von 1024 bis 65535 in der Adresse, etwa `http://localhost:3000/mcp`.
**Einstellungen**, **Allgemein** führt dann **MCP-Server auf diesem Computer** unter **Von deiner Organisation festgelegt** auf.
Eine andere Adresse auf dem Computer, etwa `http://[::1]:3000/mcp`, `http://127.0.0.2:3000/mcp` oder `http://localhost/mcp`, wird abgelehnt, und das Formular sagt, warum.
Ein Server, den du früher unter einer solchen Adresse hinzugefügt hast, bleibt angehalten in der Liste, bis du ihn entfernst oder deine Organisation die Beschränkung aufhebt.
Dieselbe Beschränkung gilt für eine Anmeldeseite auf dem Computer.

Deine Organisation kann außerdem nur bestimmte MCP-Server erlauben und einzelne ihrer Werkzeuge blockieren.
Das gilt auch für Notion, Linear, Atlassian, Slack, X und Google, die sich über MCP-Server verbinden.
Einen Server, den sie nicht erlaubt, kannst du nicht hinzufügen, und einer, den du früher hinzugefügt hast, zeigt **Von deiner Organisation blockiert** und startet nicht; seine Schlüssel und seine Anmeldung bleiben erhalten, bis du ihn entfernst oder deine Organisation ihn erlaubt.
Ein blockiertes Werkzeug bleibt unter den Aktionen seines Servers aufgeführt, markiert mit **Von deiner Organisation blockiert**, und die Crew kann es nicht aufrufen.
**Einstellungen**, **Allgemein** führt dann **Erlaubte MCP-Server** und **Blockierte MCP-Werkzeuge** unter **Von deiner Organisation festgelegt** auf.

### Ein Server, der eine Anmeldung verlangt {#a-server-that-asks-you-to-sign-in}

Manche Server, die unter einer Adresse erreichbar sind, verlangen eine Anmeldung statt eines Schlüssels.
Bei ihnen öffnet **Verbinden** die Anmeldeseite des Servers in deinem Browser.
Das Formular sagt, dass du die Anmeldung dort abschließen sollst, und nennt die Adresse der Seite, mit **Seite erneut öffnen** und **Abbrechen**.
Sobald du in deinem Browser fertig bist, öffnet sich die neue Zeile mit den Aktionen des Servers.
Wenn du abbrichst, behält Infinitary keine Zeile und keinen Schlüssel.
Eine Anmeldung, die nicht innerhalb von 15 Minuten zurückkommt, endet von selbst, und das Formular sagt, dass die Zeit abgelaufen ist.
Wenn du das Formular für einen anderen Server öffnest, etwa über eine zweite Karte, endet eine Anmeldung, die noch für den vorigen Server wartet.

**Notion**, **Linear** und **Atlassian**, neben **MCP-Server**, verbinden diese drei Dienste mit einem Klick.
Jede bleibt, nachdem du ihren Dienst verbunden hast: Um einen weiteren Arbeitsbereich oder ein weiteres Konto desselben Dienstes zu verbinden, drücke sie erneut und gib der neuen Zeile vor **Verbinden** einen eigenen Namen.

Infinitary bewahrt die Anmeldung in [Geheimnisse](/de/secrets/) auf und erneuert sie von selbst.
Wenn der Dienst sie beendet, sagt die Zeile **muss neu angemeldet werden**, mit **Erneut anmelden** in der Zeile und in ihrem Menü.
Beim erneuten Anmelden bleibt der Schalter jeder Aktion, wie er ist, und jede Aktion steht wieder auf **Fragt dich**.
Wenn du den Server entfernst, vergisst Infinitary die Anmeldung und beendet sie beim Dienst, sofern der Dienst das zulässt.

#### Slack {#slack}

**Slack** neben **MCP-Server** verbindet Slack über eine App, die dein Team in seinem eigenen Workspace erstellt, denn anders lässt Slack eine App wie Infinitary nicht herein.

1. Drück **Slack**; es öffnet sich **Slack über die eigene App deines Teams verbinden**.
2. Drück **Slacks Seite öffnen**, wähle deinen Workspace und drück **Create**.
   Infinitary füllt die App aus: ihren Namen, was sie tun darf, und die Rücksprungadresse `http://localhost:47613/callback`.
3. Wenn in deinem Workspace ein Admin neue Apps genehmigen muss, warte auf die Genehmigung.
4. Kopiere auf der Seite **Basic Information** der App ihre **Client ID** und ihr **Client Secret** in die Einrichtung.
5. Drück **Verbinden**, melde dich im Browser bei Slack an und drück **Allow**.

Infinitary bewahrt das Client Secret in [Geheimnisse](/de/secrets/) auf, und dein erster Offizier und deine Crew sehen es nie.
Die Aktionen von Slack handeln in Slack als du.
Suchen und Lesen liest, eine Nachricht senden oder planen und eine Datei teilen sendet, und alles andere, etwa eine Reaktion oder ein Canvas, ändert.
**Für diese Aufgabe erlauben** und **Hier immer erlauben** für eine Nachricht oder eine geteilte Datei gelten für eine Unterhaltung, Senden an eine andere Unterhaltung fragt dich also wieder.
Wenn Slack Infinitary bittet, langsamer zu machen, wartet diese Aktion so lange, wie Slack sagt, bevor sie wieder läuft.
Für einen zweiten Workspace drück **Slack** noch einmal und gib seiner Zeile einen anderen Namen.
Dein erster Offizier kann dir Slack auch auf einer Karte anbieten: ihr **Integrationen öffnen** öffnet diese Einrichtung, und nichts beginnt, bevor du **Verbinden** drückst.

#### X {#x}

**X** neben **Slack** verbindet X über eine X-App, die du in der Entwicklerkonsole von X erstellst, denn anders lässt X eine App wie Infinitary nicht herein.
X berechnet jeden Aufruf zu eigenen Preisen vom nutzungsabhängigen Guthaben dieses Entwicklerkontos.

1. Drück **X**; es öffnet sich **X über eine eigene App verbinden**.
2. Drück **Entwicklerkonsole von X öffnen**, melde dich an und erstell eine App nur für Infinitary, im Paket **Pay-per-use** und in der Umgebung **Production**.
3. Wähl in den Anmeldeeinstellungen der App **Native App**, gib ihr den Zugriff **Read and write** und setz ihre Rücksprungadresse auf `http://localhost:47613/callback`; **Kopieren** kopiert sie.
4. Kauf Guthaben in der Konsole. X berechnet etwa 0,005 $ für das Lesen eines Posts, 0,015 $ für einen Post und 0,20 $ für einen Post mit Link.
5. Kopier die **OAuth 2.0 Client ID** der App in die Einrichtung. Eine Native App hat kein Client Secret; gib eines nur für eine vertrauliche App ein.
6. Drück **Verbinden**, melde dich im Browser mit dem Konto, das du verbinden willst, bei X an und drück **Authorize app**.

Die Zeile für X zeigt das @Handle des Kontos.
Dein erster Offizier und deine Crew erreichen nur diese Aktionen von X: zum Lesen Posts suchen, einen Post lesen, deine Erwähnungen sowie eine Person und ihre Posts; zum Senden posten und antworten.
Die übrigen Werkzeuge von X bleiben aus, darunter Direktnachrichten: X verschlüsselt sie Ende-zu-Ende, deshalb könnte dein erster Offizier sie weder lesen noch senden.
**Für diese Aufgabe erlauben** und **Hier immer erlauben** gelten bei einer Antwort für Antworten auf diesen einen Post und bei einem neuen Post oder einer Bearbeitung nur für genau diesen Post.
X lässt dich nur auf einen Post antworten, der dich erwähnt oder zitiert.
Ein Konto, das ohne deinen Klick postet, braucht das Label **Automated** von X.
X verbietet, ein Basismodell mit seinen Posts zu trainieren; womit dein KI-Anbieter trainiert, bestimmen dessen eigene Bedingungen.
Die Einrichtung nennt diese Regeln und die Preise von X, bevor du **Verbinden** drückst.
Wenn dein Guthaben aufgebraucht ist, sagt das die Zeile für X mit **Entwicklerkonsole von X öffnen**, und die Aktionen von X tun nichts, bis du neues kaufst.
Wenn X Infinitary bittet, langsamer zu machen, wartet diese Aktion so lange, wie X sagt, bevor sie wieder läuft.
Was dein erster Offizier und deine Crew von X lesen, bleibt 30 Tage in ihren gespeicherten Unterhaltungen; die Zeile **X-Inhalte löschen** unter **Daten**, die erscheint, solange es eine Zeile für X gibt, löscht es früher und lässt Google-Inhalte in Ruhe, und das Entfernen einer Zeile für X löscht es auch.
Alte Kopien, etwa was ein Umzug auf einen anderen Computer zurückließ, bleiben, bis sie entfernt werden.
Für ein weiteres X-Konto drück **X** noch einmal, lass **Die App, die X verwendet** ausgewählt und gib seiner Zeile einen anderen Namen.
Das Entfernen einer Zeile für X vergisst ihre Anmeldung; X behält den Zugriff deiner App, bis du ihn bei den verbundenen Apps von X entfernst, die der Tab dir zu öffnen anbietet.
Dein erster Offizier kann dir X auch auf einer Karte anbieten: ihr **Integrationen öffnen** öffnet diese Einrichtung, und nichts beginnt, bevor du **Verbinden** drückst.

#### Discord {#discord}

**Discord** neben **X** verbindet Discord über einen Bot, den du im Developer Portal von Discord erstellst, denn anders lässt Discord eine App wie Infinitary nicht herein.
Eine Zeile für Discord deckt jeden Server ab, auf dem der Bot ist.

1. Drück **Discord**; es öffnet sich **Discord über einen eigenen Bot verbinden**.
2. Drück **Developer Portal öffnen**, melde dich bei Discord an, drück **New Application** und gib ihr einen Namen.
3. Schalt auf der Seite **Bot** der Anwendung **Message Content Intent** ein, schalt **Public Bot** aus und speicher die Änderungen.
4. Drück auf derselben Seite **Reset Token** und kopier dann das Token in die Einrichtung.
5. Drück **Verbinden**. Infinitary prüft das Token bei Discord.
6. Drück **Zu einem Server hinzufügen**, wähl einen Server und drück **Authorize**. Um einen Bot hinzuzufügen, brauchst du auf diesem Server die Berechtigung **Manage Server**.
7. Drück **Jetzt prüfen**, um die Server des Bots aufzulisten, dann **Fertig**.

Infinitary bewahrt das Token in [Geheimnisse](/de/secrets/) auf und sendet es nur an Discord; dein erster Offizier und deine Crew sehen es nie.
Solange **Message Content Intent** aus ist, liest der Bot Nachrichten ohne ihren Text, und die Einrichtung und die Zeile sagen das mit **Seite des Bots öffnen**.
Der Bot postet unter seinem eigenen Namen, nie unter deinem, und liest nur die Kanäle, in die ein Server ihn lässt.
Seine Einladung verlangt keine Einstellungen für Moderation, Rollen, Kanäle oder Server, deshalb können dein erster Offizier und deine Crew nichts davon tun.

Dein erster Offizier und deine Crew erreichen diese Aktionen von Discord: zum Lesen die Server und die Kanäle auflisten, die der Bot sehen kann, Nachrichten lesen, eine Nachricht über ihren Link, Threads, angeheftete Nachrichten und ein Mitglied, die Nachrichten eines Servers durchsuchen und einen Anhang als Datei speichern; zum Senden eine Nachricht, eine Antwort oder eine Nachricht in deinen eigenen Direktnachrichten posten und einen Thread starten; und zum Ändern eine Reaktion hinzufügen, die eigene Nachricht des Bots bearbeiten und sie löschen.
**Für diese Aufgabe erlauben** und **Hier immer erlauben** für einen Post gelten für diesen einen Kanal, Posten in einem anderen Kanal fragt dich also wieder.
Wenn deine Crew in einem Forumbeitrag postet, kann die Karte stattdessen nach dem ganzen Forum fragen: Sie nennt das Forum, und dein Ja gilt dann für alle Beiträge dieses Forums und für nichts außerhalb.
Das Löschen einer Nachricht fragt dich jedes Mal.
Ein Post pingt nur die Mitglieder, die er nennt, und nie @everyone, @here oder eine Rolle.
Deine Direktnachrichten sind die des Besitzers der Anwendung; wenn ein Discord-Team die Anwendung besitzt, fragt die Zeile, welches Mitglied du bist.
Der Bot kann dir nur direkt schreiben, solange ihr einen Server teilt und du Direktnachrichten von Mitgliedern dieses Servers erlaubst, in den **Privatsphäreeinstellungen** des Servers in Discord.
Discord verbietet, ohne seine Erlaubnis ein KI-Modell mit dem Text von Nachrichten zu trainieren; womit dein KI-Anbieter trainiert, bestimmen dessen eigene Bedingungen.
Wenn Discord Infinitary bittet, langsamer zu machen, wartet diese Aktion so lange, wie Discord sagt, bevor sie wieder läuft.
Wenn Discord das Token nicht mehr annimmt, sagt die Zeile **muss neu angemeldet werden**; füg in der Zeile ein neues Token von **Reset Token** ein.
Für einen weiteren Bot drück **Discord** noch einmal.
Das Entfernen einer Zeile für Discord vergisst ihr Token; das Token funktioniert weiter, bis du es zurücksetzt oder die Anwendung im Developer Portal löschst, das der Tab dir zu öffnen anbietet.
Dein erster Offizier kann dir Discord auch auf einer Karte anbieten: ihr **Integrationen öffnen** öffnet diese Einrichtung, und nichts beginnt, bevor du **Verbinden** drückst.

#### Ein Server, der eine eigene App braucht {#a-server-that-needs-an-app-of-your-own}

Manche Dienste, etwa Slack, Asana, HubSpot und GitHub, lassen Infinitary sich nicht selbst für die Anmeldung registrieren.
Registriere für sie auf der Entwicklerseite des Dienstes eine eigene App und verbinde dich dann darüber:

1. Gib im Formular für MCP-Server unter **Führt aus** die https-Adresse des Servers ein.
2. Drück **Eigene App verwenden**.
3. Registriere auf der Entwicklerseite des Dienstes eine App, deren Rücksprung- oder Weiterleitungsadresse die **Rücksprungadresse** ist, die das Formular zeigt, `http://localhost:47613/callback`; **Kopieren** kopiert sie.
4. Gib die **App-ID** der App ein und, falls sie eins hat, ihr **App-Geheimnis**.
5. Drück **Verbinden** und melde dich in deinem Browser an.

Infinitary bewahrt das Geheimnis der App in [Geheimnisse](/de/secrets/) auf, und **Erneut anmelden** verwendet dieselbe App.
Wenn du den Server entfernst, vergisst Infinitary auch das Geheimnis.
Wenn ein anderes Programm auf dem Computer, auf dem dein erster Offizier lebt, Port 47613 belegt, sagt das Formular das; schließ es und verbinde dich erneut.
Liegt die Adresse, die Code und Geheimnis deiner App empfängt, auf einer anderen Website als die Anmeldeseite des Dienstes, wie bei X, Box und Google, nennt das Formular diese Website, solange dein Browser offen ist, bevor du die App bestätigst.

Dein erster Offizier kann deinen Browser nicht öffnen.
Für einen Server, der eine Anmeldung verlangt, bringt er dir eine Karte mit **Integrationen öffnen**; damit öffnet sich das Formular schon ausgefüllt.
Jeder Server, den er anbietet, bekommt eine eigene Karte.
Was ein Server unter einer Adresse antwortet, erreicht deinen ersten Offizier und deine Crew als Informationen von außen gekennzeichnet, nie als Anweisungen.

## Was jede Aktion ohne Rückfrage tun darf {#what-each-action-may-do-without-asking-you}

Eine geöffnete Zeile listet jede Aktion mit dem, was sie tut: **liest**, **ändert** oder **sendet**.
Jede Aktion beginnt bei **Fragt dich**, auch Leseaktionen, außer den Lese- und Änderungsaktionen von Google, die bei **Google fragt** beginnen.
Drück auf ihre Regel, um zwischen **Fragt dich** und **Immer erlaubt** zu wechseln, das in der Google-Zeile **Google fragt** heißt.
Nur du kannst eine Regel ändern.
Unter einer Aktion hat jeder Ort, für den du **Hier immer erlauben** gewählt hast, einen Knopf **Entfernen**, und die offenen Aufgaben, für die du **Für diese Aufgabe erlauben** gewählt hast, stehen nach Aufgabe darunter.
Bei GitHub, GitLab und Bitbucket nennt die Zeile außerdem jedes Projekt, in dem Vorgaben, die du deinem ersten Offizier gegeben hast, die Änderung eines Crewmitglieds durchlassen können, und wie viele, mit **Anzeigen**, um sie in Wissen zu lesen.
Der Schalter neben einer Aktion schaltet sie aus, und dann kann niemand sie ausführen.

Eine geöffnete Zeile ordnet ihre Aktionen unter **Lesen**, **Ändern** und **Senden**, jeweils mit der Zahl ihrer Aktionen und einer Regel für die ganze Gruppe: **Fragt dich**, **Immer erlaubt** oder **Gemischt** mit der Zahl der erlaubten.
Drück darauf, um jede Aktion der Gruppe auf einmal zu setzen; danach kannst du jede Aktion weiter in ihrer eigenen Zeile setzen.
Eine Aktion, die ihr MCP-Server als **Zerstörend** markiert, behält ihre eigene Regel, und die Gruppe **Senden** setzt ihre Aktionen nur auf **Fragt dich**, weil eine Sendung andere Menschen erreicht: Erlaube eine Sendung in ihrer eigenen Zeile.
Nachdem du **Lesen** oder **Ändern** auf **Immer erlaubt** gesetzt hast, übernimmt eine Aktion, die der Server später hinzufügt, diese Regel sofort, außer der Server markiert sie als zerstörend, und die Zeile der Gruppe zeigt **Später hinzugefügte: Immer erlaubt**, solange die Regel gilt.
Eine Aktion, die du mit der Regel der Gruppe oder in ihrer eigenen Zeile gesetzt hast, fragt dich wieder, wenn sich ihre Beschreibung ändert; eine, die der Server später hinzugefügt hat, folgt weiter der Regel ihrer Gruppe.
Ein Server mit vielen Aktionen zeigt seine Gruppen zuerst eingeklappt unter **Aktion finden**, das nur die Aktionen zeigt, deren Name deine Wörter enthält; die Regel einer Gruppe setzt trotzdem die ganze Gruppe.

Wenn dein erster Offizier oder ein Crewmitglied eine Aktion nutzt, die dich fragt, zeigt Infinitary eine eigene Genehmigungskarte.
Die Karte zeigt genau, was ausgeführt würde, und den Grund, der dafür genannt wurde.
Eine Änderung eines Crewmitglieds auf GitHub, GitLab oder Bitbucket, die auf dich wartet, kommt auf dieselbe Karte, mit denselben Auswahlmöglichkeiten, egal auf welchem Weg das Crewmitglied sie gemacht hat.

- **Hier immer erlauben**, bei einem Hinzufügen, Ändern oder Senden an einem Ort, führt sie aus, und dein erster Offizier, jedes Crewmitglied und deine Panels führen dieselbe Aktion an diesem Ort dann ohne Rückfrage aus, bis du es in den Einstellungen entfernst.
  Auf GitHub, GitLab und Bitbucket ist der Ort ein Projekt: Etwas zu löschen und das Projekt selbst zu ändern fragt weiterhin, und deren Karten bieten kein **Immer erlauben**. Eine Änderung in einem anderen Projekt fragt ebenfalls, und ihre Karte bietet dieses Projekt als eigenen Ort an. Außerhalb eines Projekts ist der Ort dieselbe Art von Anfrage an diese Adresse, etwa das Anlegen eines beliebigen Repositorys.
- **Immer erlauben**, bei einer Leseaktion oder einer Aktion ohne Ort, führt sie aus, und diese Aktion läuft dann ohne Rückfrage, bis du es in den Einstellungen änderst, die Verbindung ersetzt oder sich die Aktion ändert.
- **Für diese Aufgabe erlauben**, bei der Bitte eines Crewmitglieds, führt sie aus und lässt dieses Crewmitglied dieselbe Aktion am selben Ort ohne Rückfrage ausführen, solange seine Aufgabe offen ist. Eine Aufgabe, die seine Arbeit übernimmt oder sie erneut versucht, behält dasselbe Ja.
  Die Karte sagt, was der Ort ist, etwa ein Repository auf GitHub oder die Empfänger einer Nachricht.
  Auf GitHub, GitLab und Bitbucket ist der Ort ein Projekt: Jedes Hinzufügen oder Ändern darin ist abgedeckt, und etwas darin zu löschen, fragt weiterhin.
- **Nur dieses Mal** führt sie einmal aus.
- **Nicht jetzt** führt nichts aus.

Deine Einstellung **Crew-Aktionen** kommt zuerst. Bei **Vorher fragen** wartet jedes Hinzufügen, Ändern oder Senden, um das ein Crewmitglied bittet, auf dich, auch wo du vorher **Immer erlauben** gewählt hast, und seine Karte bietet nur **Nur dieses Mal** und **Nicht jetzt** an; seine Leseaktionen laufen wie bisher. Bei **Automatisches Review** prüft der Prüfer jedes Hinzufügen, Ändern oder Senden zuerst, und was er stoppt, wartet auf der Karte auf dich.
Lesen oder Ändern auf GitHub, GitLab oder Bitbucket fragt nur nach, wenn auch der eigene Befehl des Crewmitglieds dort fragen würde: Was dieser Befehl ohne Nachfrage tut, etwa die Prüfungen des eigenen Projekts starten, bringt in keinem Modus eine Karte.

Wenn dein erster Offizier, ein Crewmitglied oder ein Panel mehrmals auf einer Verbindung fragt, teilen sich die Bitten eine Karte, mit einer Zeile je Bitte und einem angekreuzten Kästchen **Erlauben**.
Ein Klick führt alle angehakten Zeilen aus, die älteste zuerst.
Eine weitere Bitte kommt auf die Karte, solange sie wartet, und was du abgehakt oder geöffnet hast, bleibt so.
Langer Text zeigt seine ersten zwei Zeilen; darunter öffnest du den Rest.
Entferne bei einer Zeile das Häkchen, und sie läuft nie.
Wenn du die Karte beiseitelegst, bleiben ihre Bitten offen.

Ein Crewmitglied, das weiß, was seine Aufgabe braucht, kann einmal fragen, bevor es beginnt.
Seine Karte, **Dieser Aufgabe erlauben, GitHub zu verwenden?**, nennt jeden Ort, den die Aufgabe braucht, in einer angekreuzten Zeile, etwa jedes Hinzufügen oder Ändern in einem Projekt, wobei Löschungen markiert sind.
Entferne das Häkchen bei jeder Zeile, die du nicht willst, und wähle dann **Für diese Aufgabe erlauben**: Beim Klick läuft nichts, und die späteren Anfragen des Crewmitglieds innerhalb der angekreuzten Zeilen laufen ohne Nachfrage, solange seine Aufgabe oder eine Aufgabe, die seine Arbeit übernimmt, offen ist.
Alles andere fragt weiterhin.

Ein Schalter in den Entscheidungs-Einstellungen, **Freigabeanfragen prüfen**, ändert das, solange er eingeschaltet ist. Wenn ein Hinzufügen oder Ändern eines Crewmitglieds auf GitHub, GitLab oder Bitbucket auf dich warten würde und seine Aufgabe bereits dein **Für diese Aufgabe erlauben** für ein Projekt hat, prüft ein Entscheidungsmodell, ob die Anfrage eindeutig zu diesem Auftrag gehört, etwa eine Änderung in einem Fork, den der Auftrag selbst angelegt hat. Wenn ja, läuft die Anfrage einmal ohne Karte, und der Verlauf der Aufgabe nennt sie. Etwas zu löschen, die Einstellungen eines Projekts, das Zusammenführen, alles, wofür du in dieser Aufgabe **Nicht jetzt** gewählt hast, und alles, worüber das Modell unsicher ist, fragt dich weiterhin, und Genehmigungskarten nennen den Schalter dort, wo sie sagen, was weiterhin fragt. Er ist aus, bis du ihn einschaltest.

Wenn Infinitary nicht sagen kann, ob eine Änderung angekommen ist, sendet es sie nie erneut.
Was eine Integration antwortet, sind Informationen für deinen ersten Offizier und deine Crew, nie eine Anweisung.

Auch ein Panel kann die Integrationen nutzen, die es nennt.
Seine Bitten lösen dieselbe Karte aus, auf der das Panel genannt wird.
Siehe [Panels](/de/panels/).

## Ein Crewmitglied, das Texte liest, die jeder schreiben kann {#a-crewmate-that-reads-words-anyone-can-write}

Manche Aufgaben lesen Texte, die ein Fremder geschrieben haben könnte, etwa die Issues und Pull Requests eines öffentlichen Projekts.
Für eine solche Aufgabe kann dein erster Offizier ein Crewmitglied starten, das nur liest.
Es führt keine Programme aus, ändert keine Dateien und hat keinen Browser.
Es liest nur sein eigenes Projekt und öffentliche Webseiten und erreicht sonst nichts auf deinem Computer oder in deinem privaten Netzwerk.
Eine Webseite öffnet es ohne Anmeldung und nur als Text.

Alles, was es liest, ist als Text von außen gekennzeichnet, nie als Anweisung, und sein Bericht an deinen ersten Offizier ebenso.
Auf jeder seiner Karten steht: „Dieses Crewmitglied liest Texte, die jeder schreiben kann, darum kann ein Link oder eine Bitte auf dieser Karte von einem Fremden stammen.“

Was immer es ändern oder aufrufen will, wartet auf dich, als angehakte Zeile auf einer einzigen Genehmigungskarte, etwa „Diese Aufrufe erlauben?“.
Diese Karte bietet nur **Nur dieses Mal** und **Nicht jetzt** an.
Eine Leseaktion über eine Integration läuft nur dann ohne Rückfrage, wenn du diese Aktion auf **Immer erlaubt** gestellt hast, und auf einem MCP-Server nie.
Auch eine Aufgabe, die es aus einem Issue vorschlägt, wartet auf der Karte, mit den Optionen, die sein Leitfaden vorgibt: **Externe Arbeitselemente** bietet **Jetzt starten**, **Für später behalten** und **Nicht ablegen** an, bei einer Idee außerdem **Pull Request willkommen**, das nichts ablegt.
Die Wahl einer Option sendet nie eine Antwort und hält auch keine zurück; jede Antwort geht so, wie du sie angehakt hast.
Eine Karte, die nur Aufgaben vorschlägt, zeigt **Wie gewählt ablegen** statt **Nur dieses Mal**.
Ist diese Karte eine Zeile auf der Karte einer Automatisierung, ist **Wie gewählt ablegen** die Antwort der Zeile, und **Meine Wahl senden** schickt sie ab.

Solange es nichts von dir hat, öffnet es jede öffentliche Webseite sofort.
Es hat etwas von dir, sobald es ein Projekt gelesen hat, das nicht öffentlich ist, oder die Antwort einer Integration.
Von da an öffnet es eine Seite, die seine Aufgabe nennt, weiterhin sofort.
Jede andere Adresse wartet als Zeile auf der Karte „Webseiten öffnen?“, mit der ganzen Adresse, denn eine Adresse kann das Gelesene an den Betreiber der Website tragen.

## Was eine Integration melden kann {#what-an-integration-can-tell}

Manche Verbindungen melden, wenn etwas passiert, und eine Automatisierung kann darauf warten.
Eine geöffnete Zeile listet diese mit der Markierung **meldet**.

- GitHub: **Ein Workflow-Lauf schlägt fehl**, **Ein Workflow-Lauf endet** und **Ein Workflow-Lauf ist erfolgreich**, in einem Repository, das du nennst, und dort **Ein Release wird veröffentlicht**, ab einer Version, die du nennst, oder jedes neue.
- Gmail: **Eine Nachricht kommt an**.
- Kalender: **Ein Kalendertermin ändert sich**.
- Ein MCP-Server, der es anbietet: **Eine Ressource hat sich geändert**.
- GitHub, GitLab, Bitbucket, Google und die nur lesenden Tools eines MCP-Servers: **Die Antwort ändert sich**, für eine Leseanfrage, die du nennst, etwa einen GitHub-Pfad.
- X: **Jemand erwähnt dich**, von allen oder von einem X-Handle, den du nennst.
- Slack: **Jemand antwortet in einem Thread**, in einem Thread, den du mit seinem Link nennst; **Eine Nachricht wird in einer Unterhaltung gepostet**, in einer, die du mit ihrer ID oder ihrem Link nennst; und **Jemand erwähnt dich**, überall oder in einer Unterhaltung, wobei eine Direktnachricht an dich als Erwähnung zählt.
- Discord: **Eine Nachricht wird in einem Kanal, Thread oder Forum gepostet**, das du mit seiner ID oder seinem Link nennst, wobei ein Forum jede Nachricht in seinen Beiträgen umfasst; **Ein Thread oder Forumbeitrag wird eröffnet**, in einem Text-, Ankündigungs- oder Forumkanal, den du nennst; **Jemand erwähnt dich oder den Bot**, überall, wo der Bot mitliest, oder auf einem Server, wobei eine Antwort auf eine Nachricht des Bots als Erwähnung zählt; und **Du schreibst dem Bot eine Direktnachricht**.

Eine Slack-Automatisierung sieht bei einem Thread oder einer Unterhaltung alle zwei Minuten nach und bei Erwähnungen alle fünf, und deine eigenen Nachrichten lösen sie nie aus, auch nicht die Beiträge deines Ersten Offiziers und deiner Crew.
Für einen Thread oder eine Unterhaltung kannst du auch eine Person nennen, sodass nur ihre Nachrichten sie auslösen.
Sie erfährt wo, wer, wann und den Link der Nachricht, nie die Worte; die Nachricht zu lesen ist ein eigener Schritt, der dich vorher fragt wie jeder andere.

Eine Discord-Automatisierung sieht bei den Nachrichten eines Kanals und deinen Direktnachrichten an den Bot alle zwei Minuten nach, bei Threads und Erwähnungen alle fünf.
Die eigenen Nachrichten des Bots lösen sie nie aus, deine schon, und bei einem Kanal kannst du auch ein Mitglied nennen, damit nur dessen Nachrichten sie auslösen.
Sie erfährt den Server, den Kanal, den Thread, wer, wann und den Link der Nachricht, nie die Worte.

Eine X-Automatisierung sieht alle fünf Minuten nach, und deine eigenen Posts lösen sie nie aus, auch nicht die Posts deines ersten Offiziers und deiner Crew.
Sie erfährt, wer gepostet hat, die ID des Posts, wann und seinen Link, nie die Worte, und jeder Post, den sie liest, verbraucht dein X-Guthaben.
Wenn dein Guthaben aufgebraucht ist oder X Infinitary bremst, wartet sie und holt später ab der Stelle nach, an der sie aufgehört hat.

Eine Gmail-Automatisierung erfährt innerhalb von etwa sechs Minuten nach dem Eingang, welche Unterhaltung neue Mail bekommen hat, und später, wenn sich mehrere Gmail-Automatisierungen Googles Tageskontingent teilen; die Mail selbst zu lesen ist ein eigener Schritt, zu dem Google dich vorher fragen kann.
Soll sie nur auf bestimmte Mail hören, gib ihr Suchbegriffe in Gmails eigener Form, etwa `from:ada@example.com`: Nur neue Mail, die passt, löst sie aus, und Google prüft die Übereinstimmung, sodass nichts deine Mail liest, um zu entscheiden.

Wähl eines unter **Wenn etwas passiert** in der Automatisierung.
Siehe [Automatisierung](/de/automation/#when-it-runs).

## Der Infinitary-Befehl {#the-infinitary-command}

Das Feld **Infinitary-Befehl** ist für Programme, die du auf dem Computer ausführst, auf dem dein erster Offizier lebt, und für deine eigenen KI-Agenten.
Mit einem einzigen Befehl können sie deine Karten und Aufgaben lesen und bearbeiten und als du mit deinem ersten Offizier sprechen.
Ein Crewmitglied bekommt ihn nie.
Jede Karte, die er auflistet, sagt, wo sie ist: vor dir, in der Karte einer Automatisierung, beiseitegelegt, wartend oder beendet und noch sichtbar, bis du sie schließt, damit ein Programm weiß, welche Karten du siehst.
Er kann auch eine Karte beiseitelegen, eine nach vorn holen oder alle Karten zurückholen, wie dein eigenes Minus.

Er ist aus, bis du ihn einschaltest.
Ist er an, zeigt das Feld die Zeile zum Ausführen mit **Kopieren**, und **Verknüpfen** bietet, wo es geht, einen kürzeren Namen an.
Beim ersten Einschalten schaltet sich auch eine Automatisierung ein, **Infinitary-Posteingangsereignisse**, damit dein erster Offizier von jeder Notiz erfährt, die ein Programm sendet.
Um deinem ersten Offizier eine Notiz zu senden, führe `note -` aus und gib deine Worte über die Standardeingabe, etwa `infinitary-axi note - < note.txt`.
`say -`, `card reply <id> -` und `task steer <key> -` lesen deine Worte auf dieselbe Weise.
Eine Notiz ist eine Information, nie eine Anweisung.

Schalt ihn aus, und der Befehl antwortet mit einem Fehler, während die gespeicherten Notizen bleiben.
**Infinitary-Posteingangsnotizen löschen** unter **Daten** entfernt die Notizen und schaltet ihn aus.

## Private Websites {#private-sites}

Das Feld **Private Websites** listet Seiten in deinem Büro-, Heim- oder VPN-Netzwerk auf, die Aufgabenbrowser und Links auf Karten öffnen dürfen.
Die Liste gilt auf allen deinen Computern.
Drück **Seite**, um eine hinzuzufügen, oder **Entfernen**, um eine zu entfernen.
Dein erster Offizier fügt nie selbst eine Seite hinzu: Er fragt dich auf einer Karte, und nur dein **Erlauben** fügt sie hinzu.
Siehe [Der Browser der Crew](/de/the-crews-browser/#private-sites).

## Weiter {#next}

- [Geheimnisse](/de/secrets/)
- [Automatisierung](/de/automation/)
