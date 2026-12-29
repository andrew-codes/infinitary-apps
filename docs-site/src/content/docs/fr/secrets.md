---
title: Secrets
description: Gardez les mots de passe et les clés dont votre équipage a besoin, autorisez chaque utilisation sur une carte et voyez ce qui les a utilisés.
---

Secrets garde les mots de passe et les clés dont votre équipage a besoin pour son travail, comme la clé qui publie votre site web.
Un équipier utilise un secret par son nom, et seulement une fois que vous autorisez cette utilisation.
Chaque valeur va directement dans Secrets sur votre ordinateur : ni le second ni l’équipage ne la reçoivent, et elle reste masquée sauf si vous la copiez vous-même.

<img class="picture-dark" src="/pictures/secrets-dark.webp" alt="Réglages, section Secrets : trois secrets protégés, la clé de messagerie de la newsletter pour Production, le mot de passe de la base de données de la boutique pour Staging et la clé du service météo pour Personnel, aucun encore utilisé, la ligne du mot de passe de la base de données de la boutique ouverte sur Utilisation par l’équipage, avec Vous demande choisi à côté de Toujours autorisée, et sur Copier la valeur, Remplacer et Oublier, avec Rechercher des secrets, Ajouter un secret, Importer d’un autre outil et Accès, historique et récupération, et une liste Sites connectés vide en dessous." width="1186" height="667" />
<img class="picture-light" src="/pictures/secrets-light.webp" alt="Réglages, section Secrets : trois secrets protégés, la clé de messagerie de la newsletter pour Production, le mot de passe de la base de données de la boutique pour Staging et la clé du service météo pour Personnel, aucun encore utilisé, la ligne du mot de passe de la base de données de la boutique ouverte sur Utilisation par l’équipage, avec Vous demande choisi à côté de Toujours autorisée, et sur Copier la valeur, Remplacer et Oublier, avec Rechercher des secrets, Ajouter un secret, Importer d’un autre outil et Accès, historique et récupération, et une liste Sites connectés vide en dessous." width="1186" height="667" />

## Où se trouvent vos secrets {#where-your-secrets-live}

Ouvrez **Réglages**, puis **Secrets**, ou cherchez **Ouvrir Secrets** dans la recherche de commandes.

**Secrets protégés** liste chaque secret par son nom et son emplacement, et indique quelle tâche l’a utilisé en dernier, et quand.
**Rechercher des secrets** en trouve un par son nom, son emplacement ou la tâche qui l’a utilisé en dernier.

Quand votre second vit sur un Mac, la ligne sous la liste y indique « Conservés sur cet ordinateur. Votre équipage les utilise sans jamais les voir, sauf si vous en copiez un. »
Sur un ordinateur qui le contrôle, la ligne nomme plutôt ce Mac-là, comme « Conservés sur Mac mini, là où vit votre second. Votre équipage les utilise sans jamais les voir. »
Sous Linux et Windows, elle indique que votre équipage ne les utilise qu’avec votre approbation, mais que tout programme que vous exécutez peut y accéder tant que le stockage de secrets de votre système est déverrouillé.

Sous Linux sans écran ou après un démarrage avec le trousseau verrouillé, Infinitary utilise si possible le TPM de l’ordinateur dès que vous déverrouillez le trousseau.
Sans stockage des secrets, un ordinateur qui utilise le TPM ne conserve aucune copie dans le trousseau.
Le TPM ouvre les secrets au démarrage.
Les programmes lancés sous votre compte peuvent alors les lire.
Chiffrez le disque pour les protéger en cas de vol de l’ordinateur.
systemd 250–255: Les autres membres du groupe tss peuvent aussi les ouvrir.

Sur Ubuntu 24.04, par exemple, la carte de redémarrage peut proposer `sudo usermod -aG tss` suivi du nom de votre compte.
Votre compte aura alors accès à l’ensemble du TPM.
Choisissez **Exécuter via SSH** depuis un ordinateur qui contrôle votre second, ou choisissez **Copier la ligne**, exécutez la commande puis choisissez **Je l’ai exécutée moi-même**.
Si la commande réussit, redémarrez l’ordinateur Linux et déverrouillez le trousseau une fois pour que le TPM puisse ouvrir les secrets lors des prochains redémarrages.
Si la carte indique plutôt des paquets manquants, installez-les d’abord.

