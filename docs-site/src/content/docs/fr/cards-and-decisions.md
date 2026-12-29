---
title: Cartes et décisions
description: Comment votre second et votre équipage vous apportent réponses et décisions sous forme de cartes, et comment y répondre.
---

Une carte est la façon dont votre second ou un équipier vous apporte quelque chose.
Elle porte une réponse, un constat ou une décision, avec les éléments qui l’appuient.
Les cartes apparaissent au milieu de la fenêtre, par-dessus votre second.

## La pile {#the-stack}

Quand plusieurs cartes attendent, elles forment une pile, et vous en voyez une à la fois.
Une nouvelle carte arrive sans écarter celle que vous lisez.
Parmi les cartes du même genre, celles des tâches plus urgentes passent en premier, puis les plus anciennes ; quand la priorité d'une tâche change, les cartes se réordonnent sans déplacer celle que vous lisez.

- **Afficher la carte suivante** : ⇧⌘] (Ctrl+Shift+] sous Linux et Windows).
- **Afficher la carte précédente** : ⇧⌘[ (Ctrl+Shift+[ sous Linux et Windows).

Pour trouver directement une carte, ouvrez la recherche de commandes avec ⌘K (Ctrl+K sous Linux et Windows) et saisissez quelques mots de son titre, du titre de sa tâche, de son projet ou de sa clé de tâche ; ils n’ont pas besoin de correspondre exactement, ainsi « disconnecting » trouve une carte sur « disconnect ».
Les cartes qui contiennent le plus de vos mots viennent en premier, puis celles qui en contiennent moins.
Sélectionnez la carte sous **Cartes** et appuyez sur Entrée pour la ramener au premier plan, même si vous l’avez mise de côté ou si le projet sélectionné la masque.
Une question dans la carte d’une automatisation fait passer cette carte au premier plan, et une carte en attente hors de la pile indique quand elle revient.
Choisissez **Aller à une carte** dans la recherche de commandes pour afficher toutes les cartes ouvertes sans saisir de filtre.

Une tâche dont une carte vous attend est listée sous En attente de vous dans Tâches.
Les touches de cette page sont les touches standard ; [Clavier](/fr/keyboard/) liste toutes les touches, pour chaque ensemble de touches que vous pouvez choisir.

## De quel projet parle une carte {#which-project-a-card-is-about}

Une carte sur une tâche commence sa ligne du haut par la clé de la tâche, comme `WEB-12`.
Sa partie projet, `WEB`, est plus vive que son numéro : vous voyez d’un coup d’œil quel projet a envoyé une carte.
Pointez la partie projet, ou rejoignez-la avec Tab, pour voir le nom du projet, combien de ses tâches vous attendent, travaillent ou sont inactives, et ses dépôts s’il en a plusieurs.
Pointez le numéro pour voir le résumé de la tâche.
Un clic sur l’une ou l’autre partie, ou Entrée dessus, ouvre la tâche.
Une clé de tâche dans le texte d’une carte, dans son fil ou dans le panneau Activité se partage de la même façon, et ses parties fonctionnent de la même façon.
Une carte écrite par votre second ne nomme aucune tâche dans sa ligne du haut. Elle nomme à la place les projets des tâches sur lesquelles elle agit ou qu’elle mentionne, comme `APP · WEB · first mate`, et un nombre comme `+1` pour les projets au-delà des deux premiers.
Pointez un projet, ou rejoignez-le avec Tab, pour voir son résumé ; un clic dessus ouvre la tâche de ce projet.

## La liste {#the-list}

Pour voir toutes les cartes en attente d’un coup, appuie sur **Liste** dans le sélecteur de vues à gauche des numéros de carte, ou sur ⇧⌘U (Ctrl+Shift+U sous Linux et Windows).
Tu peux aussi demander à ton second de passer de la liste à la pile ou inversement.
Le sélecteur a trois parties, **Liste**, **Pile** et **Conversation**, et éclaire la vue affichée ; ⌥⌘← et ⌥⌘→ montrent la vue à sa gauche ou à sa droite.
Au repos, il ne montre que la vue où tu es ; les deux autres apparaissent quand le pointeur ou le clavier l’atteint.
Chaque carte devient une ligne, dans le même ordre que la pile, avec son type, la clé de sa tâche, son titre et son heure d’arrivée ; un point bleu signale une carte que tu n’as pas lue, et un point orange signale une carte dont l’équipier travaille en ce moment (il remplace le point bleu tandis que le titre reste vif et en gras).
Appuie sur une ligne, ou va dessus avec ↑ et ↓ puis appuie sur Entrée, pour ouvrir sa carte.
Une fois la carte répondue ou mise de côté, la liste revient avec la carte suivante sélectionnée ; Échap ou **Liste** dans le sélecteur y retourne sans répondre.
Sous le pointeur, une ligne propose **Mettre de côté**, et une note propose aussi sa propre coche, pour la traiter sans l’ouvrir.
Le moins en haut à droite de la barre de titre de la liste met toutes les cartes de côté d’un coup, comme ⌥⇧⌘M (Ctrl+Alt+Shift+M sous Linux et Windows), pour libérer le milieu de la fenêtre.
Les cartes mises de côté sont repliées en bas de la liste.
Appuie sur **Pile** pour revenir à une carte à la fois ; l’app retient ton choix.

## Côte à côte dans une fenêtre large {#side-by-side-on-a-wide-window}

Dans une fenêtre large, la liste, la carte et la conversation s’affichent côte à côte en colonnes, là où le centre de la fenêtre resterait sinon vide à côté d’une carte.
Avec la place pour deux, la liste se tient à côté de la carte, et ouvrir la conversation l’affiche à la place de la liste ; avec la place pour trois, les trois s’affichent.
Une seule colonne à la fois reçoit ↑, ↓ et Entrée, et sa partie du sélecteur est soulignée : ⌥⌘← et ⌥⌘→ passent d’une colonne à l’autre, et ⇧⌘U (Ctrl+Shift+U sous Linux et Windows) passe de la liste à la carte.
Dans la liste, ↑ et ↓ affichent chaque carte à côté au fur et à mesure, et Entrée passe à la carte.
Échap revient à la colonne d’où vous veniez ; avec deux colonnes, Échap dans la conversation la ferme et fait revenir la liste.
Une carte agrandie couvre toujours les colonnes, et Échap les fait revenir.
Pour garder une seule vue à la fois, désactivez **Afficher les vues côte à côte dans les fenêtres larges** dans Réglages, Apparence.

## Notes et décisions {#notes-and-decisions}

<img class="picture-dark" src="/pictures/window-dark.webp" alt="Une carte de décision au milieu de la fenêtre, au-dessus de la zone de message : une question à deux options, le champ de réponse et les boutons Refuser, Garder pour plus tard et Approuver et construire." width="1280" height="720" />
<img class="picture-light" src="/pictures/window-light.webp" alt="Une carte de décision au milieu de la fenêtre, au-dessus de la zone de message : une question à deux options, le champ de réponse et les boutons Refuser, Garder pour plus tard et Approuver et construire." width="1280" height="720" />

Une carte est de l’un de deux types, indiqué en haut :

- Une **Note** vous apprend quelque chose et ne demande rien.
  Son unique bouton est **Compris**, ou **Terminé** quand sa lecture clôt la tâche à laquelle elle répond.
- Une **Décision** vous demande de choisir.
  Elle propose deux ou trois choix, et celui que recommande son auteur est le bouton principal.

La plupart des décisions ont aussi un discret bouton **Refuser**, pour mettre fin à la carte sans aucun de ses choix ; écrivez dans le champ dessous si vous voulez dire pourquoi.

## Répondre à une décision {#answering-a-decision}

Appuyez sur un bouton pour choisir.
⌘1 (Ctrl+1 sous Linux et Windows) appuie sur le bouton principal, et ⌘2 à ⌘4 sur les autres.

Certaines cartes posent plusieurs questions dans leur corps, à côté de la partie que concerne chaque question.
Choisissez une réponse pour chacune, puis appuyez sur un bouton pour les envoyer toutes ensemble.
Cliquer dans la carte n’envoie jamais rien à lui seul.
Pour envoyer vos réponses sans choisir, appuyez sur ⌘Enter (Ctrl+Enter sous Linux et Windows) dans une question : elles partent en réponse, avec ce que contient le champ de réponse, et la carte reste.

- Une question montre ses options en clair, chacune disant ce qu’elle vous apporte et ce qu’elle vous fait abandonner.
  Une longue liste de noms semblables, comme vos projets, se présente en liste déroulante.
- Rien n’est choisi à votre place.
  L’option que recommande son auteur porte l’étiquette **Recommandé**.
- Une question que vous pouvez passer étiquette plutôt cette option **Par défaut**.
  Si vous ne touchez pas à la question, votre réponse est celle par défaut.
- Un compteur près des boutons indique combien de questions attendent encore une réponse.
  Quand les boutons ne tiennent pas sur une ligne, le compteur et **Refuser** se placent à côté du champ de réponse.
- Chaque question à options se termine par **Autre chose**.
  Choisissez-la et écrivez votre propre réponse dans le champ qui s’ouvre.

## Ancienne et nouvelle formulation {#old-and-new-wording}

Quand une carte vous demande de confirmer une nouvelle formulation pour quelque chose déjà en vigueur, comme une consigne, la consigne d'une automatisation, une procédure ou le fichier d'instructions d'un projet, elle montre la formulation actuelle à côté de la formulation proposée.
Les mots que la nouvelle formulation retire sont barrés, et ceux qu'elle ajoute sont surlignés.
Sur une carte étroite, la formulation proposée se place sous la formulation actuelle.
Une formulation très longue, ou qui n'a presque rien en commun avec la formulation actuelle, s'affiche entière et sans marques.

## Le champ de réponse et le fil {#the-reply-field-and-the-thread}

Chaque carte a, sous son corps, un champ qui indique « quelque chose à ajouter ? », sauf la carte de bienvenue.
Une réponse sous une carte affichée pendant que votre second est arrêté attend son retour, et la carte reste affichée jusqu’à ce que votre second y réponde.

- Tapez-y et appuyez sur **Discuter** pour envoyer une réponse sans choisir.
- Tapez-y et appuyez sur un choix pour envoyer vos mots avec ce choix.

Une réponse va à celui qui a écrit la carte.
Sur une carte qu’Infinitary affiche lui-même, une réponse va à l’équipier qui l’a demandée, sinon à votre second.
La première réponse ouvre un fil à côté de la carte, et l’auteur y répond.
Le champ et les boutons de la carte passent au pied du fil, avec **Discuter** toujours en dernier, après le choix principal.
Quand l’auteur modifie la carte en réponse, la carte est révisée sur place, et le fil le signale.
Pour replier le fil dans la carte, appuyez sur ⌘\ (Ctrl+\ sous Linux et Windows).

La carte reste à sa place pendant que son auteur traite votre réponse.
Un équipier redessine sa carte une seule fois, quand il a terminé.

Avant que quiconque réponde sous la carte d’un équipier, une ligne **en cours** s’affiche au-dessus de son champ tant que cet équipier travaille, avec ce qu’il fait en ce moment.
Appuie sur cette ligne pour voir la conversation de l’équipier.

Quand vos mots dans le fil décident de ce que demande une carte de décision, son auteur peut marquer sa réponse comme réglant la carte.
Les choix de la carte disparaissent, et elle reste devant vous, marquée « Réglée par votre réponse », avec ce qui a été décidé et un seul **Fermer**.
Vos mots sont gardés comme réponse de la carte, si bien que la même question n’est pas reposée.

Quand vos mots dans le fil demandent à revoir une carte plus tard, par exemple dans deux heures, demain matin ou une fois un autre travail terminé, son auteur peut la reporter jusque-là.
La carte quitte En attente de vous, et la même carte revient d’elle-même à ce moment avec ses choix.
Vos choix et tout ce que vous aviez tapé reviennent avec elle.
Si vous l’aviez vue, elle reste devant vous, marquée « Reportée par votre réponse jusqu’à 16:30 », ou ce qui la fait revenir, avec un seul **Fermer**.

## Désigner une partie d’une carte {#pointing-at-part-of-a-card}

Pour dire de quelle partie d’une carte parlent vos mots, désignez-la.

1. Appuyez sur **Désigner**, le pointeur en haut à droite de la carte, avant le menu **⋯** de la carte, ou sur ⇧⌘A (Ctrl+Shift+A sous Linux et Windows).
2. Cliquez sur une partie de la carte, ou allez-y avec les flèches et appuyez sur Entrée.
3. Tapez un commentaire, ou laissez-le vide, et appuyez sur **Garder**.

Vous pouvez aussi sélectionner des mots dans la carte et appuyer sur **Annoter**, juste en dessous.
Juste à côté, **Copier** copie les mots sélectionnés en entier, comme ⌘C (Ctrl+C sous Linux et Windows).
Un clic droit sur des mots sélectionnés dans la fenêtre principale d’Infinitary ouvre un menu avec **Copier** ; dans un champ de texte, il propose aussi **Couper**, **Coller** et **Tout sélectionner**.
Une page web dans l’onglet Navigateur d’une tâche, une image ouverte et le graphe des connaissances gardent leur propre clic droit.

Vous pouvez aussi déplacer un curseur dans les mots d’une carte et sélectionner ou répondre au clavier, comme dans les modes normal et visuel de Vim.
Avec les touches Vim ou Tmux, appuyer sur une touche de déplacement sur une carte (`h`, `j`, `k`, `l`, `w`, `b`, `e`, `0`, `$`, `G`, ←, →, Début ou Fin) affiche le curseur là où vous avez cliqué ou sur les premiers mots visibles, tandis que ↑, ↓ et Espace font toujours défiler et entraînent le curseur.
Avec d’autres touches, cherchez **Déplacer un curseur dans la carte** dans les commandes (ou **Sélectionner des mots dans la carte** pour sélectionner tout de suite).
Sur une carte de décision, utilisez `{` et `}` avec Vim ou Tmux (ou **Question suivante** et **Question précédente** avec d’autres touches) pour passer d’une question à l’autre et aux boutons du bas après la dernière ; Espace choisit une option, Entrée choisit une option unique et passe à la question suivante, `1` à `9` choisissent par numéro, et `i` ou Entrée ouvrent un champ texte où Échap ramène au curseur.
Depuis le curseur, appuyez sur Maj avec une flèche (ou `v` avec Vim ou Tmux) pour sélectionner des mots, étendez la sélection avec les touches de déplacement (`o` échange ses bouts avec Vim ou Tmux), puis appuyez sur Entrée pour écrire une note, `y` pour copier ou `V` (Maj+V) avec Vim ou Tmux pour désigner la partie entière.
Échap quitte la sélection pour revenir au curseur et un second Échap masque le curseur ; après avoir mis une note en attente, le curseur revient à la fin de ces mots.
Une bande en bas de la fenêtre liste les touches actives de chaque mode.

Chaque note attend dans le fil, marquée **Non envoyée**, avec **Modifier** et **Retirer**.
**Désigner** se désactive après chaque note : appuyez de nouveau dessus pour la partie suivante.
Avec deux notes en attente, **Discuter** indique **Envoyer 2 notes**, et les envoie ensemble en une seule réponse.
L’auteur de la carte lit chaque note avec la partie qu’elle désigne, et avec son emplacement en mots : l’option ou la ligne qui contient les mots choisis, la question ou le titre au-dessus, et sur la carte d’une automatisation la tâche dont la ligne les contient.
Ainsi, une note sur un mot que la carte répète souvent atteint quand même la seule question que vous visiez.
Votre second ne transmet une note qu’à la tâche ou à l’élément que cet endroit désigne ; quand l’endroit peut en désigner plusieurs, il vous demande dans le fil de la carte lequel vous visiez avant de transmettre la note.

### Désigner un endroit sur une image {#pointing-at-a-picture}

Cliquez sur une image d’une carte pour l’agrandir.
Là, appuyez sur **Désigner** pour marquer un endroit sur l’image.

- Avec **Cadre ou point**, tracez un cadre ou appuyez sur un point.
- Avec **Trait à main levée**, tracez un trait.
- Au clavier, les flèches déplacent un cadre, Maj avec une flèche le redimensionne, et Entrée écrit la note.

Chaque repère reçoit un numéro, et sa note attend dans le fil avec une petite copie de l’image.
Quand vous envoyez, l’auteur reçoit l’image avec chaque repère dessiné dessus.
Une réponse porte des images jusqu’à 25 Mo au total.

## Mettre une carte de côté {#putting-a-card-aside}

Chaque carte a un signe moins dans son coin, **Mettre de côté**.
Il masque la carte sans y répondre.
Vos choix et tout ce que vous avez tapé restent avec elle.
La carte attend sous En attente de vous dans Tâches, et revient quand son auteur la modifie.
Sur une décision, le travail qui attend cette décision reste en suspens jusqu’à ce que vous répondiez ou appuyiez sur **Refuser**.

- **Mettre la carte de côté** : ⇧⌘M (Ctrl+Shift+M sous Linux et Windows).
- **Mettre toutes les cartes de côté ou les ramener** : ⌥⇧⌘M (Ctrl+Alt+Shift+M sous Linux et Windows).

Quand un projet est sélectionné, **Mettre toutes les cartes de côté ou les ramener** ne ramène que les cartes de ce projet et celles de votre second ; choisissez **Tous les projets** pour ramener toutes les cartes mises de côté.

Pour ramener une carte, cliquez sur sa tâche dans Tâches.
Votre second ne met une carte de côté que lorsque vous le lui demandez, et peut ramener une carte ou toutes les cartes.
Vous pouvez désigner la carte avec vos propres mots, même une carte fermée, qui revient en lecture seule ; quand vos mots correspondent à plusieurs cartes, il vous demande laquelle vous voulez dire.
Une carte affichée dans la carte d’une automatisation se déplace avec cette carte.

## Agrandir une carte {#maximizing-a-card}

**Agrandir la carte**, les flèches juste avant le moins dans le coin d’une carte, donne à la carte toute la hauteur de la fenêtre pour une longue lecture ; **Restaurer la carte** ou Échap lui rend sa taille habituelle.
La zone de message s’efface tant qu’une carte est agrandie.
Vos panneaux latéraux ouverts restent à côté de la carte tant que l’espace entre eux contient encore une carte de taille Pleine, et F6 les atteint toujours.
Dans une fenêtre plus étroite, ils s’effacent et la carte remplit la fenêtre ; repliez vos panneaux pour lui donner toute la fenêtre dans une fenêtre large aussi.

## Quand une carte ne convient plus {#when-a-card-no-longer-fits}

Chaque raison pour laquelle vous voulez qu’une carte parte a une seule voie :

- **Non, aucun de ces choix** : appuyez sur **Refuser**. La carte se ferme et son auteur poursuit sans ces choix.
- **Réglé ailleurs** : indiquez où cela a été réglé et appuyez sur **Refuser**. La carte se ferme et son auteur lit ce travail et repart de là sans le refaire ni le défaire.
- **Ne s’applique plus** : indiquez pourquoi et appuyez sur **Refuser**. La carte se ferme et son auteur abandonne la question.
- **Pas encore** : appuyez sur **Mettre de côté**. La carte se masque et son travail attend toujours votre réponse.
- **Plus tard** : dans le fil, dites quand vous voulez la revoir. Son auteur la reporte, et elle revient d’elle-même à ce moment.
- **En discuter** : écrivez votre message et appuyez sur **Discuter**. La carte reste ouverte pendant que son auteur répond, la révise ou la retire.
- **Vu et terminé** : appuyez sur **Fermer** sur une carte terminée, ou **Compris** sur une note. La carte quitte votre écran et l’historique reste inchangé.

## Rechercher des mots dans une carte {#finding-words-in-a-card}

Appuyez sur ⌘F (Ctrl+F sous Linux et Windows), ou choisissez **Rechercher dans cette carte** dans le menu **⋯** en haut de la carte, pour rechercher des mots dans la carte à l’écran.
Tapez dans le champ qui s’ouvre, et les résultats s’allument à mesure que vous tapez.
Les majuscules et les accents ne comptent pas.
Un compteur comme « 2 sur 7 » dit sur quel résultat vous êtes.

- **Résultat suivant** : Entrée ou ⌘G (Ctrl+G sous Linux et Windows).
- **Résultat précédent** : Maj+Entrée ou ⇧⌘G (Ctrl+Shift+G sous Linux et Windows).
- **Fermer la recherche** : Échap.

Avec les touches Vim ou Tmux, / ouvre la recherche dans la carte affichée, Entrée quitte le champ pour la carte en gardant les résultats surlignés, et N et Maj+N vont au résultat suivant et au précédent.

La recherche parcourt toute la carte : son titre, son corps, ses sections repliées et son fil.
Une section repliée s’ouvre quand le résultat s’y trouve.
Elle marche de la même façon dans une carte passée, dans [toute la conversation](/fr/the-first-mate/#the-whole-conversation) et sur la carte d’une tâche, sauf sur son onglet Navigateur.

## Liens dans une carte {#links-in-a-card}

Une adresse web dans une carte s’ouvre dans votre navigateur par défaut quand vous cliquez dessus, cliquez dessus avec le bouton du milieu, la touchez ou appuyez sur Entrée.
Cela vaut aussi pour une adresse qu’un membre d’équipage a écrite en texte simple, comme une étape qui dit d’ouvrir une page de connexion, sur votre ordinateur et sur votre iPhone ou iPad.
Cela concerne les adresses qui commencent par https://, et les adresses http:// de votre propre ordinateur.
Cela concerne aussi une adresse http:// vers un site de votre liste [Sites privés](/fr/the-crews-browser/#private-sites), comme un aperçu qu’un autre de vos ordinateurs affiche à `http://macbook:8300/` une fois `macbook` listé.
Une adresse écrite en chiffres, comme `http://192.168.1.20:8300/`, reste du texte.
Une longue adresse passe à la ligne dans la carte.
Une adresse que l’app ne peut pas ouvrir reste du texte, dans la carte et dans son fil, pour ne jamais ressembler à un lien qui ne fait rien.
Une adresse dans le fil d’une carte, dans vos réponses comme dans celles de l’équipage, s’ouvre de la même façon.

## Copier le texte d'une carte {#copying-text-from-a-card}

Quand une carte contient un texte à sortir de l'app tel quel, comme un e-mail rédigé, une réponse à coller ou une commande, ce texte se trouve dans son propre cadre avec **Copier** dans le coin supérieur droit.
Cliquez ou touchez **Copier**, ou atteignez-le avec Tab et appuyez sur Entrée, et tout le cadre part dans votre presse-papiers en texte brut, avec chaque ligne, chaque ligne vide et chaque retrait.
Le bouton affiche **Copié** un instant.
Rien n'est envoyé : vous collez le texte où vous voulez.
**Copier** fonctionne de la même façon sur votre ordinateur, dans une fenêtre d'un autre ordinateur, sur votre iPhone, iPad et téléphone Android, et sur une carte passée.

## Une carte qui utilise votre caméra ou votre micro {#a-card-that-uses-your-camera-or-microphone}

Certaines cartes utilisent votre caméra ou votre micro, comme un petit jeu qui suit vos mouvements ou un jouet sonore qui vous entend.
La carte demande d'abord : une ligne au-dessus d'elle dit ce qu'elle veut, avec **Autoriser** et **Pas maintenant**.
Rien ne s'active tant que vous n'avez pas choisi **Autoriser**, et après **Pas maintenant** la carte ne peut plus demander tant que vous ne l'avez pas rouverte.
Pendant l'utilisation, la ligne montre ce qui est activé et depuis combien de temps, avec **Arrêter** et, si vous avez plusieurs appareils, un choix de caméra ou de micro.
Quand la ligne n'est pas visible, la barre du haut l'indique, avec un bouton qui arrête tout.

Tout se coupe quand vous choisissez **Arrêter**, quand vous fermez la carte, la mettez de côté ou passez à une autre, quand vous ouvrez les Réglages, quand la fenêtre est masquée, et quand votre ordinateur se verrouille ou se met en veille.
Rien ne se réactive tout seul : la fois suivante, la carte demande à nouveau.
Un appel avec votre second, ou la dictée, prend le micro à la carte, et ensuite la ligne propose de le réactiver.

Infinitary ne garde ni images ni son d'une carte.
Une fois que vous avez autorisé l'accès, la carte n'envoie quelque chose que lorsque vous appuyez sur un de ses éléments.

Sur un Mac, macOS demande aussi une fois si Infinitary peut utiliser la caméra, la première fois que vous choisissez **Autoriser** pour une carte qui en a besoin.
La même question peut apparaître quand vous autorisez la caméra à un site web dans le [navigateur de l’équipage](/fr/the-crews-browser/).
Ce oui vaut pour tous les programmes que lance Infinitary : Infinitary arrête donc le programme d’un équipier qui ouvre la caméra ou le micro et le nomme dans l’Activité de la tâche.
Il agit juste après l’ouverture, pas avant, et seulement sur un compte administrateur.

Une carte sur votre téléphone, une carte dans un navigateur, une carte passée et une carte partagée sous forme de lien ne peuvent utiliser ni l'un ni l'autre.

## Partager une carte {#sharing-a-card}

Choisissez **Partager…** dans le menu **⋯** de la carte, ou appuyez sur ⇧⌘S (Ctrl+Shift+S sous Linux et Windows), pour envoyer la carte sous forme de page web que toute personne qui a le lien peut lire, où elle peut voter et laisser des notes.
Une carte partagée affiche combien de votes et de notes sont arrivés, juste avant son menu **⋯**.
Voir [Partager une carte sous forme de lien](/fr/share-a-card/).

## Cartes de fusion {#merge-cards}

Quand un changement est prêt, son équipier apporte une carte de fusion.
Elle raconte le récit du changement : pourquoi, ce qui a changé et ce qui a été vérifié.

**Images Avant et Après.**
Chaque écran que touche le changement s’affiche en une seule image partagée par une ligne, Avant à gauche et Après à droite.
Déplace le pointeur dessus, ou fais-la glisser de côté avec un doigt, et la ligne suit ; au clavier, les flèches la déplacent.
**Côte à côte**, au-dessus d’une image, montre plutôt l’Avant et l’Après de cet écran l’un à côté de l’autre.
Un nouvel écran ne montre que Après.
Cliquez sur une image pour l’agrandir, et pour [désigner un endroit dessus](#pointing-at-a-picture).
Dans la grande vue, les touches fléchées ou les flèches sur ses côtés parcourent toutes les images de la carte : l’Avant et l’Après d’un écran ne sont qu’à une touche l’un de l’autre.
Un enregistrement de démo a un bouton de lecture.

**Le dessin du risque.**
En haut à droite de la carte, un petit dessin évalue le changement sur sept points : Étendue des effets, Comportement, Annulation, Éléments, Sensibilité, Nouveauté et Dépendances.
Chacun est faible, moyen ou élevé, et la forme s’étire vers les plus élevés.
Laissez le pointeur sur un point pour lire la raison de l’équipier.
Il n’y a pas de note globale.
Vos consignes permanentes peuvent citer ces notes pour régler le [Soin](/fr/tasks-and-crewmates/#rigor) d’une tâche ou [qui fusionne](/fr/projects/).

**Fichiers à enregistrer.**
Un changement peut apporter des fichiers à conserver, comme un document qu’il modifie ou une image créée à partir de lui.
Chacun a une ligne avec **Enregistrer**, et rien n’arrive sur votre ordinateur avant que vous appuyiez dessus.
Quand les mots de la carte ont besoin de la place, deux fichiers ou plus se replient en une seule ligne qui les nomme, avec **Tout afficher** et **Tout enregistrer**.
Un PDF, un enregistrement, une image ou un son a aussi **Voir**, qui l’ouvre dans la visionneuse de l’app par-dessus la fenêtre : tournez les pages ou zoomez dans un PDF avec les flèches et + ou -, lisez un enregistrement avec Espace, enregistrez-le de là et appuyez sur Échap pour fermer.
Un fichier de la modification vient de la version proposée, et la ligne indique quand un fichier a été créé à partir d’une version précédente.

**La demande de tirage de quelqu’un d’autre.**
Une carte de fusion sur une demande de tirage ouverte par quelqu’un d’autre dit à qui elle est dans sa ligne du haut, par exemple **Demande de tirage de @octo-crew**.
Tout le reste s’affiche comme pour les vôtres.
Si son auteur l’a proposée avec la revue minutieuse d’Infinitary, la ligne Revue montre son relevé, que l’app lit dans la description de la demande et ne peut pas confirmer ; la revue de votre propre équipage passe toujours en premier.
Si son propre Infinitary a écrit le récit de la demande, il figure aussi sur la carte, replié sous celui de votre équipage, avec le titre **Le récit de @octo-crew**.
Ce sont ses mots et l’app ne les a pas vérifiés ; les points de risque et la revue de la carte restent ceux de votre équipage.
Si son relevé couvre déjà la version proposée, **Revoir minutieusement** redemande avant de lancer une autre revue.

**Les boutons.**
**Fusionner la demande de tirage** la fusionne, **Revoir minutieusement** demande d’abord une revue indépendante, et **Abandonner** demande confirmation avant de terminer la tâche sans fusion.
Votre travail reste enregistré.
**Revoir minutieusement** apparaît aussi sur un projet qui fusionne de lui-même quand l’équipier, suivant l’une de vos consignes, vous laisse cette fusion.
Quand l’hébergeur du projet attend encore la revue d’une personne, le bouton indique **Fusionner une fois approuvée** : votre clic est conservé, la tâche attend les relecteurs qu’il nomme, et la modification est fusionnée dès qu’ils l’approuvent. Si GitHub laisse votre connexion fusionner sans la revue, le bouton reste **Fusionner la demande de tirage**, la ligne **Approbation** indique que votre connexion peut fusionner sans elle, et votre clic fusionne aussitôt.
Quand les fusions d’un projet demandent une revue, sa demande de tirage s’ouvre en brouillon, et le bouton indique **Envoyer en revue** : votre clic la marque comme prête pour les personnes que la carte nomme, ou la carte indique qui peut l’approuver quand l’hébergeur ne sollicite personne, et la modification est fusionnée une fois approuvée.
Voir [Votre première tâche](/fr/your-first-task/) pour ce que fait chaque bouton pendant que les vérifications tournent ou après leur échec.

Si la demande de tirage de la tâche existe déjà à l’état de brouillon, **Envoyer en revue uniquement** la marque comme prête sans approuver sa fusion, même si les vérifications ignorent les brouillons.
Même après un nouveau push, cette demande attend que vous cliquiez pour fusionner sa version actuelle.
Nommer une personne dans une réponse lui demande une revue, sans marquer le brouillon comme prêt.

## Faire critiquer un plan {#critique-a-plan}

Une carte de plan prête à approuver a un bouton **Critiquer** à gauche de son bouton principal.
Appuie dessus pour qu’un relecteur indépendant lise le plan avant que tu l’approuves : il lit la carte, tes mots et le rapport du planificateur, jamais la conversation du planificateur, et regarde si la direction et la forme du plan sont justes.
Rien n’est approuvé ni fermé.
La carte quitte ta pile tout de suite et la suivante apparaît ; son fil et le flux disent que la critique a commencé, et la ligne du planificateur dit quel modèle lit le plan.
La carte revient une fois la critique arrivée et le planificateur y a répondu, ou tout de suite si la critique n’a pas pu se faire ; tu peux quand même l’ouvrir plus tôt depuis la ligne ou la fiche de sa tâche, depuis la recherche de commandes, depuis un téléphone, pendant un appel ou en le demandant au second, et l’approuver.
Une ligne Critique en bas de la carte, juste au-dessus de ses boutons, dit où en est la critique : elle compte ses remarques selon leur gravité, et le planificateur révise la même carte : il change le plan là où il est d’accord, te demande là où seul ton choix tranche, et replie les remarques dans la carte.
Une fois le plan changé, le bouton devient **Critiquer à nouveau**.
Décider automatiquement et le balayage ne l’appuient jamais.

**Critiquer**, **Conseiller** et **Revoir minutieusement** ont chacun une petite flèche à côté de leurs mots qui choisit le modèle qui fait la revue.
**Auto**, le réglage par défaut, laisse l’app choisir comme avant ; un niveau ou un modèle que tu choisis s’affiche dans le bouton, comme **Critiquer avec Grok 5 Heavy**, et ne lance rien tant que tu n’appuies pas sur le bouton.
Choisis de nouveau **Auto**, ou appuie sur Suppr sur la flèche, pour l’effacer.

## Demander conseil sur les constats d’une revue {#get-advice-on-a-reviews-findings}

Quand une revue indépendante a besoin de ton choix, sa carte **Constat de la revue** a un bouton **Conseiller** à gauche de son bouton principal.
Appuie dessus pour qu’un autre modèle pèse les constats avant que tu répondes : il lit le changement, la carte, tes mots et les rapports, jamais la conversation du relecteur ni celle de qui a construit le changement, et dit pour chaque question si le constat est exact, quelle option il choisirait et s’il en manque une meilleure.
Rien n’est répondu ni fermé.
La carte quitte ta pile et revient une fois que le relecteur a répondu au conseil, ou tout de suite si le conseil n’a pas pu se faire ; tu peux l’ouvrir plus tôt des mêmes façons qu’un plan parti pour sa critique.
Le relecteur révise la même carte : il déplace sa recommandation, ajoute une option ou retire un constat là où il est d’accord, dit pourquoi là où il ne l’est pas, et replie le conseil dans la carte.
Si la revue est déjà fermée, la carte montre le conseil tel qu’il a été donné.
Une fois la carte changée, le bouton devient **Conseiller à nouveau**.
Décider automatiquement et le balayage ne l’appuient jamais.

## Ce que vous seul pouvez faire {#things-only-you-can-do}

Parfois, un changement demande après sa fusion quelque chose que vous seul pouvez faire, comme mettre à jour une app sur un autre ordinateur.
La carte de fusion le liste alors après la description du changement, sous « Après la fusion, vous devez… », avec ce qui se passe si vous attendez.
Un plan peut aussi demander une telle étape, comme un achat ou une demande en votre nom.
Sa carte la liste sous « Étapes que vous seul pouvez faire », et une fois le plan approuvé, les parties qui en ont besoin l’attendent.
Un plan en plusieurs parties affiche « Quand chaque partie et chaque étape démarre » sous forme de graphique après son propre texte et ses questions, avec ces étapes juste après ; tout autre plan liste ses étapes après son propre texte et ses questions, chacune indiquant quand elle vous sollicite, avec la commande d’une étape sous « La commande qu’il exécute ».
Dans le graphique, chaque partie et chaque étape est une barre placée là où elle démarre, par exemple quand vous approuvez le plan ou quand une partie précédente est fusionnée, avec une ligne pointillée depuis chaque chose qu’elle attend.
Chaque barre a la même longueur : l’app connaît l’ordre de démarrage des parties, pas leur durée.
Une légende sous le graphique nomme chaque marque qu’il dessine, et une partie qui livre une modification a sa case de revue minutieuse sur sa ligne ; une partie qui trouve seulement une réponse indique qu’elle ne modifie rien et n’a pas de case.
Quand chaque partie et chaque étape démarre dès que vous approuvez le plan, la carte les liste sans le graphique, chacune avec son démarrage, sa condition et sa case de revue minutieuse.
La carte d’une étape n’arrive qu’une fois que l’équipage a fini le travail dont elle a besoin.
Chaque étape qui attend le travail de l’équipage dit quand elle peut être faite : dès que ce travail est fusionné, dès qu’un des tags de votre projet le contient, ou dès qu’un événement extérieur arrive, comme un déploiement.
La carte de fusion nomme cette attente sous l’étape, et si vous dites à votre second lequel vous voulez, comme la première version stable, il suit votre parole.
Une étape peut aussi attendre une version publiée : sa carte revient dès qu’un des tags de votre projet contient ce travail, et nomme le tag.
Un plan peut l’indiquer sur sa carte, pour une étape ou pour une partie qui ne doit démarrer qu’une fois qu’une version publiée contient le travail dont elle a besoin, et le diagramme nomme cette attente dans sa ligne.

L’équipage ne liste que ce qu’il ne peut pas faire lui-même.
Le travail qu’il peut faire, comme configurer quelque chose sur un site web une fois que vous vous y êtes connecté, démarre comme une tâche après la fusion, et le travail qu’une autre tâche fait déjà est laissé à cette tâche.
La carte qui annonce l’étape et la carte de l’étape elle-même expliquent pourquoi l’équipage ne peut pas la faire à votre place.
Après la fusion du changement ou l’approbation du plan, chacune de ces actions revient sous forme de carte à part.
Faites ce qu’elle dit, puis appuyez sur son bouton pour confirmer.
Si cela n’a pas marché, collez ce que vous avez vu dans son champ et choisissez **Ça n’a pas marché**, et votre second organise une correction.
Une étape sur un site web peut aussi proposer **Le faire dans le navigateur de l’équipage** : votre second lance une tâche qui fait l’étape dans le navigateur de l’équipage, et vous n’y faites que vous connecter, saisir un code, payer ou choisir.
Sur une telle étape, c’est le bouton principal, et le bouton propre à l’étape reste à côté pour le cas où vous l’avez déjà faite vous-même.
**Pas maintenant** la laisse sous En attente de vous dans Tâches, où sa ligne dit ce qui ramène sa carte, ou que rien n'est prévu pour cela ; **Afficher la carte** dans sa tâche la réaffiche.
Quand vous reportez une étape jusqu'à ce que quelque chose arrive, comme une version, votre second enregistre cette attente, et la même carte revient alors.
**Refuser** indique que vous ne le ferez pas : la carte se ferme, l’étape est abandonnée, et votre second reçoit votre refus avec ce que vous avez écrit.

Une étape qui demande des droits d’administrateur, comme reconstruire le système d’un Mac, affiche sa commande exacte en entier, avec **Copier**.
Dans la fenêtre d’Infinitary sur un ordinateur que l’étape nomme, **Exécuter dans Terminal** ouvre la commande dans votre propre terminal sur place.
Votre terminal affiche à nouveau la commande et ne l’exécute que lorsque vous appuyez sur Retour ; fermer la fenêtre n’exécute rien.
Son issue revient dans le fil de la carte avec la fin de sa sortie, et une étape terminée par la réussite de sa commande se termine d’elle-même.
Si l’étape indique le Mac ou l’ordinateur Linux de votre second, vous pouvez aussi choisir **Exécuter via SSH** dans une fenêtre sur un autre ordinateur.
Vérifiez l’ordinateur, le compte et la commande, saisissez le mot de passe administrateur si nécessaire, puis choisissez **Exécuter la commande**.
Seul sudo reçoit ce mot de passe, pas la commande ni votre second.
La carte sait si la commande a réussi, mais ne reçoit pas sa sortie.
Il vous faut une clé SSH qui vous permet de vous connecter depuis cet ordinateur et la Session à distance sur le Mac ou un serveur SSH sous Linux.
Si l’ordinateur cible tourne sous Windows, si vous êtes sur votre téléphone ou si vous n’avez pas SSH, choisissez **Copier** et exécutez la commande vous-même.
Si vous avez exécuté la commande vous-même, choisissez **Je l’ai exécutée moi-même** sur la carte, dans n’importe quelle fenêtre ou sur votre téléphone, et l’étape se termine sur votre parole.
Quand un équipier a besoin d’une telle étape avant toute approbation, comme un rapport du disque que seul un administrateur peut lancer, la carte propre à l’étape s’affiche aussitôt, et la carte de l’équipier indique qu’elle est affichée.

## Cartes passées {#past-cards}

Une carte à laquelle vous avez répondu est gardée.
Ouvrez sa tâche et choisissez l’onglet **Cartes** pour la relire, avec ce que vous avez choisi.
Si la carte contenait des fichiers, ils réapparaissent dessous avec **Enregistrer** (ou **Ouvrir** une fois enregistrés) et **Tout enregistrer** quand ils se replient, depuis la dernière version de la carte ; rien n’est copié tant que vous n’appuyez pas dessus.
Un PDF, un enregistrement, une image ou un son y a aussi **Voir**.
[Toute la conversation](/fr/the-first-mate/#the-whole-conversation) liste aussi les cartes auxquelles vous avez répondu, dans sa vue **Cartes**.
