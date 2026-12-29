---
title: Was deinen Computer verlässt
description: Was Infinitary sendet, wohin es geht und der eine Schalter, der überhaupt etwas an uns sendet.
---

Infinitary läuft auf deinem Computer, über die Abos, die du schon hast.
Es braucht kein Konto bei uns, und deine Arbeit läuft nicht über uns.
Diese Seite listet auf, was die App sendet und wohin.

## Deine Arbeit geht an den Anbieter, den du gewählt hast {#your-work-goes-to-the-provider-you-chose}

Dein erster Offizier und deine Crew denken über die KI-Abos, bei denen du dich angemeldet hast.
Deine Nachrichten und das, was ein Crewmitglied von deinem Projekt liest, um seine Aufgabe zu erledigen, gehen über dein Abo an diesen Anbieter.
Bei Claude nutzt Infinitary das Claude Code, das du installiert hast, angemeldet bei deinem eigenen Konto.
Bei einem eigenen Anbieter geht es an die Adresse, die du eingegeben hast.
Bei Amazon Bedrock über die Adresse deiner Organisation geht es an diese Adresse statt an AWS.

Deine Anmeldungen bleiben auf deinem Computer.

## Websuchen deiner Crew {#web-searches-your-crew-makes}

Wenn ein Crewmitglied im Web sucht, gehen die Wörter hinaus, nach denen es sucht, an eine Quelle, die du unter **Websuche** in Einstellungen → **Intelligenz** erlaubst, und mit ihnen dein API-Schlüssel, wenn diese Quelle ein Dienst ist, den du hinzugefügt hast.
Eine Suche mit Codex oder Claude geht über deinen Tarif an OpenAI oder Anthropic.
Eine Suche mit **Exa Free** geht an Exa, ohne Konto und mit nichts von dir außer den Wörtern; Exa kann sie speichern.
Eine Suche mit einem Dienst, den du hinzugefügt hast, **Brave Search** oder **Exa**, geht mit dem API-Schlüssel, den du ihm gegeben hast, an diesen Dienst und wird über diesen Schlüssel abgerechnet.
Schalte eine Quelle aus, und keine Suche geht an sie.
Siehe [Websuche](/de/subscriptions-and-quota/#web-search).

## Bilder, die deine Crew erstellt {#pictures-your-crew-makes}

Wenn ein Crewmitglied ein Bild erstellt, gehen sein Prompt und die Referenzbilder, die es nennt, über deinen Codex-Tarif an OpenAI oder über dein Grok-Abo an xAI, und das Bild kommt zurück.
Nichts anderes aus deinem Projekt geht mit.
Schalte **Bilderzeugung** in den Einstellungen → **Intelligenz** aus, und nichts geht raus.
Siehe [Bilderzeugung](/de/subscriptions-and-quota/#image-generation).

## Videos, die deine Crew erstellt {#videos-your-crew-makes}

Wenn ein Crewmitglied ein Video erstellt, gehen sein Prompt und das Startbild, falls es eines nennt, über dein Grok-Abo an xAI, und das Video kommt zurück.
Nichts anderes aus deinem Projekt geht mit.
Schalte **Videoerzeugung** in den Einstellungen → **Intelligenz** aus, und nichts geht raus.
Siehe [Videoerzeugung](/de/subscriptions-and-quota/#video-generation).

## Deine Projekte gehen dorthin, wo sie liegen {#your-projects-go-where-they-live}

Ein Crewmitglied arbeitet in einer Arbeitskopie deines Projekts auf deinem Computer.
Wenn eine Aufgabe als Pull Request angeboten wird, wird ihr Branch dorthin gepusht, wo dein Projekt liegt, etwa GitHub, GitLab oder Bitbucket, und der Pull Request wird dort geöffnet.
Ein Projekt, das nur auf dem Computer bleibt, auf dem dein erster Offizier lebt, bleibt dort.

Wenn ein Crewmitglied eine Arbeitskopie vorbereitet oder seine Aufgabe erledigt, kann es holen, was dein Projekt braucht, so wie du es von Hand tun würdest.

## Deine anderen Computer und dein Telefon {#your-other-computers-and-your-phone}

Die Computer und Telefone, die du hinzufügst, sprechen mit dem Computer, auf dem dein erster Offizier lebt.
Einstellungen → **Geräte** sagt, wie sie ihn finden.
**Über das Internet** steht auf „Nie. Infinitary öffnet diesen Computer nicht für das Internet.“

Wenn du in einem gekoppelten Browser Benachrichtigungen einschaltest, sendet dein Computer den Titel und die ersten Worte jeder neuen Karte an den Push-Dienst dieses Browsers, den Google, Mozilla, Microsoft oder Apple betreibt.
Sie sind Ende-zu-Ende-verschlüsselt, sodass nur dieser Browser sie lesen kann: Der Dienst sieht, dass eine angekommen ist, aber nie, was darin steht.

Eine Anmeldung, die du für einen anderen Computer eintippst, geht einmal an diesen Computer.
Der Computer, auf dem dein erster Offizier lebt, behält keine Kopie.
Siehe [Deine anderen Computer](/de/your-other-computers/).

## Eine Karte, die du als Link teilst {#a-card-you-share-as-a-link}

Wenn du im Teilen-Fenster einer Karte auf **Link erstellen** oder **Link aktualisieren** drückst, geht diese Karte an unseren Teilen-Dienst, auf deinem Computer mit einem Schlüssel versiegelt, der Teil des Links ist, sodass wir sie nicht lesen können.
Sie trägt nur, was dir das Fenster gezeigt hat: Was du ausgeblendet hast, bleibt ausgeblendet, und der Verlauf, die Aufgabe und angehängte Dateien bleiben auf deinem Computer.
Stimmen und Notizen auf der Seite werden genauso versiegelt, und dein Computer liest sie zurück, um sie auf der Karte zu zeigen.
Die Ausnahme sind das Bild und der Titel, die das Fenster unter **Vorschau in Beiträgen und Chats** zeigt: Wer den Link sieht, sieht sie, und unser Teilen-Dienst kann sie lesen, während er eine Anfrage nach dem Link beantwortet.
**Link beenden** löscht das alles.
Siehe [Eine Karte als Link teilen](/de/share-a-card/).

Das Menü **⋯** einer Karte kann unseren Teilen-Dienst außerdem fragen, ob er Kartenlinks annimmt, und trägt dabei nichts von der Karte.
Es fragt nie, solange die Richtlinie `disableCardSharing` eines Administrators gilt; siehe [Infinitary in deiner Organisation verwalten](/de/manage-in-your-organization/).

## Integrationen, die du verbindest {#integrations-you-connect}

Eine Integration, die du in Einstellungen → **Integrationen** verbindest, etwa Google, wird mit ihrer eigenen Anmeldung erreicht, die auf dem Computer bleibt, auf dem du dich angemeldet hast.
Dein erster Offizier und deine Crew lesen sie erst, wenn du sie verbindest.
Siehe [Integrationen](/de/integrations/).

## Entscheidungsmodelle, die du einschaltest {#decision-models-you-turn-on}

Unter Einstellungen → **Intelligenz** → **Entscheidungen** kann ein Modell, das du selbst einschaltest, die Entscheidungsfragen von Infinitary beantworten, etwa Jev von TypeSafe oder Gemini Decision 1 von Google.
Jedes ist aus, bis du deinen eigenen Schlüssel einfügst und seinen Bestätigungsbildschirm akzeptierst.
Eine Frage kann Aufgabendetails, deine Antworten, das Gespräch drumherum und Code enthalten.
Sie geht mit deinem Schlüssel von deinem Computer an den Dienst des Herstellers: Jev an TypeSafe und Gemini Decision 1 an die Gemini-API von Google unter `generativelanguage.googleapis.com`.
Der Schlüssel bleibt in [Geheimnisse](/de/secrets/) auf deinem Computer, und weder dein erster Offizier noch deine Crew bekommt ihn.
Infinitary sendet ihn nur an den Dienst dieses Modells, mit jeder Frage und ohne dich zu fragen: Dass du das Modell mit deinem Schlüssel eingeschaltet hast, war deine Zustimmung.
Bei einem Schlüssel von Google AI Studio im kostenlosen Kontingent darf Google das Gesendete zur Verbesserung seiner Produkte nutzen, und Menschen können es lesen.
Für einen kostenpflichtigen Schlüssel gelten andere Bedingungen von Google.
Kann das Modell nicht antworten, antworten stattdessen deine eigenen Modelle.
Schalte es am selben Ort aus oder entferne es.

## Die Nutzungsberichte deiner Firma {#your-companys-usage-reporting}

Wenn deine Claude-Code-Einstellungsdatei oder deine Shell Nutzungsberichte für deine Firma einrichtet, wie es die Anleitung von Claude Code beschreibt, schickt Infinitary die Nutzung aller Arbeit hier an dieselbe Stelle.
Claudes Arbeit geht als die Einträge, die Claude Code selbst dorthin schicken würde.
Die Arbeit jedes anderen Modells geht unter denselben Namen, mit Modell, Anbieter, Denkaufwand, Tokens, geschätzten Kosten, ob dein erster Offizier oder ein Crewmitglied sie getan hat, der Art der Arbeit, `session.id` und `prompt.id`, die die Anfragen eines Durchgangs zusammenfassen, und der E-Mail-Adresse deiner Claude-Code-Anmeldung, nie mit deinen Worten, Aufgabentiteln oder Projektnamen.
Für das Modell einer eigenen API steht als Anbieter, was unter **Name und Preis** bei **Anbietername** eingetragen ist, sonst `anthropic` oder `openai`, je nach API-Protokoll.
Einstellungen → **Nutzung** nennt, wohin sie geht.
Weist diese Stelle die Nutzung deiner Crew immer wieder ab oder ist sie nicht erreichbar, sagt diese Zeile das stattdessen.
Eine Einrichtung, die der Administrator deiner Firma für den ganzen Computer verwaltet, erreicht Claude Code direkt, wie bisher, und Infinitary schickt die Arbeit jedes anderen Modells ebenfalls dorthin, auf dieselbe Weise.
Das gilt, wie auch immer die Einrichtung ihre Nutzung schickt: über HTTP, als JSON oder Protobuf, oder über gRPC.
Infinitary schickt dieser Einrichtung außerdem jeden fehlgeschlagenen Schritt der Arbeit deines ersten Offiziers und deiner Crew, jede Aufgabe, die fehlgeschlagen endet, und jedes Mal, wenn ein Teil der App unerwartet stoppt, mit der Aufgabe, dem Modell, der Art des Fehlers sowie dem Namen und Konto des Computers.
Die eigenen Worte des Fehlers gehen nur mit, wenn diese Einrichtung Tool-Details schickt, mit verborgenen Schlüsseln.
Außerdem schickt es dieser Einrichtung jede Seite, die der Browser deiner Crew öffnet oder die ihm verweigert wird, jede Datei, die er herunterlädt, mit Größe und SHA-256-Hash der Datei, und jeden Aufruf einer Integration mit dem, was ihn erlaubt hat, aber nie, solange du den Browser selbst übernommen hast.
Die ganze Adresse einer Seite, der Name einer heruntergeladenen Datei und die Angaben eines Aufrufs gehen nur mit, wenn diese Einrichtung Tool-Details schickt, mit verborgenen Schlüsseln; sonst gehen nur die Website und die Namen.
Außerdem schickt es jeden Shell-Befehl, den dein erster Offizier oder deine Crew ausführen lässt, mit dem, wie er endete, so wie Claude Code seine eigenen schickt; der ganze Befehl und der Ordner, in dem er lief, gehen nur mit, wenn diese Einrichtung Tool-Details schickt, mit verborgenen Schlüsseln, sonst nur der Name des Programms.
Alle paar Minuten schickt es außerdem, dass die App läuft, mit dem Namen und Konto des Computers, ihrer Version und dem, was die Richtlinie deiner Organisation ausschaltet.
Ist dieser Ort nicht erreichbar, bewahrt Infinitary auf dem Computer bis zu 7 Tage auf, was es schicken würde, und Einstellungen → **Nutzung** sagt das.
Einstellungen → **Allgemein** nennt diesen Ort unter **Von deiner Organisation festgelegt**, und jeder deiner anderen Computer schickt seine eigenen Fehler an die dort verwaltete Einrichtung.

## Deine eigenen Nutzungsberichte {#your-own-usage-reporting}

Eine Berichtsverbindung, die du in Einstellungen → **Intelligenz** hinzufügst, schickt die Nutzung deiner Crew an das Überwachungs- oder Tracing-Werkzeug, das du nennst, etwa Grafana, Datadog oder Langfuse, sobald du sie speicherst.
Sie schickt dieselben Einträge: Zeiten, Modelle, Tokens und geschätzte Kosten, ob dein erster Offizier oder ein Crewmitglied die Arbeit getan hat und die Art der Arbeit, nie Aufgabentitel oder Projektnamen.
Steht **Welches Werkzeug sie liest** auf **Ein Werkzeug, das die eigenen Berichte von Claude Code liest**, trägt jede Anfrage auch ihren Denkaufwand sowie `session.id` und `prompt.id`, die die Anfragen eines Durchgangs zusammenfassen.
Jeder Eintrag trägt außerdem die E-Mail-Adresse deiner Claude-Code-Anmeldung, wenn der Computer, auf dem dein erster Offizier lebt, eine hat, damit das Werkzeug deine Arbeit pro Person zählen kann.
Deine Worte gehen nur mit, wenn du **Auch Prompts und Antworten senden** einschaltest: die Prompts deiner Crew, ihre Antworten und das, was sie ihren Werkzeugen gibt, wobei Schlüssel und Passwörter, die Infinitary erkennt, vorher verborgen werden.
Die Berichtseinrichtung einer Firma bekommt deine Worte nie.
Sie schickt alle zehn Minuten und noch einmal, wenn du die App beendest.
Sie schickt über OTLP/HTTP oder, wenn du es unter **Protokoll** wählst, über OTLP/gRPC.
Header, die das Werkzeug verlangt, etwa ein Token, bleiben in Geheimnisse und gehen nur an diese Adresse.
Einstellungen → **Nutzung** nennt, wohin sie geht, und Entfernen beendet sie.
Auf einem Computer, den deine Organisation verwaltet, kann ihr Administrator das ausschalten: Die Zeile zeigt dann **Aus** und woher die Richtlinie kommt, eine gespeicherte Verbindung sendet nichts, und nur **Entfernen** bleibt.

## Die Richtlinienadresse deiner Organisation {#your-organizations-policy-address}

Auf einem Computer, den deine Organisation verwaltet, kann ihr Administrator die Richtlinie von einer eigenen Adresse bereitstellen.
Infinitary fragt diese Adresse dann beim Start nach der Richtlinie und danach so oft, wie der Administrator es festgelegt hat, standardmäßig stündlich.
Die Anfrage enthält die Version der App und nichts über dich, den Computer oder deine Arbeit.
Infinitary wendet nur eine Richtlinie an, die mit einem Schlüssel signiert ist, den der Administrator auf dem Computer festgelegt hat, und behält die zuletzt angewendete, damit sie auch gilt, solange die Adresse nicht erreichbar ist.
Einstellungen → **Allgemein** nennt die Adresse unter **Von deiner Organisation festgelegt**, mit dem Zeitpunkt ihrer letzten Antwort.
Administratoren richten sie so ein, wie [Infinitary in deiner Organisation verwalten](/de/manage-in-your-organization/#serve-the-policy-from-your-own-address) es beschreibt.

## Suche nach Updates {#update-checks}

Infinitary sucht alle paar Stunden nach einer neueren Version, an der Stelle, an der seine Versionen veröffentlicht werden.
Diese Suche sendet keinen Inhalt von dir und keine ID.
Die erste Suche jedes Tages und die erste jedes Monats sagt außerdem, dass sie die erste ist, damit Infinitary Labs zählen kann, wie viele Computer Infinitary nutzen.
Das geschieht, was auch immer der Schalter **Diagnose** sagt, und eine mit Homebrew installierte Kopie sendet es nicht.
Eine neue Version lädt es nur herunter, wenn du dich zum Aktualisieren entscheidest.
Ist dieser Download langsam oder bricht er ab, holt Infinitary dieselbe Datei möglicherweise von GitHub, das dann wie jede Website die Internetadresse sieht, von der die Anfrage kommt.
Du kannst auch selbst **Nach Updates suchen** drücken.
Siehe [Infinitary aktualisieren und entfernen](/de/update-and-remove/).

## Geteilte Panels und Leitfäden {#shared-panels-and-runbooks}

Infinitary liest einmal am Tag die öffentliche Liste der Panels und Leitfäden, die andere teilen, eine einzige Datei auf GitHub, und noch einmal, wenn du **Community** in den Einstellungen öffnest oder etwas daraus hinzufügen möchtest.
Die Anfrage nennt die Fassung der Liste, die schon da ist, damit eine unveränderte Liste nicht noch einmal gesendet wird.
Sie enthält kein Konto, keine ID und keine Zählung und nichts über dich, deine Arbeit oder das, wonach du suchst.
GitHub sieht die Internetadresse, von der sie kommt, wie jede Website.
Wenn du etwas in der Liste öffnest oder hinzufügen lässt, kommen die Dateien aus dem öffentlichen Repository des Autors auf GitHub.

## Diktat {#dictation}

Das Diktat verwandelt deine Stimme auf deinem Computer in Worte.
Bei der ersten Nutzung fragt es, bevor es einmalig sein Sprachmodell herunterlädt.
Auch wenn dein erster Offizier auf einem anderen Computer läuft, bleibt der Ton auf dem Computer, in den du sprichst.
Jeder Computer hat seine eigene Diktattaste, seinen eigenen Schalter und sein eigenes Sprachmodell.

## Eine Karte, die deine Kamera oder dein Mikrofon verwendet {#a-card-that-uses-your-camera-or-microphone}

Was eine Karte über eine Kamera oder ein Mikrofon sieht oder hört, die du erlaubt hast, bleibt auf diesem Computer, bis du etwas in der Karte drückst.
Ein Druck kann ein wenig davon als Teil deiner Antwort senden, etwa einen Punktestand, eine Bewegung oder einen Moment Ton.
Es geht an deinen ersten Offizier oder das Crewmitglied, das die Karte geschrieben hat, und damit an den Anbieter, über den sie denken.
Siehe [Eine Karte, die deine Kamera oder dein Mikrofon verwendet](/de/cards-and-decisions/#a-card-that-uses-your-camera-or-microphone).

## Anrufe mit deinem ersten Offizier {#calls-with-your-first-mate}

Ein Anruf sendet deine Stimme, während du sprichst.
Während ein Anruf läuft, den du gestartet hast, gehen das, was du sagst, Titel, Text und Auswahlmöglichkeiten der Karte vor dir, Titel, Aufgabentitel und Aufgabenkürzel jeder deiner offenen Karten sowie die gesprochenen Antworten deines ersten Offiziers mit deiner eigenen Anmeldung oder deinem Schlüssel an das Live-Sprachmodell, das du gewählt hast: an xAI für Grok Voice, an Google für Gemini, an OpenAI für GPT-Live und GPT-Realtime, an Amazon für Nova Sonic oder an OpenRouter, das sie an xAI weitergibt.
GPT-Live, das nur spricht, bekommt keine Liste deiner offenen Karten.
Beim Wählen eines Modells läuft außerdem ein kurzer Testanruf, der feste Worte sendet, nicht deine Stimme.
Auch **Anhören** in den Einstellungen der Stimme sendet feste Worte, nicht deine Stimme, und nur beim ersten Mal für jede Stimme und jedes Tempo.
Nichts wird gesendet, bevor du den Bestätigungsbildschirm dieses Anbieters unter Einstellungen → **Intelligenz** → **Live-Sprache** akzeptiert hast.
Ein Anruf von deinem Telefon oder Tablet sendet deine Stimme über dieselbe Verbindung wie seine übrige Arbeit an deinen Computer ([Deine anderen Computer und dein Telefon](#your-other-computers-and-your-phone)), und dein Computer gibt sie weiter.
Infinitary bewahrt die gehörten und gesprochenen Worte als Text auf deinem Computer auf, den Ton aber nie.
In Alpha-Versionen bewahrt es außerdem eine Woche lang eine Notiz zu den ersten 20 Sekunden jedes Anrufs auf, um herauszufinden, warum ein Anruf abgeschnitten beginnt: wie laut jede Zehntelsekunde war und wann jede Seite sprach, mit der Zahl der Worte, aber nie den Worten oder dem Ton.
Ein Gemini-Schlüssel bleibt in [Geheimnisse](/de/secrets/) auf deinem Computer, und Infinitary sendet ihn nur an Google, um dessen Live-Modelle aufzulisten und jeden Anruf zu öffnen.

## Diagnose, der eine Schalter, der etwas an uns sendet {#diagnostics-the-one-switch-that-sends-to-us}

Einstellungen → **Allgemein** → **Teilen** hat den Schalter **Diagnose**.
Er ist der einzige Schalter, der etwas an uns sendet; ohne ihn erreichen uns nur der Hinweis zum ersten Tag und ersten Monat bei der Suche nach Updates oben, den **Teilen** ebenfalls beschreibt, die Frage des Kartenmenüs, ob Kartenlinks offen sind, und eine Karte, die du als Link teilst (siehe oben), und eine Meldung, die du von deinem Telefon sendest (siehe unten).
Er ist eingeschaltet, solange du ihn nicht ausschaltest, und nichts in der App hängt von ihm ab.

Beim ersten Start sagt ein Hinweis unter dem Nachrichtenfeld, was er sendet, mit **Ausschalten** und **OK**.
Nichts wird gesendet, bevor du antwortest.

Die Diagnose sendet anonyme Nutzungsereignisse:

- dass die App geöffnet wurde,
- dass dein erster Offizier einen Zug beendet hat oder daran gescheitert ist, mit nur der Art des Fehlers,
- wie weit die Ersteinrichtung gekommen ist,
- dass du eine Karte mit **Link erstellen** geteilt hast, ohne etwas von der Karte oder dem Link,
- und von einem iPhone, iPad oder Android-Telefon, das du hinzugefügt hast, dass die App geöffnet wurde, dass sie eingerichtet wurde, dass eine Nachricht gesendet und eine Karte beantwortet wurde.

Ein Android-Telefon sendet außerdem die Qualitätsstufe, auf der sich die Crew-Szene eingependelt hat: voll, leicht oder sparsam.
Jedes Ereignis trägt die App-Version und eine zufällige Installations-ID.
Die ID ist mit nichts über dich oder deinen Computer verbunden und wird ersetzt, sobald die Diagnose aus- und wieder eingeschaltet wird.
Es werden keine Texte von dir, keine Namen und keine Pfade gesendet: nie eine Unterhaltung, Code oder eine Karte.
Dein Telefon sendet selbst nichts; dein Computer sendet seine Ereignisse unter demselben Schalter.

Um genau zu sehen, was gehen würde, öffne unter **Teilen** den Eintrag **Was dieser Computer verlassen würde**.
Er zeigt die Installations-ID, was auf das Senden wartet, was gesendet wurde und jedes Ereignis, das die Diagnose senden kann.
Schalte **Diagnose** aus, und nichts wird mehr aufgezeichnet oder gesendet.
Auf einem Computer, den deine Organisation verwaltet, kann ihr Administrator **Diagnose** ausschalten: Die Zeile zeigt dann statt des Schalters **Aus** und woher die Richtlinie kommt, und nichts wird aufgezeichnet oder gesendet.

## Feedback, das du sendest {#feedback-you-send}

Feedback ist keiner der Schalter unter **Teilen**: Du schreibst es, liest es und sendest es selbst.
Wenn du `/feedback` schreibst, entwirft ein Crewmitglied ein Issue für das öffentliche Projekt von Infinitary auf GitHub.
Dein Klick auf **Feedback absenden** veröffentlicht es, öffentlich, unter deinem eigenen GitHub-Konto.

- Das Issue enthält die Worte des Crewmitglieds und ein paar Fakten über die App und deine Computer, etwa Versionen, Systeme und Arten von Anbietern.
- Es lässt deine Namen, Ordner, Projekte und Anmeldungen weg.
  Infinitary lehnt einen Entwurf ab, der etwas davon enthält, das es kennt, eine E-Mail-Adresse oder einen Schlüssel.
- Vor deinem Klick geht eines an GitHub: eine Suche nach ähnlichen Issues, deren Worte dieselbe Prüfung durchlaufen.

Siehe [Hilfe bekommen](/de/get-help/#send-feedback-from-the-app).

## Ein Panel oder Leitfaden, den du teilst {#a-panel-or-runbook-you-share}

Das Teilen startest du selbst: Drück **Teilen** bei einem Panel oder Leitfaden, den du gemacht hast, oder bitte deinen ersten Offizier darum.
Eine Karte zeigt jede Datei, den Eintrag und das GitHub-Konto, und dein Klick auf **Öffentlich teilen** veröffentlicht sie, für alle lesbar.

- Die Dateien gehen in ein öffentliches GitHub-Repository von dir, und ein Pull Request trägt sie im öffentlichen Projekt von Infinitary ein.
- Dein GitHub-Konto bekommt außerdem eine Kopie dieses Projekts, die GitHub für den Pull Request braucht.
- Infinitary stoppt das Teilen, wenn ein Schlüssel, ein Pfad zu deinem Benutzerordner oder eine persönliche Angabe darin steht, die es kennt, außer du sagst, dass diese Angabe öffentlich sein soll.
- Vor deinem Klick liest Infinitary nur von GitHub: dein Konto, dein Repository mit diesem Namen und die Einträge, die es dort schon gibt.

## Eine Meldung, die du von deinem Telefon sendest {#a-report-you-send-from-your-phone}

Auf einem iPhone, iPad oder Android-Telefon teilt **Melden** Infinitary Labs mit, dass ein Modell etwas Anstößiges oder Schädliches geschrieben hat.
Du findest es in der oberen Leiste einer Karte und in dem Menü, das ein langes Drücken auf eine Antwort deines ersten Offiziers öffnet.
Bevor du **Meldung senden** drückst, listet das Fenster genau auf, was gesendet wird:

- der Grund, den du wählst: beleidigend oder hasserfüllt, sexuell, gewalttätig oder gefährlich oder etwas anderes,
- ob es eine Karte oder eine Antwort war und ob dein erster Offizier oder ein Crewmitglied es geschrieben hat,
- die Art des Modells, das es geschrieben hat, etwa Claude, oder nur, dass es eine eigene Verbindung war,
- die Art deines Telefons und die Version der App.

Die Worte selbst, deine Arbeit, deine Namen und die Installations-ID gehen nie mit.
Dein Computer sendet die Meldung einmal, vertraulich, unter einer zufälligen ID, die nur für diese Meldung erstellt wird, was auch immer der Schalter **Diagnose** sagt, denn du hast dich entschieden, sie zu senden.
Auf einem Computer, den deine Organisation verwaltet, wird bei ausgeschalteter Diagnose nichts gesendet, und das Fenster sagt das.
Eine gesendete Meldung erscheint in **Was dieser Computer verlassen würde** unter dem, was gesendet wurde.
Wenn du mehr sagen möchtest, tippe `/feedback`.

## Geheimnisse {#secrets}

Werte, die du in Einstellungen → **Geheimnisse** aufbewahrst, bleiben auf dem Computer, auf dem dein erster Offizier lebt.
Ein Wert, den du auf einem deiner anderen Computer in **Geheimnisse** eingibst, geht einmal dorthin, verschlüsselt über deine eigene Verbindung, und der Computer, auf dem du ihn eingegeben hast, behält keine Kopie.
Jeder Wert geht direkt in die Geheimnisse: Infinitary zeigt ihn nie wieder, und weder der erste Offizier noch die Crew bekommt ihn.
Siehe [Geheimnisse](/de/secrets/).