Les secrets restent sur l’ordinateur où vit votre second.
Sur un ordinateur qui contrôle votre second depuis ailleurs, **Réglages**, puis **Secrets** affiche les mêmes secrets.
Vous pouvez y ajouter, remplacer et oublier un secret, mettre fin à un accès, examiner ou annuler une demande en attente, et exporter ou supprimer l’**Historique d’utilisation**.
Vous devez toujours déverrouiller KWallet et KeePassXC sur l’écran de l’ordinateur où ils fonctionnent.
Si le stockage des secrets de votre second est GNOME Keyring sous Linux, vous pouvez aussi le déverrouiller ou le configurer depuis là ([Quand Secrets ne s'ouvre pas](#when-secrets-cannot-open)).
Vous pouvez [configurer votre premier appareil pour les approbations](#when-your-computer-cannot-confirm-you) depuis tout ordinateur qui contrôle votre second, même sous Linux.
Un Mac ou un PC Windows configuré pour approuver propose aussi **Copier la valeur**, **Sauvegarde et restauration** et **Tout recommencer**.
Dans une fenêtre liée d’un Mac ou d’un PC Windows déjà configuré pour approuver, vous pouvez retirer une décision enregistrée ou arrêter les approbations d’un appareil avec Touch ID, le mot de passe ou Windows Hello de cet ordinateur.
Les changements de secrets, d’accès ou d’historique apparaissent dans **Activité**, avec le nom de l’ordinateur.

## Garder un secret {#keep-a-secret}

1. Choisissez **Ajouter un secret**.
2. Donnez-lui un **Nom**, comme « Déploiement du site web ».
3. Collez la valeur dans **Valeur du secret**.
4. Si vous gardez deux secrets du même nom, distinguez-les avec **Emplacement (facultatif)**, comme staging ou production.
5. Laissez **Utilisation par l’équipage** sur **Vous demande**, ou choisissez **Toujours autorisée** pour que l’équipage puisse l’utiliser sans carte ([Toujours autorisée](#always-allowed)).
6. Choisissez **Enregistrer le secret**.

La valeur reste masquée après l’enregistrement.
Seule une utilisation que vous autorisez la reçoit, sauf si vous la copiez vous-même.
Ouvrez la ligne d’un secret pour [copier sa valeur](#copy-a-value), la **Remplacer** ou l’**Oublier**.
Oublier le retire de l’ordinateur où vit votre second, mais ne désactive pas la clé là où elle a été créée.

### Quand un équipier en a besoin d’un que vous n’avez pas gardé {#when-a-crewmate-needs-one-you-have-not-kept}

Un équipier qui a besoin d’un secret que vous n’avez pas gardé le demande par son nom, jamais par sa valeur.
Infinitary affiche alors sa propre carte, comme « Ajouter Déploiement du site web à Secrets ? », avec la raison de l’équipier dans ses propres mots.
Quand vous devez créer ou trouver le secret vous-même, la carte affiche aussi **Comment l’obtenir** : les étapes, noms ou endroits que l’équipier a indiqués pour ce cas, et une ligne qui dit qui les a écrits.
Vérifiez chaque adresse qu’elle affiche avant de vous y connecter.

Tapez ou collez chaque valeur dans le champ masqué qu’Infinitary dessine sur la carte, puis choisissez **Enregistrer le secret**.
**Ne pas enregistrer** n’enregistre rien.
L’équipier reçoit le nom du secret, jamais sa valeur, et chaque utilisation vous demande toujours.

Ne tapez un secret que dans un champ dessiné par Infinitary, jamais dans le champ de réponse d’une carte ni dans votre zone de message.

## Copier une valeur {#copy-a-value}

Quand vous avez vous-même besoin d’une valeur, par exemple pour coller une clé dans un site web, ouvrez la ligne du secret et choisissez **Copier la valeur**.
Sur l’ordinateur du second, macOS accepte Touch ID ou votre mot de passe, Linux demande votre mot de passe et Windows accepte Windows Hello ou votre mot de passe Windows.
Sur un ordinateur lié et configuré pour approuver, utilisez Touch ID sur Mac ou Windows Hello sur PC. Un mot de passe seul ne suffit pas pour autoriser cette copie.

La valeur va uniquement dans le presse-papiers de l’ordinateur où vous avez confirmé la copie.
Sur un Mac et sous Windows, elle ne part pas vers vos autres appareils.
Sous Linux, un outil d’historique du presse-papiers peut tout de même la garder, et la ligne le dit.

La ligne indique alors « Copiée. Elle quitte le presse-papiers à » suivi de l’heure, 90 secondes après la copie.
Infinitary l’efface du presse-papiers à ce moment-là, ou quand vous choisissez **Effacer maintenant**, ou quand vous quittez Infinitary.
Si vous avez copié autre chose entre-temps, il ne touche pas à votre presse-papiers.

Sur l’ordinateur du second, la ligne du secret et l’[historique d’utilisation](#use-history-and-backups) indiquent **Copiée par vous**. Sur un Mac ou un PC Windows lié, la ligne indique quand vous avez autorisé la copie et l’historique nomme l’ordinateur qui l’a autorisée, sans confirmer que la valeur est arrivée dans son presse-papiers.
Quand votre ordinateur ne peut pas confirmer que c’est vous, le bouton est désactivé et la ligne dit pourquoi.

Votre second ne copie jamais de valeur.
Demandez-lui-en une, et il vous apporte une carte, comme « Ouvrir Déploiement du site web dans Secrets », dont le bouton **Ouvrir Secrets** ouvre pour vous la ligne de ce secret.

## Autoriser une utilisation {#allow-a-use}

Quand un équipier veut utiliser un secret, Infinitary affiche une carte, comme « Donner la clé App Store Connect à python3 ? », avec la tâche qui l’a demandé au-dessus du titre.
La carte indique exactement ce qui le recevrait :

- **Secret** : chaque secret, et le nom sous lequel le programme le reçoit.
- **Exécute** : la commande exacte.
- **S’exécute dans** : le conteneur propre à la tâche, quand ses commandes [s’exécutent dans un conteneur](/fr/projects/#working-copies).
  Le programme y démarre, et le secret n’est pas protégé des autres programmes de ce conteneur pendant l’exécution.
- **Raison de l’équipier** : la raison de l’équipier, dans ses propres mots.

**Tout ce qui a été vérifié** liste ce qu’Infinitary a vérifié sur le programme, et ce qu’il n’a pas pu vérifier.
Choisissez ensuite :

- **Seulement cette fois** donne le secret à cette exécution seulement.
- **Autoriser pour cette tâche** le donne à cette exécution, et permet à n’importe quel programme de cette tâche d’utiliser de nouveau les mêmes secrets jusqu’à la fin de la tâche, avec n’importe quels arguments ou script.
  Cela dure même si Infinitary redémarre, jusqu’à ce que la tâche se ferme, que vous remplaciez le secret ou que vous appuyiez sur **Mettre fin à l’accès** sur la ligne du secret dans Réglages → Secrets.
  Ce choix n’est proposé que pour la tâche d’un équipier, et jamais pour un secret réglé pour demander à chaque fois.
  Vous pouvez aussi le choisir sur un téléphone, un Mac ou un PC Windows qui approuve l’utilisation des secrets, pour qu’une série d’exécutions d’une tâche ne vous demande qu’une fois.
  Quand le programme s’exécute sur un autre ordinateur qui exécute du travail, il ne couvre que les exécutions de cette tâche sur cet ordinateur, et la ligne à côté du bouton nomme l’ordinateur.
- **Toujours autoriser** le donne à cette exécution et règle chaque secret de la carte sur [Toujours autorisée](#always-allowed) : n’importe quel programme, n’importe quelle tâche, n’importe lequel de vos ordinateurs, jusqu’à ce que vous le désactiviez dans les Réglages.
  Ce choix n’est proposé que dans Infinitary sur l’ordinateur où vit votre second.
- **Pas maintenant** refuse, et la prochaine exécution demande de nouveau.

Une ligne au-dessus des boutons indique jusqu’où va chacun.

Chaque autorisation vous demande d’abord de confirmer : sur un Mac avec Touch ID ou votre mot de passe, sous Linux avec votre mot de passe, et sous Windows avec Windows Hello ou votre mot de passe Windows.
Là où Windows Hello est configuré, Windows vous demande votre visage, votre empreinte ou votre code PIN à la place de votre mot de passe.
Ce qui reçoit un secret peut le garder.
Quand la raison de l’équipier nomme un test, comme essayer un appel vocal, autoriser donne aussi à cette tâche votre accord pour ce test jusqu’à la fin de la tâche, si bien que l’équipier ne vous le demande que sur cette carte.
Autoriser n’approuve jamais rien d’autre, comme déployer ou envoyer quelque chose.
L’équipier apprend quand son programme démarre, pour continuer son travail, puis si l’exécution s’est terminée, jamais ce qu’elle a affiché.
Une demande vous attend tant que sa tâche est ouverte, vous pouvez donc y répondre des heures plus tard.
Si quelque chose qu’elle utiliserait a changé entre-temps, comme le programme ou le secret, Infinitary n’exécute rien et l’équipier demande de nouveau.
Un équipier qui redemande le même programme avec les mêmes secrets met à jour son exécution en attente au lieu d’en ajouter une.
Si Infinitary se ferme pendant qu’une demande attend ou que son programme tourne, l’équipier apprend comment elle s’est terminée à la prochaine ouverture d’Infinitary.

Pendant qu’une demande attend, Réglages → Secrets l’affiche en haut, avec **Examiner la demande** pour ouvrir sa carte.

### Quand plusieurs exécutions attendent {#when-several-runs-wait}

Quand des équipiers demandent plusieurs exécutions en même temps, depuis une tâche ou plusieurs, une seule carte affiche chaque exécution sur une ligne, avec la tâche qui l’a demandée.
Chaque ligne arrive cochée, et le nombre au-dessus des boutons indique combien vous en autorisez ; décochez une exécution dont vous ne voulez pas.
Une seule confirmation autorise chaque exécution cochée, chacune exactement comme sa ligne la montre, et une exécution décochée est refusée, ce que son équipier apprend.
**Autoriser pour chaque tâche** et **Toujours autoriser** n’apparaissent que si chaque exécution de la carte pouvait les avoir.
**Toujours autoriser** règle sur Toujours autorisée chaque secret que nomment les exécutions cochées.
Une exécution qui demande pendant que la carte est affichée la rejoint, et un clic sur la carte telle qu’elle était avant ne fait rien : relisez-la, puis choisissez.
Une demande qu’Infinitary fait pour lui-même, et non pour un équipier, garde sa propre carte.
Un téléphone, un Mac ou un PC Windows qui approuve pour l’ordinateur où vit votre second autorise toutes les exécutions cochées en un clic et une confirmation sur cet appareil, comme Face ID, Touch ID ou Windows Hello, pour cette fois ou pour chaque tâche.
Un appareil dont Infinitary est plus ancien autorise une exécution cochée par clic.

### Quand une connexion en a besoin {#when-a-connection-needs-one}

Un serveur MCP qui exécute un programme peut avoir besoin d’une clé que vous gardez déjà dans Secrets.
Demandez à votre second de la lui donner : Infinitary affiche une carte qui nomme le secret, la connexion, son programme et la variable dans laquelle la clé arrive.
**Autoriser** vous demande de confirmer une fois, puis la connexion reçoit la clé à chaque démarrage sans autre question.
Ce que vous y aviez réglé sur Toujours autoriser reste, et vous pouvez ajouter un nouveau serveur d’une même pression.
Si le programme ne démarre pas avec la clé, rien ne change.
La connexion garde sa propre copie : **Remplacer** la met aussi à jour là-bas, tandis que **Oublier** l’y laisse jusqu’à ce que vous retiriez la connexion.

### Quand un autre service en a besoin {#when-another-service-needs-one}

Votre second peut aussi donner un secret gardé à tout ce qui demande une clé dans Réglages, pour que vous n’ayez jamais à l’y coller :

- un service de **Recherche web**, Gemini sous **Voix en direct**, un modèle de décision et les **Rapports d’utilisation**
- le bot Discord, votre propre client Google et votre propre application pour un serveur MCP
- un hébergeur de code, comme GitLab, et une API personnalisée

La carte nomme le secret, ce qui le reçoit et chaque adresse à laquelle la clé est envoyée.
**Autoriser** vous demande de confirmer une fois ; Infinitary essaie ensuite la clé là-bas et n’en garde une copie que si elle fonctionne.
La copie sert sans autre question jusqu’à ce que vous la retiriez dans Réglages.
Google et un serveur MCP vous demandent toujours de vous connecter dans votre navigateur ensuite.
**Remplacer** met aussi à jour la copie là-bas, tandis que **Oublier** l’y laisse et indique où.
Vous pouvez toujours saisir une clé vous-même dans Réglages.

## Décisions enregistrées {#saved-decisions}

Ouvrez **Accès, historique et récupération** sous la liste des secrets, puis **Décisions enregistrées**.
Chaque décision que vous avez enregistrée avec **Toujours autoriser** dans une version antérieure d’Infinitary est listée en une phrase, et ne couvre toujours que cette exécution exacte.
**Toujours autoriser** n’en enregistre plus de nouvelles : il règle les secrets sur [Toujours autorisée](#always-allowed).
Ici, vous pouvez en **Retirer** une : votre ordinateur vous demande de confirmer, et l’équipage vous redemande avant sa prochaine utilisation.

## Toujours autorisée {#always-allowed}

Chaque secret est sur **Vous demande**, comme au départ, ou sur **Toujours autorisée**.
Un secret sur **Toujours autorisée** est utilisé sans carte par n’importe quel programme que lance votre équipage, dans n’importe quelle tâche, sur n’importe lequel de vos ordinateurs.
Cela convient à une clé dont le fournisseur plafonne les dépenses, comme une clé d’API avec une limite d’utilisation, où approuver chaque utilisation ne fait que vous ralentir.
Ce qui la reçoit peut la garder ou l’envoyer : choisissez ceci uniquement pour une clé avec un plafond de dépenses chez son fournisseur.

Ouvrez la ligne du secret dans Réglages → **Secrets** et appuyez sur **Toujours autorisée** à côté de **Utilisation par l’équipage** : la ligne dit quel risque cela représente, et une fois que vous choisissez **Toujours autoriser**, votre ordinateur vous demande de confirmer.
Sa ligne affiche alors « Toujours autorisée » avant sa dernière utilisation et garde cet avertissement sous le choix.
Appuyez sur **Vous demande** pour revenir en arrière : la ligne demande « Demander avant de l’utiliser ? », puis votre ordinateur vous demande de confirmer.
Sur un Mac ou un PC Windows associé qui approuve l’utilisation des secrets, vous pouvez aussi activer ou désactiver cette option, retirer une décision enregistrée ou arrêter les approbations.

Une utilisation de plusieurs secrets ne s’exécute sans carte que si chacun est sur Toujours autorisée.
Toujours autorisée est votre accord pour que l’équipage utilise ce secret et pour ce qu’il dépense ; tout le reste de ce que fait l’exécution, comme envoyer, déployer ou publier, demande toujours.
**Historique d’utilisation** marque chaque utilisation de ce type « Autorisé par votre réglage ».
**Copier la valeur** demande toujours de confirmer à chaque fois.
Remplacer le secret garde le réglage, et l’oublier le supprime.
Votre organisation peut désactiver Toujours autorisée ; chaque secret demande alors de nouveau, et le réglage revient quand la politique est levée ([Gérer Infinitary dans votre organisation](/fr/manage-in-your-organization/)).

## Approuver depuis votre téléphone {#approve-from-your-phone}

Vous pouvez autoriser une utilisation depuis votre iPhone ou votre iPad quand vous êtes loin de votre ordinateur.

1. Dans Réglages → **Appareils**, activez **Approuve l’utilisation des secrets** sur la ligne de votre téléphone.
2. Ouvrez Infinitary sur le téléphone, qui affiche alors son code.
3. Choisissez **Comparer les codes**, et vérifiez que le code de la carte sur votre ordinateur correspond à celui des Réglages du téléphone → **Ce téléphone** → **Approbations des secrets**.
4. Choisissez **Confirmer et autoriser** sur votre ordinateur, qui vous demande de confirmer.

Dès lors, la carte d’une demande sur le téléphone propose **Seulement cette fois** et **Pas maintenant**, ainsi que **Autoriser pour cette tâche** quand la carte le propose.
Chaque autorisation demande Face ID, Touch ID ou le code du téléphone.
Vous pouvez autoriser l’utilisation pour 10 minutes ou de façon permanente et confirmer sur ce Mac ou PC Windows, même si l’ordinateur de votre second n’a pas d’écran.
Un Mac qui contrôle votre second depuis ailleurs peut aussi approuver des utilisations, configuré de la même façon depuis sa ligne.
Un PC Windows le peut aussi, avec Windows Hello pour chaque autorisation.
Si Windows Hello n’est pas configuré sur ce PC, sa ligne indique de le configurer d’abord là-bas ; votre mot de passe Windows n’approuve jamais à sa place.

Pour arrêter, désactivez l’interrupteur, ou choisissez **Arrêter les approbations** sous **Appareils qui approuvent** dans **Accès, historique et récupération**.

## Importer des secrets d’un autre outil {#move-secrets-from-another-tool}

Si vous gardez des secrets dans un autre outil, comme Automic Vault, un fichier .env ou le Trousseau de votre Mac, un équipier peut les importer dans Secrets sans voir aucune valeur.

1. Choisissez **Importer d’un autre outil** dans Réglages → Secrets, ou **Importer des secrets d’un autre outil** dans la recherche de commandes.
2. Votre zone de message commence la demande à votre second ; nommez l’outil et envoyez.
3. L’équipier affiche une carte, comme « Importer 3 secrets depuis Automic Vault ? », qui nomme la commande qu’il exécute ou le fichier qu’il lit, et pourquoi.
4. Cochez chaque secret à garder, puis choisissez **Importer dans Secrets**, ou **Ne pas importer**.

Infinitary exécute la commande ou lit le fichier lui-même, et ne garde que ce que vous cochez.
Pour un fichier comme un fichier .env, **Le lire** liste d’abord les noms qu’il contient.
L’équipier reçoit des noms, jamais une valeur, et la copie dans l’autre outil reste telle quelle.
Vous pouvez les choisir dans la fenêtre d’Infinitary sur l’ordinateur où vit votre second, ou sur la carte de votre iPhone ou iPad.
Quand la commande a besoin d’une clé que Secrets conserve, comme la clé de déverrouillage de votre coffre, **Importer dans Secrets** vous demande de confirmer là où vous le choisissez, comme une autorisation : un téléphone, un Mac ou un PC Windows doit d’abord avoir **Approuve l’utilisation des secrets** activé.

Si l’outil se trouve sur un autre de vos ordinateurs qui exécutent du travail, nommez cet ordinateur dans votre demande, et un équipier qui y travaille importe les secrets depuis celui-ci.
La carte s’affiche toujours sur l’ordinateur où vit votre second, avec une ligne **Sur l’ordinateur** qui nomme l’ordinateur où la commande s’exécute.
Quand vous choisissez **Importer dans Secrets**, cet ordinateur exécute la commande et n’envoie que les secrets que vous avez cochés, une seule fois, par la connexion entre vos ordinateurs.
**Le lire** envoie une fois chaque valeur que contient le fichier, pour que la carte puisse lister leurs noms, et Secrets ne garde toujours que ce que vous cochez.
Quand cette commande a besoin d’une clé que Secrets conserve, vous confirmez de la même façon, et Infinitary envoie la clé à cet ordinateur pour cette seule exécution.

## Importer une clé depuis un site web {#move-a-key-from-a-website}

Quand vous créez une nouvelle clé sur un site dans le navigateur d’une tâche, l’équipier voit que la page montre une clé, jamais la clé elle-même.
Il peut afficher une carte qui importe la clé dans Secrets, et vous ne copiez rien.

1. Lisez la carte : elle nomme le site, la page, les mots à côté de la clé, le nom sous lequel la garder, et pourquoi.
2. Choisissez **Importer dans Secrets**, ou **Ne pas importer**.

Quand vous choisissez, Infinitary relit la clé sur la page, et ne garde rien si la page a changé.
L’équipier reçoit le nom de la clé, jamais la clé.
Un texte saisi dans une page, comme un numéro de carte, un code ou un mot de passe, n’est jamais importé ainsi.
Quand un site ne donne sa clé que par son propre bouton Copier ou dans une zone de texte, l’équipier vous demande sur une carte de la coller dans Secrets.

## Les clés de vos intégrations {#keys-for-your-integrations}

Quand vous vous connectez à Google, GitHub, GitLab, Bitbucket ou à un serveur MCP, ou ajoutez un serveur MCP avec des clés, dans Réglages → **Intégrations**, Infinitary garde ces clés dans Secrets.
Il garde aussi le secret du client Google que vous y configurez.
Secrets les liste avec **Gérer dans Intégrations** à la place de Remplacer et Oublier.
La clé d’un serveur propose aussi **Copier la valeur** ; l’entrée d’une connexion ne le propose pas.
Infinitary les utilise sans demander, car vous connecter, ou ajouter le serveur avec ses clés, valait votre accord.
Votre équipage ne peut ni les voir ni demander à les utiliser.
Déconnectez-vous, ou retirez le serveur, dans Intégrations pour les oublier.
Voir [Intégrations](/fr/integrations/).

## Historique d’utilisation et sauvegardes {#use-history-and-backups}

**Historique d’utilisation** liste chaque utilisation : quels secrets, la raison, le programme, comment elle a été autorisée et comment elle s’est terminée, jamais une valeur.
Quand l’exécution d’un membre d’équipage échoue pour une raison qu’Infinitary sait reconnaître, comme un fichier dont elle a besoin et que sa copie a laissé de côté, la ligne indique aussi cette raison, jamais la sortie de l’exécution.
Les utilisations que l’app fait d’elle-même avec une clé ou une connexion que vous lui avez donnée, comme **Recherche web** ou un modèle de décision, affichent les dix plus récentes une par une et comptent les plus anciennes sur une ligne par jour, avec leur issue.
Il reste jusqu’à ce que vous le supprimiez, avec **Exporter l’historique** et **Supprimer l’historique**.

**Sauvegarde et restauration** propose **Enregistrer une sauvegarde chiffrée**, qui enregistre une copie chiffrée et une clé de récupération séparée.
Conservez-les à l’écart l’une de l’autre : quiconque a les deux peut lire les valeurs enregistrées, et il n’existe aucune réinitialisation de la clé.
Sur un Mac ou un PC Windows configuré pour approuver, choisissez les deux fichiers et confirmez sur cet ordinateur. La sauvegarde reste là où vous l’enregistrez.
**Restaurer depuis une sauvegarde** remplace vos valeurs stockées, et efface les décisions enregistrées, Toujours autorisée, les approbations des appareils et les accès temporaires.

## Quand votre ordinateur ne peut pas confirmer que c’est vous {#when-your-computer-cannot-confirm-you}

Certains ordinateurs n’ont aucun moyen de confirmer que c’est vous, comme un ordinateur Linux qui exécute l’AppImage, ou un PC Windows sans Windows Hello dont le compte n’a pas de mot de passe.
Là, Secrets garde toujours les connexions d’**Intégrations**, mais aucune nouvelle utilisation par votre équipage ne peut être autorisée.
Un avis en haut de la section Secrets le dit, et comment changer cela, par exemple en installant le paquet .deb, .rpm ou Arch.
Sur un ordinateur Linux avec le paquet .deb, .rpm ou Arch qui n’a pas de bureau sur son propre écran, ou auquel vous accédez par un bureau à distance ou SSH, l’avis indique plutôt de configurer un appareil qui approuve l’utilisation des secrets, comme décrit ci-dessous.
Sur un tel PC Windows, l’avis indique de définir un mot de passe dans Paramètres Windows, sous Comptes → Options de connexion, où vous pouvez aussi configurer Windows Hello.
Après chaque démarrage d’Infinitary, il apparaît dès que vous cliquez sur OK dans Sécurité Windows sans saisir de mot de passe.
**Ajouter un secret** et **Importer d’un autre outil** sont désactivés, tout comme **Approuve l’utilisation des secrets** dans Réglages → **Appareils** sur cet ordinateur, **Retirer** dans **Décisions enregistrées** et **Arrêter les approbations**.
Une utilisation couverte par une décision enregistrée, ou dont tous les secrets sont sur Toujours autorisée, s’exécute toujours.
Si un téléphone, un Mac ou un PC Windows approuve déjà l’utilisation des secrets, la section le nomme, tout comme chaque utilisation en attente : autorisez chaque utilisation depuis celui-ci, une fois ou pour sa tâche, et **Ajouter un secret** et **Importer d’un autre outil** restent activés.
Sur un Mac ou un PC Windows configuré pour approuver, vous pouvez aussi choisir **Toujours autoriser** ou **Autoriser pendant 10 minutes** si la carte le propose, ou activer ou désactiver **Toujours autorisée** pour une clé.
Si une fenêtre liée d’un Mac ou d’un PC Windows peut déjà approuver, Retirer et Arrêter les approbations sont de nouveau disponibles dans les réglages Secrets du second.
Répondez à la question, puis ouvrez Secrets sur l’ordinateur nommé et confirmez avec son Touch ID, son mot de passe ou Windows Hello.

Pour le premier appareil, utilisez un ordinateur qui contrôle votre second et peut confirmer votre identité. Pour en ajouter un autre, utilisez un Mac ou un PC Windows qui contrôle votre second et peut déjà approuver les utilisations. Si aucun n’est configuré et que l’ordinateur de votre second ne peut pas confirmer votre identité, vous pouvez confirmer sur tout Mac ou PC Windows qui le contrôle.

1. Dans Réglages → **Appareils** sur cet ordinateur, activez **Approuve l’utilisation des secrets** sur la ligne du téléphone, du Mac ou du PC Windows qui doit approuver.
2. Quand la carte apparaît, vérifiez que son code correspond à celui qu’affiche cet appareil.
3. Choisissez **Confirmer et autoriser** sur la carte, sur l’ordinateur que vous utilisez, qui demande son propre Touch ID, Windows Hello ou mot de passe.

**Activité** nomme ensuite l’ordinateur qui l’a confirmé.

## Quand Secrets ne peut pas s’ouvrir {#when-secrets-cannot-open}

Si Secrets reste verrouillé au démarrage de votre second sous Linux, une carte apparaît dans chaque fenêtre.
Tant que vous ne les déverrouillez pas, l’équipage ne peut pas utiliser les secrets enregistrés, les connexions des Intégrations ni les clés Google et MCP.
Avec GNOME Keyring, saisissez le mot de passe du trousseau sur la carte, même depuis un autre ordinateur.
Avec KWallet ou KeePassXC, déverrouillez le stockage sur l’ordinateur Linux lui-même.
La carte disparaît de toutes les fenêtres dès que Secrets s’ouvre.

Si le TPM change ou est effacé, choisissez **Récupérer les secrets** sur la carte ou dans Réglages → Secrets, puis saisissez votre mot de passe GNOME Keyring.
Infinitary verrouille le trousseau pour vérifier votre mot de passe.
En cas d’erreur, il reste verrouillé.
La récupération conserve les valeurs mais réinitialise les autorisations enregistrées, « Toujours autorisée » et les appareils d’approbation.
Si vous avez oublié le mot de passe, utilisez KWallet ou KeePassXC ou n’avez pas de copie exploitable, restaurez une sauvegarde ou choisissez **Recommencer** dans Réglages → Secrets. L’ordinateur doit confirmer votre identité. Recommencer efface les valeurs. Si votre ordinateur utilise un trousseau, Infinitary y enregistre une nouvelle copie de récupération. Si celui-ci est verrouillé, Infinitary enregistre la copie à la prochaine lecture des secrets avec le trousseau déverrouillé.

Si le TPM ouvre les secrets mais que le trousseau empêche leur remplacement, choisissez **Déverrouiller**, puis réessayez. Après une panne du TPM sur un ordinateur qui exécute du travail, reconnectez-vous sur cet ordinateur à votre hébergeur de code.

Si le stockage de secrets de votre ordinateur est verrouillé, Secrets affiche **Stockage verrouillé**, avec **Déverrouiller ou revérifier**.
Les demandes attendent jusqu’à son ouverture.

Si Secrets n’a pas pu confirmer qu’un enregistrement a été gardé, il s’arrête jusqu’à ce que vous redémarriez Infinitary : les Réglages vous demandent de redémarrer et ne proposent pas **Déverrouiller ou revérifier**, car déverrouiller ne le rétablit pas.
Après le redémarrage, Secrets garde l’enregistrement seulement si votre stockage de secrets l’a accepté.

Sous Linux, si le stockage des secrets n'a pas encore de trousseau, Secrets affiche **Aucun trousseau**, avec **Configurer le trousseau** : votre système demande, sur l'ordinateur Linux lui-même, le mot de passe du nouveau trousseau ; choisissez votre mot de passe de session pour que le trousseau s'ouvre à chaque connexion.
Si ni le stockage des secrets ni le TPM ne sont disponibles, Secrets affiche **Aucun stockage des secrets** : installez GNOME Keyring, ou activez le stockage des secrets dans KWallet ou KeePassXC, puis appuyez sur **Vérifier à nouveau**.
Une carte qui vous demande d'ajouter un secret affiche la même étape à la place de **Enregistrer le secret**.

Si votre second vit sur un ordinateur Linux sans écran, l'invite du stockage des secrets n'a nulle part où s'afficher.
Si ce stockage est GNOME Keyring, ouvrez **Réglages**, puis **Secrets** sur l'ordinateur depuis lequel vous contrôlez votre second : **Configurer le trousseau** demande deux fois un nouveau mot de passe de trousseau, et **Déverrouiller** demande le mot de passe du trousseau.
Le mot de passe va une seule fois à l'ordinateur sans écran et n'est conservé nulle part.
Avec un autre stockage des secrets, Secrets indique que seul l'écran de cet ordinateur l'ouvre.

Si Infinitary ne peut plus lire ce qu’il a gardé, Secrets affiche **Récupération nécessaire** et n’autorise aucune utilisation.
**Options de récupération** ouvre **Sauvegarde et restauration**, pour restaurer depuis une sauvegarde.
**Tout recommencer** efface vos secrets stockés, vos décisions enregistrées, vos approbations des appareils et vos accès temporaires, et ne peut pas être annulé.
Vous pouvez confirmer **Restaurer depuis une sauvegarde** ou **Tout recommencer** sur un Mac ou un PC Windows configuré pour approuver si votre second peut encore vérifier son approbation. Sans cet enregistrement, vous devez confirmer sur l’ordinateur de votre second.

## Sites connectés {#signed-in-sites}

Le pied de Secrets liste les **Sites connectés** : les sites auxquels vous vous êtes connecté dans le navigateur d’une tâche.
Ils restent dans le profil de navigateur de cet ordinateur, pas dans le stockage protégé.
Sur un ordinateur qui ne conserve aucun secret protégé, Secrets ne contient que cette liste.
Voir [Le navigateur de l’équipage](/fr/the-crews-browser/#signed-in-sites).

## Quand votre second déménage {#when-your-first-mate-moves}

Avant le déplacement, vérifiez si vos Secrets suivent. Lorsque vous appuyez sur **Déplacer maintenant**, confirmez une fois sur l’ordinateur que vous utilisez.
Il peut s’agir de l’ordinateur que quitte votre second ou d’un Mac ou PC Windows configuré pour approuver l’utilisation des secrets. Utilisez Touch ID ou votre mot de passe sur Mac, Windows Hello sur Windows ou votre mot de passe sur l’ordinateur Linux que quitte votre second.
Même depuis une autre fenêtre sans droit d’approbation, vous pouvez déplacer votre second. Vos Secrets restent sur place, sauf si le nouvel ordinateur les conserve déjà avec sa copie.
Après confirmation, vos secrets passent scellés pour que seul le nouvel ordinateur puisse les ouvrir.
Si le trousseau de cet ordinateur est verrouillé quand votre second y démarre, une carte là-bas vous demande de le déverrouiller et d’appuyer sur **Réessayer**.
Vos appareils qui approuvent suivent aussi, et un Mac que votre second quitte en devient un.
Les décisions enregistrées repartent de zéro sur le nouvel ordinateur, et chaque secret demande de nouveau jusqu’à ce que vous le régliez sur Toujours autorisée là-bas.
Si vous ne confirmez pas, votre second reste où il est.
Un ordinateur plus ancien, ou qui ne peut pas les garder, n’en reçoit aucun : vos secrets restent alors sur l’ordinateur que votre second quitte, et vous les ajoutez de nouveau sur le nouveau.

Un ordinateur qui [garde une copie de votre second](/fr/your-other-computers/#keep-a-copy-on-another-computer) peut aussi garder vos secrets.
Choisissez **Y garder les Secrets** dans sa liste **Prêt à prendre le relais** dans Réglages → **Appareils**, puis confirmez sur cet ordinateur lui-même.
Si votre second déménage ensuite là-bas, ou [démarre depuis cette copie](/fr/your-other-computers/#take-over), il emporte les valeurs.
Si cet ordinateur garde déjà ses propres secrets, une carte sur place demande quel ensemble utiliser.
Il n’emporte ni les décisions enregistrées ni les appareils qui approuvent, donc chaque utilisation vous redemande et chaque téléphone est configuré de nouveau.

Voir aussi [Vos autres ordinateurs](/fr/your-other-computers/#move-your-first-mate) et [Ce qui quitte votre ordinateur](/fr/what-leaves-your-computer/#secrets).
