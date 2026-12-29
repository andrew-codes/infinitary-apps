---
title: Installieren
description: Lade die stabile Version von Infinitary für Mac, Linux oder Windows herunter oder hol sie dir für iPhone und iPad im App Store.
---

Lade die stabile Version von Infinitary für [Mac](https://getinfinitary.com/downloads/#macos), [Linux](https://getinfinitary.com/downloads/#linux) oder [Windows](https://getinfinitary.com/downloads/#windows) herunter.
Willst du einen Download überprüfen, vergleiche seine SHA-256-Prüfsumme mit der, die auf der Download-Seite neben dieser Datei steht.

## Auf einem Mac {#on-a-mac}

Lade das **Disk-Image (.dmg)** für einen Mac mit Apple-Chip oder einen Intel-Mac herunter.
Öffne es und zieh Infinitary in **Programme**.
Wählst du stattdessen das **ZIP**, öffne es und verschieb die entpackte Infinitary-App in **Programme**.

## Auf Linux {#on-linux}

Wähl das **.deb**-Paket für Ubuntu oder Debian oder das **.rpm**-Paket für Fedora oder openSUSE und öffne es mit der Software-Installation deines Systems.
openSUSE fragt nach, bevor es ein Paket ohne Signatur installiert, also installier das .rpm dort im Terminal mit `sudo zypper install --allow-unsigned-rpm ./infinitary-*.rpm`.
Für Arch oder Omarchy nutz das Arch-Paketrezept; für NixOS das Nix-Rezept.
Auf anderen x64- oder ARM64-Linux-Systemen lade das **AppImage** herunter, erlaube ihm in den Dateieigenschaften, als Programm zu laufen, und öffne es dann.
Mit einem AppImage kann dein Computer nicht bestätigen, dass du es bist, deshalb lassen sich die Nutzungen deiner Crew dort nur von einem Telefon, Mac oder Windows-PC erlauben, das sie freigibt; die .deb-, .rpm- und Arch-Pakete bestätigen dich auf dem Computer selbst.

Auf Linux mit systemd führt Infinitary die Programme deiner Crew in einer eigenen Gruppe aus, mit niedrigerer Prozessorpriorität als dein Desktop und unter einem Speicherlimit, das Platz für die App und deinen Desktop lässt.
Erreichen ihre Programme dieses Limit, bremst dein Computer sie und beendet eines nur, wenn das nicht reicht; das Crewmitglied, dem das Programm gehörte, erfährt davon und entscheidet, was zu tun ist.
Ohne systemd, etwa in einem Container, gibt es kein solches Limit, und wenn der Speicher ausgeht, beendet dein Computer eines der Programme deiner Crew vor Infinitary.

## Auf Windows {#on-windows}

Infinitary für Windows ist experimentell.
Lade den **Installer (.exe)** für einen Windows-11-PC mit einem 64-Bit-Prozessor von Intel oder AMD herunter.
Der Installer ist noch nicht mit einem Zertifikat signiert, das Microsoft überprüft, daher kennt Windows seinen Herausgeber nicht und warnt vor der Installation zweimal:

1. Wenn dein Browser sagt, dass die Datei nicht häufig heruntergeladen wird, wähl **Beibehalten** und dann **Trotzdem beibehalten**.
2. Wenn du ihn öffnest, meldet Windows „Der Computer wurde durch Windows geschützt“ mit einem unbekannten Herausgeber.
   Wähl **Weitere Informationen** und dann **Trotzdem ausführen**.

Wenn die intelligente App-Steuerung aktiviert ist, blockiert Windows diesen Build und bietet keinen Weg, ihn auszuführen.
Lass die intelligente App-Steuerung bitte aktiviert und warte auf den signierten Build.

Der Installer installiert Infinitary nur für dich, fügt es dem Startmenü hinzu und öffnet es.
Hat dein PC kein Git for Windows, bietet Infinitary beim ersten Start an, es zu installieren, denn deine Crew braucht es.

Infinitary hält die Befehle deiner Crew unter einem Speicherlimit, das Platz für die App und deinen Desktop lässt.
Fordert ein Befehl über dieses Limit hinaus mehr Speicher an, lehnt Windows das ab, und der Befehl kann mit einem Speicherfehler scheitern, statt den Speicher deines PCs zu füllen; das Crewmitglied, dem der Befehl gehörte, erfährt davon und entscheidet, was zu tun ist.

## Auf iPhone und iPad {#on-iphone-and-ipad}

Hol dir Infinitary für iPhone und iPad im [App Store](https://apps.apple.com/app/infinitary/id6838484382).
Unter [iPhone und iPad](/de/iphone-and-ipad/) steht, wie du dich mit deinem Computer verbindest.

## Was du brauchst {#what-you-need}

- **Einen Computer.**
  Einen Mac mit macOS 12 oder neuer, einen Linux-Computer mit x64- oder ARM64-Prozessor oder einen Windows-11-PC mit x64-Prozessor (experimentell).
- **Ein KI-Abo.**
  Dein erster Offizier braucht mindestens ein Abo, das antworten kann: Codex, Grok, Claude, Kimi Code, Copilot, OpenCode Go, OpenRouter mit einem API-Schlüssel oder Amazon Bedrock mit deiner AWS-Anmeldung.
- **Claude Code, für Claude.**
  Wenn du ein Claude-Abo nutzt, installier zuerst Claude Code auf diesem Computer.
  Infinitary nutzt das Claude Code, das du installiert hast.

## Dein erster Start {#your-first-launch}

1. Öffne Infinitary.
   Dein erster Offizier begrüßt dich und fragt, wo er wohnen soll.
2. Wähl **Dieser Computer**, damit dein erster Offizier auf dem Computer, den du gerade nutzt, bleibt.
   Für jeden Anbieter erscheint eine Schaltfläche.
3. Wähl deinen Anbieter und melde dich so an, wie er es verlangt: in deinem Browser, mit einem Code oder mit einem Schlüssel, den du einfügst.
4. Sobald ein Abo antworten kann, öffnet sich das Nachrichtenfeld, und dein erster Offizier ist bereit.

Richte deinen ersten Offizier auf einem Computer ein, der möglichst oft eingeschaltet bleibt.
Deine anderen Geräte brauchen deinen ersten Offizier wach.
Soll er auf einem anderen Computer leben, der eingeschaltet bleibt, wähl stattdessen **Ein anderer Computer**.
Läuft dein erster Offizier schon auf einem anderen Computer, wähl **Einer, der schon läuft**, um ihn von dem Computer aus zu steuern, den du gerade nutzt.
Siehe [Der erste Start](/de/first-launch/) zu jeder Möglichkeit.

Wie du Infinitary später aktualisierst oder entfernst, steht unter [Infinitary aktualisieren und entfernen](/de/update-and-remove/).
Wenn etwas nicht funktioniert, siehe [Hilfe bekommen](/de/get-help/).
