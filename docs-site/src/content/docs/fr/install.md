---
title: Installer
description: Téléchargez la version stable d’Infinitary pour Mac, Linux ou Windows, ou obtenez-la pour iPhone et iPad dans l’App Store.
---

Téléchargez la version stable d’Infinitary pour [Mac](https://getinfinitary.com/downloads/#macos), [Linux](https://getinfinitary.com/downloads/#linux) ou [Windows](https://getinfinitary.com/downloads/#windows).
Si vous voulez vérifier un téléchargement, comparez sa somme de contrôle SHA-256 avec celle affichée à côté de ce fichier sur la page des téléchargements.

## Sur un Mac {#on-a-mac}

Téléchargez l’**image disque (.dmg)** pour un Mac à puce Apple ou un Mac Intel.
Ouvrez-la et faites glisser Infinitary dans **Applications**.
Si vous choisissez plutôt le **ZIP**, ouvrez-le et déplacez l’app Infinitary extraite dans **Applications**.

## Sous Linux {#on-linux}

Choisissez le paquet **.deb** pour Ubuntu ou Debian, ou le paquet **.rpm** pour Fedora ou openSUSE, et ouvrez-le avec l’installateur de logiciels de votre système.
openSUSE demande confirmation avant d’installer un paquet sans signature : installez donc le .rpm depuis un terminal avec `sudo zypper install --allow-unsigned-rpm ./infinitary-*.rpm`.
Pour Arch ou Omarchy, utilisez la recette de paquet Arch ; pour NixOS, utilisez la recette Nix.
Sur les autres systèmes Linux x64 ou ARM64, téléchargez l’**AppImage**, autorisez son exécution comme programme dans les propriétés du fichier, puis ouvrez-la.
Une AppImage ne permet pas à votre ordinateur de confirmer que c’est vous, donc les utilisations de secrets par votre équipage n’y peuvent être autorisées que depuis un téléphone, un Mac ou un PC Windows qui les approuve ; les paquets .deb, .rpm et Arch vous confirment sur l’ordinateur lui-même.

Sous Linux avec systemd, Infinitary exécute les programmes de ton équipage dans un groupe à part, avec une priorité processeur plus basse que ton bureau et sous une limite de mémoire qui laisse de la place à l’app et à ton bureau.
Quand leurs programmes atteignent cette limite, ton ordinateur les ralentit et n’en arrête un que si cela ne suffit pas ; l’équipier à qui appartenait le programme en est informé et décide quoi faire.
Sans systemd, par exemple dans un conteneur, il n’y a pas de telle limite, et quand la mémoire s’épuise ton ordinateur arrête un des programmes de ton équipage avant Infinitary.

## Sous Windows {#on-windows}

Infinitary pour Windows est expérimental.
Téléchargez le **programme d’installation (.exe)** pour un PC sous Windows 11 avec un processeur 64 bits Intel ou AMD.
Le programme d’installation n’est pas encore signé avec un certificat que Microsoft vérifie : Windows ne connaît donc pas son éditeur et vous avertit deux fois avant l’installation :

1. Si votre navigateur indique que le fichier n’est pas couramment téléchargé, choisissez **Conserver**, puis **Conserver quand même**.
2. Quand vous l’ouvrez, Windows affiche « Windows a protégé votre ordinateur » avec un éditeur inconnu.
   Choisissez **Informations complémentaires**, puis **Exécuter quand même**.

Si le contrôle intelligent des applications est activé, Windows bloque cette version et n’offre aucun moyen de l’exécuter.
Laissez le contrôle intelligent des applications activé et attendez la version signée.

Le programme d’installation installe Infinitary pour vous seul, l’ajoute au menu Démarrer et l’ouvre.
Si votre PC n’a pas Git for Windows, Infinitary propose de l’installer à son premier lancement, car votre équipage en a besoin.

Infinitary garde les commandes de votre équipage sous une limite de mémoire qui laisse de la place à l’app et à votre bureau.
Quand une commande demande plus de mémoire au-delà de cette limite, Windows la lui refuse, et la commande peut échouer avec une erreur de mémoire insuffisante au lieu de remplir la mémoire de votre PC ; l’équipier à qui appartenait la commande en est informé et décide quoi faire.

## Sur iPhone et iPad {#on-iphone-and-ipad}

Téléchargez Infinitary pour iPhone et iPad dans l’[App Store](https://apps.apple.com/app/infinitary/id6838484382).
Consultez [iPhone et iPad](/fr/iphone-and-ipad/) pour savoir comment rejoindre votre ordinateur.

## Ce qu’il vous faut {#what-you-need}

- **Un ordinateur.**
  Un Mac sous macOS 12 ou plus récent, un ordinateur Linux avec un processeur x64 ou ARM64, ou un PC sous Windows 11 avec un processeur x64 (expérimental).
- **Un abonnement d’IA.**
  Votre second a besoin d’au moins un abonnement capable de répondre : Codex, Grok, Claude, Kimi Code, Copilot, OpenCode Go, OpenRouter avec une clé d’API, ou Amazon Bedrock avec votre connexion AWS.
- **Claude Code, pour Claude.**
  Si vous utilisez un abonnement Claude, installez d’abord Claude Code sur cet ordinateur.
  Infinitary utilise le Claude Code que vous avez installé.

## Votre premier lancement {#your-first-launch}

1. Ouvrez Infinitary.
   Votre second vous accueille et demande où il doit vivre.
2. Choisissez **Cet ordinateur** pour garder votre second sur l’ordinateur que vous utilisez.
   Un bouton apparaît pour chaque fournisseur.
3. Choisissez votre fournisseur et connectez-vous comme il le demande : dans votre navigateur, avec un code, ou avec une clé que vous collez.
4. Dès qu’un abonnement peut répondre, la zone de message s’ouvre et votre second est prêt.

Installez votre second sur un ordinateur qui reste allumé le plus possible.
Vos autres appareils ont besoin que votre second soit éveillé.
Pour qu’il vive sur un autre ordinateur qui reste allumé, choisissez plutôt **Un autre ordinateur**.
Si votre second tourne déjà sur un autre ordinateur, choisissez **Un qui tourne déjà** pour le contrôler depuis l’ordinateur que vous utilisez.
Consultez [Premier lancement](/fr/first-launch/) pour chaque choix.

Pour mettre à jour ou supprimer Infinitary plus tard, consultez [Mettre à jour et supprimer Infinitary](/fr/update-and-remove/).
Si quelque chose ne fonctionne pas, consultez [Obtenir de l’aide](/fr/get-help/).
