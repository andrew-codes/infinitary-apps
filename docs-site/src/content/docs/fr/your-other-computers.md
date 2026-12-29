---
title: Vos autres ordinateurs
description: Ajoutez vos autres ordinateurs pour piloter votre second depuis n’importe lequel d’entre eux, leur confier le travail de vos projets et garder une copie capable de prendre le relais.
---

Si votre organisation désactive l’accès à distance sur un ordinateur géré, seuls sa fenêtre et son interface en ligne de commande permettent d’accéder au second et à l’équipage. Les appareils jumelés restent dans la liste et peuvent se reconnecter après la levée de la restriction.
Sur un tel ordinateur, le premier lancement d’Infinitary ne propose que **Cet ordinateur**.

Votre second vit sur un seul ordinateur.
Ses tâches, ses cartes et sa conversation y restent.
Depuis tout ordinateur que vous ajoutez, vous pouvez piloter votre second, et tout ordinateur que vous ajoutez peut exécuter le travail d’un projet.

Vous trouvez tout cela dans Réglages → **Appareils**, sous **Vos appareils**.
Ouvrez les Réglages avec ⌘, (Ctrl+, sous Linux et Windows).

## L’ordinateur où vit votre second {#the-computer-where-your-first-mate-lives}

Choisissez un ordinateur qui reste allumé le plus possible.
Vos autres ordinateurs et votre téléphone ont besoin qu’il soit éveillé, avec Infinitary ouvert.
Au premier lancement, Infinitary demande où votre second doit vivre : **Cet ordinateur**, **Un autre ordinateur** ou **Un qui tourne déjà** (voir [Premier lancement](/fr/first-launch/)).
Vous pourrez [déplacer votre second](#move-your-first-mate) plus tard.

Pendant qu’il est en veille ou hors de portée :

- Un autre ordinateur affiche ce qu’il a vu en dernier, et indique « Les modifications sont désactivées ».
  Un message que vous y tapez n’est pas envoyé, et vos mots restent dans la zone de message jusqu’au retour de cet ordinateur.
- Automatisation ne s’exécute que lorsqu’Infinitary y est ouvert et que l’ordinateur est éveillé.
  Une exécution manquée entre-temps a lieu une fois à son retour.

## La carte de vos appareils {#the-map-of-your-devices}

Sous **Vos appareils**, Réglages → **Appareils** dessine vos appareils sous forme de carte.

<img class="picture-dark" src="/pictures/devices-map-dark.webp" alt="La carte dans Réglages, Appareils : Cet ordinateur, marqué Ordinateur principal, au centre, entouré de build-box, MacBook Air, iPhone et iPad. Les traits indiquent Connecté, Hors de portée et, en orange, Sans Tailscale ; la barre au-dessus indique 3 sur 4 connectés et 2 sur 5 sur Tailscale à côté de Carte et Liste, et une légende en dessous nomme chaque trait." width="1056" height="486" />
<img class="picture-light" src="/pictures/devices-map-light.webp" alt="La carte dans Réglages, Appareils : Cet ordinateur, marqué Ordinateur principal, au centre, entouré de build-box, MacBook Air, iPhone et iPad. Les traits indiquent Connecté, Hors de portée et, en orange, Sans Tailscale ; la barre au-dessus indique 3 sur 4 connectés et 2 sur 5 sur Tailscale à côté de Carte et Liste, et une légende en dessous nomme chaque trait." width="1056" height="486" />

L’ordinateur où vit votre second se trouve au centre, marqué **Ordinateur principal**, avec vos autres ordinateurs et vos téléphones autour.
La carte en montre jusqu’à huit à la fois ; s’il y en a plus, **Précédent** et **Suivant**, en dessous, tournent la page.
Un trait relie chaque appareil au centre, et ses mots disent où en est cette connexion :

- **Connecté**, sur un trait plein.
- **Connexion en cours**, sur un trait en pointillé.
- **Hors de portée**, sur un trait interrompu.
- **Authentification**, pendant que cet appareil se connecte à Tailscale.
- **Sans Tailscale**, en orange, quand cette connexion ne peut pas passer par Tailscale (voir [Tailscale intégré](#built-in-tailscale)).

Un appareil peut en dire plus sous son nom, par exemple **Mise à jour**, **Redémarrage**, **Connecté · pas de nouveau travail** quand il lui faut une mise à jour avant de prendre du nouveau travail, ou **Fenêtre connectée · travail indisponible** tant qu’Infinitary y est ouvert et que son travail n’a pas démarré.
La barre au-dessus de la carte compte vos appareils, par exemple « 3 sur 4 connectés » et « 2 sur 5 sur Tailscale » ; le deuxième décompte inclut l’ordinateur où vit votre second.

Sélectionnez un appareil pour afficher sa ligne sous la carte, avec ses détails, ses interrupteurs et son menu.
À l’ouverture d’Appareils, l’ordinateur où vit votre second est sélectionné.
Chaque fois que cette page parle de la ligne d’un ordinateur, sélectionnez d’abord cet ordinateur.

**Liste**, à côté de **Carte** en haut à droite, montre tous les appareils à la fois, chacun avec son état en toutes lettres, et garde l’appareil que vous avez sélectionné.
Une fenêtre trop étroite pour la carte affiche la liste à la place.
Au clavier, Tab atteint **Carte**, **Liste** et les appareils ; sur un appareil, les flèches passent au suivant ou au précédent, et Entrée le sélectionne.

## Ajouter un ordinateur {#add-a-computer}

1. Sur l’ordinateur où vit votre second, ouvrez Réglages → **Appareils**.
2. Appuyez sur **+ Un ordinateur**.
3. Tapez l’adresse de l’autre ordinateur et appuyez sur **L’ajouter**.

Ajouter un ordinateur par son adresse est la façon de commencer : l’ordinateur où vit votre second tient ensuite l’autre à jour et le joint de lui-même, sans visite là-bas après la configuration.
Tapez l’adresse que vous utilisez avec SSH pour l’autre ordinateur, comme `you@mini.local`.
Session à distance doit y être activée ; sous Linux, son serveur SSH.
Les ordinateurs du même réseau sont listés sous **Sur ce réseau**, pour que vous puissiez en choisir un.
Vous pouvez aussi demander à votre second d’ajouter un ordinateur, et il recommande l’adresse.

Sur un nouveau Mac ou un nouvel ordinateur Linux x64 ou ARM64, le premier lancement d’Infinitary affiche l’adresse à taper : choisissez **Un qui tourne déjà**, puis **Configurer depuis l’ordinateur de votre second**.
Il affiche d’abord l’adresse de l’ordinateur que vous utilisez sur le réseau privé, comme celle de Tailscale, puis son adresse sur le réseau local, chacune avec **Copier**.
Une fois que l’ordinateur où vit votre second l’a ajouté, cette fenêtre ouvre votre second d’elle-même, tant que rien n’y a encore été configuré.
Une fenêtre où vous vous êtes déjà connecté, avez ajouté un projet ou parlé à son second garde son propre second, tout comme une fenêtre à côté d’un Infinitary que vous avez lancé vous-même depuis Terminal.
Si Infinitary était fermé sur cet ordinateur quand il a été ajouté, il ouvre votre second au prochain lancement, quoi qu’on y ait configuré.
Un PC Windows rejoint plutôt avec **Coller son lien**, également sous **Un qui tourne déjà**.

Sous l’adresse, **Impossible d’y activer la Session à distance ?** propose deux autres façons.
Chacune ajoute un ordinateur qui peut faire ce que disent les interrupteurs au-dessus (voir [Ajouter un ordinateur qui ne fait que prendre du travail](#add-a-computer-that-only-takes-work)).

**Coller un lien dans Infinitary là-bas**, quand vous êtes devant cet ordinateur, ou que c’est un PC Windows.
Copiez le lien, puis ouvrez Infinitary pour la première fois sur l’autre ordinateur.
Quand votre second demande où il doit vivre, choisissez **Un qui tourne déjà**.
Puis, sous **Votre second est sur un autre ordinateur**, choisissez **Coller son lien**, collez-le et appuyez sur **Continuer**.
Infinitary demande une fois s’il faut piloter votre second depuis là ; appuyez sur **Le contrôler d’ici**.

**Exécuter une commande là-bas**, quand vous pouvez taper dans Terminal là-bas mais que Session à distance est désactivée.
Copiez la commande et exécutez-la une fois dans Terminal sur l’autre ordinateur, sous l’utilisateur qui doit exécuter son travail.
Elle récupère Infinitary depuis l’ordinateur où vit votre second, les deux doivent donc être sur le même réseau.

Quand votre second vit sur un PC Windows, **+ Un ordinateur** ne propose que le lien et la commande.

Un lien ou une commande fonctionne une fois, pendant dix minutes, et vous pouvez appuyer sur **L’arrêter** avant.
Vous pouvez aussi rejoindre depuis l’autre ordinateur : à son premier lancement, choisissez **Un qui tourne déjà**, puis **Rejoindre par son adresse**, et tapez l’adresse de l’ordinateur où vit votre second.

## Piloter votre second depuis un autre ordinateur {#control-your-first-mate-from-another-computer}

Une fois qu’un ordinateur a rejoint, ouvrir Infinitary dessus affiche votre second.
Le haut de la fenêtre affiche le nom de cet ordinateur après un point ; laissez le pointeur sur le point, ou atteignez-le avec Tab, pour lire « Contrôle de » suivi de ce nom.
Vos cartes, vos tâches et votre conversation restent sur l’ordinateur où vit votre second.

Chaque ordinateur garde ses réglages d’apparence, de clavier et de panneaux, ainsi que sa touche de dictée, son interrupteur et son modèle vocal.
Vos propres thèmes et styles de musique font exception : chaque ordinateur affiche les mêmes, gardés sur l’ordinateur où vit votre second, et chaque ordinateur choisit toujours celui qu’il porte et celui qu’il joue.
Quand vous demandez à votre second de modifier un de ces réglages depuis un ordinateur, il le lit et le modifie sur cet ordinateur sauf si vous en nommez un autre.
Les autres sections des Réglages se lisent et se changent sur l’ordinateur où vit votre second.
Un panneau qui change des réglages, comme **Lots**, fonctionne aussi là-bas : les réglages de votre second changent sur l’ordinateur où il vit, et l’apparence de l’ordinateur que vous utilisez change sur celui-ci.
Dans Réglages → **Général**, vous pouvez changer **Ouvrir à la connexion** ou réactiver **Vos panneaux** après un plantage, même sans fenêtre ouverte sur cet ordinateur.

Pour arrêter, ouvrez Réglages → **Appareils** sur cet ordinateur et appuyez sur **Quitter**.
Pour couper un ordinateur de l’ordinateur où vit votre second, ouvrez son menu, les trois points sur sa ligne, et choisissez **Retirer**.
Un ordinateur qui ne fait que piloter votre second a besoin d’un nouveau lien pour revenir.

## Contrôler depuis un navigateur web {#control-from-a-web-browser}

Un navigateur que vous associez affiche la même fenêtre qu’Infinitary, avec vos cartes, vos tâches et votre conversation.
Il pilote votre second comme le fait un autre ordinateur.

1. Sur l’ordinateur où vit votre second, ouvrez Réglages → **Appareils**.
2. Sous **Navigateurs**, appuyez sur **Contrôler depuis un navigateur web**.
3. Sur cet ordinateur, appuyez sur **Ouvrir**, ou copiez le lien dans une version récente de Chrome, Edge, Firefox ou Safari qui s’y trouve.
   Sur un autre appareil de votre réseau Tailscale, scannez le code ou ouvrez le deuxième lien.

Chaque lien fonctionne une fois, pendant dix minutes.
Le navigateur garde une clé qui ne le quitte jamais, il n’a donc plus besoin de lien.

Pour l’ouvrir depuis un autre appareil, activez **Tailscale intégré** dans Réglages → **Appareils** sur l’ordinateur où vit votre second, ou lancez-y l’app Tailscale, et activez MagicDNS et HTTPS dans les réglages DNS de Tailscale.
Appuyez ensuite sur **Obtenir le certificat**.
Le certificat de Tailscale inscrit le nom de cet ordinateur dans des journaux publics de certificats, que tout le monde peut lire.
Tant que Tailscale intégré est activé, le second lien utilise son propre nom, qui commence par `infinitary-`.

Sur un téléphone, ou dans toute fenêtre de navigateur de moins de 960 pixels de large, vous retrouvez les écrans d’Infinitary sur iPhone : **Accueil**, **Tâches**, **Activité** et **Panneaux**, avec Réglages en haut.
Balayez une carte pour voir la suivante.

Un navigateur n’a ni dictée, ni raccourci qui affiche les cartes par-dessus les autres apps, ni mises à jour propres.

Un navigateur peut vous avertir des nouvelles cartes et des réponses à vos messages, même quand sa page est fermée.
Dans ce navigateur, ouvrez Réglages → **Appareils**, appuyez sur **Activer les notifications** et autorisez-les quand le navigateur le demande.
Sur un téléphone, ce bouton se trouve dans Réglages → **Ce téléphone** → **Notifications**.
La ligne de chaque navigateur indique si ses notifications sont activées et quand la dernière s’est affichée.
Rien n’est envoyé tant que vous êtes devant un ordinateur ou une page qui montre votre second.
Sur un iPhone ou un iPad, ajoutez d’abord la page à votre écran d’accueil depuis le menu **Partager** de Safari, puis associez-la là avec un nouveau lien de **Contrôler depuis un navigateur web**.

Pour couper un navigateur, appuyez sur **Retirer** sur sa ligne ; tout onglet qu’il a ouvert s’arrête aussitôt.

## Garder plusieurs seconds {#keep-several-first-mates}

Un ordinateur peut garder plusieurs seconds, comme le sien et un autre sur un autre ordinateur, et sa fenêtre en montre un à la fois.
Pour en ajouter un, ouvrez les Réglages → **Appareils** et, sous **Ajouter un autre second**, choisissez **Coller son lien** ou **Rejoindre par son adresse**.
Vos autres seconds restent, et un second gardé sur l’ordinateur que vous utilisez continue de tourner.
Au premier lancement, quand rien n'a encore été configuré, rejoindre remplace plutôt le second de l’ordinateur que vous utilisez, et la question avant de rejoindre dit ce qui se passe.
Un ordinateur qui a son propre second, ou qui exécute le travail d'un second, ne fait que piloter les seconds qu'il ajoute, et leur travail n'y tourne pas.

Avec plus d'un, le coin supérieur gauche de la fenêtre nomme le second montré.
Cliquez dessus, ou appuyez sur ⌘I (Ctrl+I sous Linux et Windows), pour changer : le menu liste chaque second et s'il répond d'ici, puis **Ajouter un autre second** et **Gérer les seconds**.
Chaque second que vous gardez et qui n'est pas montré envoie ses cartes ici en notifications, chacune à son nom ; cliquez sur l'une d'elles pour montrer ce second et sa carte.

La ligne de chaque second dans Réglages → **Appareils** propose **Quitter**, qu’il soit montré ou non.
Quitter celui qui est montré affiche celui que vous montriez avant.

## Renommer un ordinateur {#rename-a-computer}

Chaque ordinateur que vous ajoutez, votre téléphone et l’ordinateur où vit votre second peuvent porter un nom que vous choisissez.
Ouvrez le menu de sa ligne, les trois points, et choisissez **Renommer**, ou demandez à votre second de le renommer.
Tapez le nom et appuyez sur Entrée : partout dans Infinitary, ce nom s’affiche, et son propre nom le désigne toujours quand vous le demandez.
Laissez le nom vide pour revenir à son propre nom.
Un nom qu’un autre de vos appareils affiche déjà est refusé.

## Choisir ce qu'un ordinateur peut faire {#choose-what-a-computer-can-do}

Chaque ordinateur de votre liste a des interrupteurs sous **Ce qu’il peut faire**, sur sa ligne dans Réglages → Appareils.
**Peut contrôler votre second** : Infinitary ouvert là-bas affiche votre second et ses cartes.
Désactivez-le, et les fenêtres de cet ordinateur sont coupées aussitôt ; il reste dans votre liste et continue à exécuter du travail.
**Peut prendre du travail** : de nouvelles tâches peuvent y démarrer.
Désactivez-le, et les tâches déjà là-bas s'y terminent, aucune nouvelle tâche n'y démarre, et ses projets s'exécutent sur l'ordinateur où vit votre second.
Désactiver un interrupteur demande d'abord, et désactiver le dernier de **Peut contrôler votre second**, **Peut prendre du travail** et **Peut faire tourner votre second** (plus bas) demande plutôt de retirer l'ordinateur.
Un interrupteur qu'un ordinateur ne peut pas utiliser reste désactivé et dit pourquoi : un téléphone ne fait que contrôler, par exemple.

Dans toute fenêtre qui contrôle votre second, un ordinateur qui exécute le travail a deux interrupteurs de plus :

- **Peut faire tourner votre second** : il garde une copie à jour de votre second, pour pouvoir [prendre le relais](#take-over).
- **Fait tourner votre second** : votre second tourne là-bas.
  Un seul ordinateur le fait tourner, et cet ordinateur peut toujours le contrôler et le faire tourner.
  Activez-le pour un autre ordinateur afin d’y [déplacer votre second](#move-your-first-mate).

Aucun interrupteur n’attend un autre.
Sur l’ordinateur qui fait tourner votre second, désactiver **Fait tourner votre second**, **Peut faire tourner votre second** ou **Peut contrôler votre second** demande d’abord vers quel ordinateur votre second se déplace.

### Les horaires où un ordinateur prend du travail {#the-hours-a-computer-takes-work}

Sous **Peut prendre du travail**, chaque ordinateur qui exécute du travail, y compris celui où vit votre second, indique quand il prend le travail que l’app lui envoie d’elle-même : à toute heure, ou seulement aux horaires que vous lui avez donnés.
**Modifier les horaires** les ouvre sur place : choisissez les jours, une heure **De** et une heure **À** pour chaque plage horaire, puis appuyez sur **Enregistrer les horaires** ; une fin avant le début passe minuit.
**À toute heure** les efface.
Vous pouvez aussi dire à votre second, avec vos propres mots, quand un ordinateur doit prendre du travail, et il fixe les mêmes horaires d’après vos mots.

En dehors de ses horaires, l’app n’envoie aucune nouvelle tâche à cet ordinateur : elle choisit un autre ordinateur, ou la tâche attend et indique quand commencent les horaires du premier ordinateur.
Le travail déjà là-bas quand ses horaires se terminent se déplace vers un autre ordinateur à la fin de son tour, ou se met en pause jusqu’à ce que les horaires recommencent.
Une tâche que vous envoyez à un ordinateur par son nom, ou que vous lancez avec **Démarrer maintenant**, part toujours à toute heure et continue d’y tourner jusqu’à ce qu’elle se termine.

### Ajouter un ordinateur qui ne fait que prendre du travail {#add-a-computer-that-only-takes-work}

**+ Un ordinateur** affiche les deux mêmes interrupteurs sous **Ce qu’il peut faire**, tous deux activés, au-dessus de l’adresse, du lien et de la commande.
Pour ajouter un ordinateur qui ne fait qu’exécuter le travail de vos projets, désactivez à cet endroit **Peut contrôler votre second**, puis ajoutez-le par son adresse, un lien ou une commande.
Pour en ajouter un qui ne fait que contrôler votre second, désactivez plutôt **Peut prendre du travail**.
Vous ne pouvez pas désactiver les deux : désactiver celui qui reste activé active l’autre.

L’ordinateur rejoint avec ce que vous avez choisi, rien de plus.
Son lien le dit là où vous le collez, et **Prendre du travail pour lui** remplace **Le contrôler d’ici** ; la commande le dit dans Terminal ; Activité le dit quand il rejoint.
Un ordinateur qui a déjà son propre second ne peut rejoindre que pour contrôler le vôtre, donc un lien qui ne fait que prendre du travail n’y fonctionne pas.
Que votre second s’installe sur cet ordinateur ne se choisit pas ici : une fois qu’il a rejoint, vous le choisissez sur sa ligne.
Vous pouvez aussi demander à votre second un ordinateur qui ne fait que prendre du travail ; sa carte ouvre **+ Un ordinateur** avec cet interrupteur déjà désactivé.

## Un ordinateur qui exécute le travail {#a-computer-that-runs-work}

Tout ordinateur que vous ajoutez peut exécuter le travail d’un projet, sans fenêtre ouverte.
Il se connecte à ses propres abonnements, et une tâche qui s’y exécute n’utilise que ceux-là.
Connectez-le à un abonnement dans Réglages → **Intelligence**, où les connexions de chaque ordinateur sont dans un onglet à son nom.
Confiez-lui ensuite un projet.

Dans Réglages → **Projets**, ouvrez un projet et réglez **S’exécute sur** : **Automatiquement**, **Cet ordinateur**, c’est-à-dire l’ordinateur où vit votre second, ou l’un de **Vos ordinateurs**.
Tant que cet ordinateur est hors de portée, les tâches du projet attendent, et ne s’exécutent jamais sur l’ordinateur où vit votre second à la place.

Un projet qui n’existe que sur l’ordinateur où vit votre second peut aussi s’exécuter sur vos autres ordinateurs.
Infinitary envoie à cet ordinateur l’historique du projet, et le travail de chaque tâche revient pour être fusionné dans le dossier du projet.

Quand l’app choisit l’ordinateur d’une tâche, vos consignes permanentes peuvent dire lequel prend le travail, comme « fais le travail de facturation sur l’iMac » ou « pas pendant que je l’utilise ».
Elle les lit au démarrage de la tâche, et la tâche attend tant qu’une consigne écarte pour l’instant le nouveau travail d’un ordinateur.
Elle ne suit une consigne sur l’utilisation d’un ordinateur que lorsqu’un de vos propres modèles fait le choix, pas **Jev** ni un autre modèle de décision.
Un ordinateur Linux ne peut pas savoir si quelqu’un l’utilise.
Une tâche que vous lancez avec **Démarrer maintenant** démarre quand même.
Réglages → **Appareils** cite la consigne sur la ligne de chaque ordinateur, et l’**Activité** de la tâche indique quelle consigne elle a suivie.
Les horaires d’un ordinateur sont son propre réglage, décrit plus haut ; une consigne qui cite des heures ne les règle pas.
Le travail déjà en cours reste où il est quand quelqu’un commence à utiliser son ordinateur.
Les horaires de l’ordinateur peuvent toujours le déplacer ou le mettre en pause, et une exécution lourde qui attend depuis 30 minutes dans la file peut toujours le déplacer.
Une tâche que vous avez placée sur un ordinateur ou que vous y avez gardée reste, tout comme celle dont vous avez annulé le déplacement après la fin des horaires de l’ordinateur.
Quand une consigne demande, au sujet de vos ordinateurs, quelque chose que rien ne peut suivre, comme le nombre de tâches que l’un d’eux prend, votre second vous le dit.

Un ordinateur peut aussi exécuter le travail sous un autre utilisateur de l’ordinateur où vit votre second.
Appuyez sur **+ Sous un autre utilisateur** pour créer sa commande.

Retirer un ordinateur qui exécute le travail ramène d’abord son travail non fusionné.

**Redémarrer Infinitary** sur la ligne d’un ordinateur relance Infinitary là-bas, comme le quitter et le rouvrir, sans rien y changer.
Le travail de son équipage est d’abord enregistré, pendant une minute au plus, et **Redémarrer plus tard** abandonne le redémarrage pendant l’enregistrement.
Un ordinateur ajouté par son adresse redémarre par votre SSH, ce qui fonctionne même quand Infinitary y est bloqué.
Votre second peut aussi en redémarrer un quand vous le lui demandez.

Votre second sait quels ordinateurs il joint avec votre clé SSH : ceux que vous avez ajoutés par leur adresse.
Un ordinateur où Infinitary a dû faire entrer sa propre clé avec un mot de passe n’en fait pas partie.
Sur l’un d’eux, il utilise d’abord les actions des Réglages, comme la mise à jour ou le redémarrage.
Pour une étape qu’aucune action ne couvre, comme lire un journal là-bas, il lance une tâche sur l’ordinateur où il vit, qui fait cette seule étape par votre SSH et laisse tout le reste là-bas tel quel.

Un ordinateur Linux associé qui exécute Infinitary depuis un paquet peut se mettre à jour seul s’il peut exécuter une copie sans désactiver le bac à sable.
Appareils indique alors qu’il exécute sa propre copie d’Infinitary.
Le paquet et la commande `infinitary` restent à la version installée. Retirer l’ordinateur supprime la copie, mais conserve le paquet.
Si l’ordinateur ne peut pas garder sa propre copie, la mise à jour du paquet Ubuntu exige toujours un clic et le mot de passe du compte.

## Garder un ordinateur éveillé pendant qu’il travaille {#keep-a-computer-awake-while-it-works}

Pendant que votre équipage travaille sur un ordinateur, Infinitary empêche cet ordinateur de se mettre en veille quand il est inactif, tant qu’il est branché.
Cela vaut aussi pour une commande que votre équipage a laissée tourner en arrière-plan, jusqu’à ce qu’elle se termine.
Sur batterie, il se met en veille comme d’habitude.
L’écran peut quand même s’éteindre, et fermer le capot d’un portable le met toujours en veille.
La ligne de chaque ordinateur dans Réglages → **Appareils** dit ce qu’il fait, par exemple **Reste éveillé pendant qu’il travaille** ou **Se met en veille comme d’habitude : sur batterie**, et cite la consigne qui l’a décidé, s’il y en a une.
Pour le changer, dites-le à votre second, par exemple « Laisse mon MacBook se mettre en veille après 22 h » ou « Garde le Mac mini éveillé même sur batterie », et gardez-le comme consigne.
Un ordinateur Linux dont le bureau n’offre aucun moyen d’empêcher la veille, et qui n’a pas `systemd-inhibit`, ne peut pas être gardé éveillé, et sa ligne le dit.

## Laisser les exécutions lourdes attendre leur tour {#let-heavy-runs-wait-their-turn}

Les exécutions lourdes de votre équipage, comme les installations, les compilations et les suites de tests, démarrent aussitôt sur chaque ordinateur, sauf si vous activez le **Planificateur de ressources système** de cet ordinateur.
Activez-le dans Réglages → **Appareils**, sous **Pendant qu’il travaille** sur la ligne de cet ordinateur, et ses exécutions lourdes attendent leur tour pour qu’il garde assez de processeurs et de mémoire.
La fiche de la tâche montre alors une exécution qui attend son tour, et elle démarre d’elle-même dès qu’il y a de la place.
Le désactiver pendant que des exécutions attendent demande d’abord confirmation et indique combien démarrent aussitôt.
Les exécutions déjà en cours continuent dans les deux cas.
Après la mise à jour qui l’a ajouté, un ordinateur dont l’équipage avait des exécutions en attente ou en cours l’a gardé activé ; les autres commencent avec lui désactivé.

Quand un autre ordinateur peut prendre ce travail maintenant, il n’attend pas des heures.
Quand une exécution attend depuis 30 minutes, l’app déplace sa tâche vers un ordinateur qui prend du travail, est dans ses horaires, n’a aucune exécution lourde et a de la place pour elle, sauf si vous avez choisi ou gardé l’ordinateur de la tâche ou si vos consignes disent autre chose.
Elle se déplace à la fin de son tour, son exécution garde sa place dans la file, et l’**Activité** de la tâche dit combien de temps elle a attendu et où elle est allée.

## Espace disque sur un ordinateur qui exécute des tâches {#disk-space-on-a-computer-that-runs-work}

L’activité vous avertit une fois si un disque risque d’être plein dans les deux heures ou s’il reste moins de 20 Gio, même lorsque l’équipage ne travaille pas.
Votre second contacte le membre d’équipage dont la tâche écrit le fichier, ou s’adresse à vous si l’équipage ne peut pas intervenir.
Un avertissement n’empêche pas le démarrage de nouvelles tâches.
Tant que le disque qui contient le travail d’une tâche a moins de 10 Gio libres, son ordinateur, si son Planificateur de ressources système est activé, lance une seule exécution lourde à la fois sur ce disque, comme une installation, une compilation ou une vérification, pour qu’un petit disque fasse quand même son travail ; celles déjà en cours continuent.
La fiche de la tâche montre une exécution qui attend son tour comme en attente d’espace disque, avec l’espace libre, et elle démarre d’elle-même dès que l’exécution précédente se termine ou que le disque en a plus.
S’il reste moins de 10 Gio sur un Mac, Infinitary peut mettre en pause un programme de tâche dont le fichier continue de grossir et remplirait le disque en 30 minutes.
L’activité et le dossier de la tâche nomment le programme. Les autres tâches continuent, et un espace libre faible mais stable ne déclenche aucune pause.
Le membre d’équipage peut arrêter ou reprendre le programme. Infinitary ne le reprend jamais automatiquement.

## Déplacer une tâche vers un autre ordinateur {#move-a-task-to-another-computer}

Une tâche démarrée peut passer sur un autre ordinateur qui exécute le travail.
Ouvrez sa fiche et appuyez sur **Déplacer vers un ordinateur**, puis choisissez sa destination.
Elle garde sa clé, sa branche, ses fichiers et sa fiche.
La tâche se déplace une fois que son équipier a fini ce qu’il fait ; d’ici là, vous pouvez appuyer sur **Annuler le déplacement**.

Quand l’ordinateur sur lequel une tâche s’exécute est éteint ou hors de portée, **Déplacer vers un ordinateur** fonctionne quand même.
La tâche reprend alors à partir du commit le plus récent que l’ordinateur où vit votre second en a rapporté.
Avant le déplacement, une ligne sous les ordinateurs nomme ce commit, dit depuis combien de temps il a été rapporté et énumère ce qui reste sur l’autre ordinateur : les commits postérieurs à celui-là, les modifications pas encore enregistrées dans un commit, les fichiers que git ne suit pas et les fichiers de ses dossiers de tâche là-bas.
Appuyez sur **Déplacer sans cela** pour poursuivre la même tâche, avec ses cartes et sa branche, sur l’ordinateur que vous choisissez, dans une nouvelle conversation informée de ce qui peut manquer.
Un déplacement qui attendait son équipier quand cet ordinateur est passé hors de portée propose **Déplacer sans cela** à côté de **Annuler le déplacement**, tout comme un déplacement dont l’ordinateur reste connecté mais ne répond à rien depuis 15 minutes.
Quand l’autre ordinateur revient, il cesse de travailler sur la tâche et enregistre son travail non fusionné sur l’ordinateur où vit votre second.

## Les fichiers sur un autre ordinateur {#files-on-another-computer}

Un équipier peut copier un fichier d’un autre de vos ordinateurs dans sa tâche, pour le lire.
Il ne fait que lire : rien n’est écrit sur un autre ordinateur.
Chaque copie ajoute une ligne à l’Activité de la tâche, qui nomme le fichier et l’ordinateur d’où il vient.

## Déplacer votre second {#move-your-first-mate}

Vous pouvez déplacer votre second, garder une copie ou choisir entre deux seconds sans ouvrir de fenêtre sur l’ordinateur où vit votre second.
Vous pouvez le déplacer sur l’ordinateur que vous utilisez si celui-ci exécute le travail. Votre fenêtre suit votre second après le déplacement.
Activez **Fait tourner votre second** sur la ligne d’un ordinateur qui exécute le travail pour y déplacer votre second.
Une liste montre d’abord tout ce qui fait obstacle, et seul **Déplacer maintenant** lance le déplacement.
La liste vérifie aussi que vos autres appareils pourraient joindre votre second là-bas : cet ordinateur écoute un instant à chaque adresse qu’il leur donnerait, et l’ordinateur où vit votre second l’y appelle.
Si Tailscale intégré y est activé, il écoute aussi sur Tailscale, et l’ordinateur où vit votre second essaie cette adresse par son propre Tailscale intégré ; dès qu’une adresse répond, la liste la nomme et dit si elle a répondu par Tailscale.
Quand aucune ne répond, la liste nomme chaque adresse et la raison, et **Déplacer maintenant** reste désactivé ; si le pare-feu de cet ordinateur peut bloquer vos appareils, la liste montre la commande qui les laisse entrer.
Si vous connaissez une autre adresse pour cet ordinateur, par exemple un port redirigé, choisissez **Indiquer une autre adresse**, saisissez-la, puis sélectionnez **Vérifier**.
Si le nouvel ordinateur répond à cette adresse, vos appareils l’essaient en premier après le déplacement.
Sur un Mac où macOS n’a pas laissé Infinitary utiliser votre réseau local, la liste le dit et nomme où l’autoriser : Réglages Système › Confidentialité et sécurité › Réseau local.
Vos autres ordinateurs, fenêtres et téléphones connectés l’appellent aussi, chacun par son propre Tailscale intégré lorsqu’il est activé, et la liste nomme ceux qui l’ont joint ; un appareil qui n’a pas pu apparaît en avertissement avec chaque adresse essayée, et **Déplacer maintenant** reste possible, car vous joindrez peut-être votre second autrement après le déplacement.
La liste propose aussi **Démarrer le second à la connexion sur Mac mini**, avec le nom de cet ordinateur, et c’est activé sauf si vous décochez la case.
À l’arrivée de votre second, Activité indique s’il y démarre à la connexion ; vous pouvez changer cela plus tard avec **Ouvrir à la connexion** dans Réglages → **Général** dans toute fenêtre qui contrôle votre second.
Une fois qu’il y tourne, cet ordinateur peut contrôler et faire tourner votre second.
L’ordinateur qu’il a quitté continue à prendre du travail, et garde **Peut contrôler votre second** et **Peut faire tourner votre second** activés, sauf si vous avez désactivé l’un d’eux pour lancer le déplacement.
Il garde les abonnements et les autres connexions que votre second y avait, et prend donc du travail sans vous demander de vous reconnecter.
Pour emporter vos [Secrets](/fr/secrets/#when-your-first-mate-moves), confirmez sur l’ordinateur que quitte votre second ou sur le Mac ou PC Windows d’approbation que vous utilisez. Sur le nouvel ordinateur, connectez-vous seulement aux abonnements qui lui manquent.
Ce que cet ordinateur exécutait déjà pour vous revient à votre second : ses abonnements, ses autres connexions et ses tâches, si bien qu’il reste un seul ordinateur dans votre liste.
Si votre second s’y est installé avec une version antérieure, il fait de même au premier démarrage après une mise à jour, et Activité le dit une fois ; s’il n’y arrive pas, la ligne de cet ordinateur dans Réglages → **Appareils** le dit, son travail continue comme avant, et votre second réessaie après sa prochaine mise à jour.
Quand un ordinateur manque de l’espace disque dont le déplacement a besoin, **Chercher de l’espace à libérer** sous cette ligne demande à votre second d’y regarder ; sa carte liste ce qui peut partir, et rien n’est supprimé sans votre choix.

## Garder une copie sur un autre ordinateur {#keep-a-copy-on-another-computer}

Un ordinateur qui exécute le travail peut garder une copie à jour de la fiche de votre second.
Si l’ordinateur où vit votre second est alors perdu, ou longtemps hors de portée, cet ordinateur peut [prendre le relais](#take-over).

1. Dans une fenêtre qui contrôle votre second, ouvrez Réglages → **Appareils** et choisissez l’ordinateur qui gardera la copie.
2. Activez **Peut faire tourner votre second** sur sa ligne.

Il prend une copie complète, puis chaque changement qu’enregistre votre second.
Sous cet interrupteur, sa ligne indique où en est la copie, comme **Copie à jour** ou **Copie en rattrapage · 3 modifications**, et, tant qu’il est hors de portée, **Copie de** suivi d’une heure.
Vous pouvez garder une copie sur plusieurs ordinateurs.

La copie contient les tâches, les cartes, la conversation, les connaissances et les automatisations de votre second.
Cet ordinateur ne l’ouvre jamais tant qu’il ne prend pas le relais.
À elle seule, la copie ne contient aucun de vos projets, aucune connexion ni aucun Secret :

- Quand il prend le relais, chaque projet est de nouveau cloné depuis l’endroit où il est hébergé.
  Un projet gardé uniquement sur l’ordinateur perdu y démarre vide.
- **Prêt à prendre le relais**, sous l’interrupteur, liste ce dont cet ordinateur aurait encore besoin, comme sa propre connexion à chaque abonnement qu’utilise votre second, et à l’endroit où vos projets sont hébergés.
  Un bouton pour chacun, comme **Se connecter à GitHub là-bas**, lance cette connexion depuis cette fenêtre.
- **Y garder les Secrets**, dans la même liste, garde vos Secrets avec la copie une fois que vous confirmez sur cet ordinateur lui-même.
  Voir [Secrets](/fr/secrets/#when-your-first-mate-moves).

Désactiver **Peut faire tourner votre second**, ou **Ne plus garder de copie** dans cette liste, y met fin, et cet ordinateur supprime sa copie dès qu’il est à portée.

Avant une fusion, un envoi ou une utilisation de secret, votre second attend que chaque copie à portée ait reçu tous les changements jusque-là.
Un ordinateur qui prend le relais sait alors ce qui a déjà été fait, et ne le refait pas.

## Prendre le relais {#take-over}

Pendant que l’ordinateur qui fait tourner votre second est hors de portée, un ordinateur qui peut faire tourner votre second peut prendre le relais : votre second y démarre à partir de sa copie.
Rien ne prend le relais de soi-même, et aucun minuteur n’en décide : seul votre clic le fait.

Ouvrez Infinitary sur un ordinateur qui peut faire tourner votre second, et ouvrez Réglages → **Appareils**.
Si cet ordinateur ne peut pas contrôler votre second, **Prendre le relais** s’affiche plutôt au milieu de sa fenêtre.
Si sa fenêtre affiche plutôt un autre second, **Prendre le relais** s’affiche sur la ligne du second qu’il ne peut pas contrôler, dans le menu en haut de la fenêtre et dans Réglages → **Appareils**.
Sous **Contrôle**, **Prendre le relais** indique de quand date cette copie, et si l’ordinateur de votre second a signalé qu’il allait se mettre en veille ou qu’Infinitary y avait quitté.
Il liste aussi chaque autre copie, marquée **peut-être plus récente** quand elle peut contenir plus de changements.
Si une copie plus récente est à portée, l’ordinateur que vous utilisez la récupère d’abord.

1. Appuyez sur **Prendre le relais**.
2. Appuyez de nouveau sur **Prendre le relais** pour confirmer, ou sur **Rester** pour laisser les choses en l’état.
3. Sur un Mac, confirmez avec Touch ID ou votre mot de passe ; sur un PC Windows, avec Windows Hello ou votre mot de passe Windows.

Votre second démarre alors sur l’ordinateur que vous utilisez, qui fait désormais tourner votre second.
Vos autres ordinateurs et votre téléphone l’y trouvent d’eux-mêmes, sans nouveau lien.
Une carte y demande chaque connexion qui lui manque, et vous ajoutez de nouveau vos Secrets, sauf s’il les a gardés.

Votre téléphone peut aussi demander à un ordinateur de prendre le relais.
Pendant que l’ordinateur où vit votre second est hors de portée, touchez la ligne sous la barre du haut du téléphone qui l’indique, ou ouvrez Réglages sur le téléphone et touchez le nom de cet ordinateur.
Vous y trouvez **Prendre le relais** pour chaque ordinateur qui peut faire tourner votre second, puis Face ID ou votre code vous est demandé.

### Si l’ordinateur perdu revient {#if-the-lost-computer-comes-back}

Quand l’ordinateur perdu revient, il cesse de faire tourner votre second et garde une copie à la place.
Sous **Relayé**, ses Réglages → **Appareils** listent ce qu’il a enregistré après la copie, qui n’a jamais atteint votre second.
Il a mis cette fiche de côté, et rien ne l’ouvre de nouveau.
Pour libérer son espace, retirez-la sous **Anciennes copies d’un déplacement** dans Réglages → **Général**.

Si deux ordinateurs disent tous deux faire tourner votre second, Réglages → **Appareils** demande sous **Deux seconds** : **Garder celui-ci**, ou garder l’autre.
Dans une autre fenêtre, chaque bouton indique le nom de l’ordinateur que vous garderez.
Les fusions, les envois et les utilisations de secret attendent votre choix, et celui que vous ne gardez pas cesse de faire tourner votre second et garde une copie de l’autre.

## Comment les ordinateurs se trouvent {#how-computers-find-each-other}

Sur l’ordinateur où vit votre second, Réglages → **Appareils** affiche **Comment les autres appareils trouvent cet ordinateur** : **Sur ce réseau** et **Sur votre réseau privé**.
**Par Internet** indique « Jamais. Infinitary n’ouvre pas cet ordinateur à Internet. »
Pour piloter votre second depuis ailleurs, placez les deux ordinateurs sur le même réseau privé.

### Joindre votre second à une autre adresse {#reach-your-first-mate-at-another-address}

Un ordinateur peut transmettre l’un de ses ports à un autre, comme un PC Windows à un système Linux qu’il exécute.
Votre second répond alors à une adresse que son propre ordinateur ne connaît pas.
Sur un ordinateur qui le contrôle, pendant qu’il est hors de portée, ouvrez Réglages → **Appareils** et appuyez sur **Joindre … à une autre adresse** sous sa ligne.
Saisissez l’adresse, ou l’adresse et le port, puis appuyez sur **Essayer**.
Infinitary garde l’adresse seulement si votre second y répond avec sa propre clé, puis s’y connecte.
Votre second propose ensuite cette adresse à vos autres appareils après les siennes, sous **Adresses données par vos appareils**, où **Retirer** la retire.

## Tailscale intégré {#built-in-tailscale}

Vous pouvez aussi connecter directement à votre réseau Tailscale un ordinateur exécutant Infinitary sans installer l’application Tailscale séparée dessus. Ouvrez **Réglages → Appareils**, activez **Tailscale**, puis connectez-vous sur la page de Tailscale. Depuis l’ordinateur où vit votre second ou tout ordinateur de contrôle, vous pouvez aussi activer Tailscale intégré, le connecter et le déconnecter depuis la ligne de chaque ordinateur connecté dans **Réglages → Appareils**.
Sur un ordinateur qui contrôle votre second, l’interrupteur de l’ordinateur que vous utilisez se trouve sur sa propre ligne dans **Vos appareils**, sous le titre **Tailscale sur cet ordinateur**. Il y reste tant que l’ordinateur où vit votre second est hors de portée, sur cette seule ligne.

**Vos appareils** montre lesquels de vos appareils sont sur Tailscale. Chaque ligne entre deux appareils indique **Sans Tailscale** en orange quand l’un des deux bouts n’est pas sur Tailscale, et la barre compte combien de vos appareils y sont. Un ordinateur qui n’y est pas indique sur sa ligne que, depuis un autre réseau, il ne peut pas joindre l’ordinateur où vit votre second. Un ordinateur avec l’application Tailscale séparée compte comme connecté. Un iPhone ou un iPad indique s’il est sur Tailscale, dans Infinitary ou via l’application Tailscale, et celui qui n’y est pas indique sur sa ligne de l’activer là-bas dans Infinitary, dans **Réglages → Appareils**. Un téléphone avec une version plus ancienne d’Infinitary n’avertit jamais de lui-même.

Lorsque Tailscale intégré est activé, l’ordinateur apparaît dans votre tailnet sous `infinitary-<computer>`, les nouveaux liens d’association incluent son adresse Tailscale et un ordinateur de contrôle ou de travail doté de Tailscale intégré s’y connecte directement via son propre appareil lorsque les adresses locales ne répondent pas. L’accès exige toujours l’association Infinitary et les clés épinglées ; le nom Tailscale n’est affiché qu’à titre indicatif.

Tailscale voit uniquement que l’ordinateur est en ligne sur votre tailnet et relaie des paquets WireGuard chiffrés lorsqu’une connexion directe échoue ; il ne voit jamais vos tâches, messages, fichiers ou clés, et l’envoi de journaux Tailscale est exclu à la compilation.

Voir aussi [iPhone et iPad](/fr/iphone-and-ipad/) et [Dépannage](/fr/troubleshooting/).
