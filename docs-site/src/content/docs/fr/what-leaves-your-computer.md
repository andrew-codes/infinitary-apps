---
title: Ce qui quitte votre ordinateur
description: Ce qu’envoie Infinitary, où cela va, et le seul interrupteur qui nous envoie quoi que ce soit.
---

Infinitary s’exécute sur votre ordinateur, avec les abonnements que vous avez déjà.
Il n’a besoin d’aucun compte chez nous, et votre travail ne passe pas par nous.
Cette page liste ce qu’envoie l’app, et où.

## Votre travail va au fournisseur que vous avez choisi {#your-work-goes-to-the-provider-you-chose}

Votre second et votre équipage réfléchissent avec les abonnements d’IA auxquels vous vous êtes connecté.
Vos messages, et ce qu’un équipier lit de votre projet pour faire sa tâche, vont à ce fournisseur par votre abonnement.
Avec Claude, Infinitary utilise le Claude Code que vous avez installé, connecté à votre propre compte.
Avec un fournisseur personnalisé, cela va à l’adresse que vous avez saisie.
Avec Amazon Bedrock envoyé via l’adresse de votre organisation, cela va à cette adresse au lieu d’AWS.

Vos connexions restent sur votre ordinateur.

## Les recherches web de votre équipage {#web-searches-your-crew-makes}

Quand un équipier cherche sur le web, les mots qu’il cherche partent vers une source que vous autorisez sous **Recherche web** dans Réglages → **Intelligence**, et avec eux votre clé d’API quand cette source est un service que vous avez ajouté.
Une recherche avec Codex ou Claude va à OpenAI ou Anthropic par votre forfait.
Une recherche avec **Exa Free** va à Exa, sans compte et sans rien de vous que les mots ; Exa peut les conserver.
Une recherche avec un service que vous avez ajouté, **Brave Search** ou **Exa**, va à ce service avec la clé d’API que vous lui avez donnée, et est facturée sur cette clé.
Désactivez une source et aucune recherche n’y va.
Voir [Recherche web](/fr/subscriptions-and-quota/#web-search).

## Les images que crée votre équipage {#pictures-your-crew-makes}

Quand un équipier crée une image, sa consigne et les images de référence qu’il nomme partent vers OpenAI grâce à votre forfait Codex ou vers xAI grâce à votre abonnement Grok, et l’image revient.
Rien d’autre de votre projet ne les accompagne.
Désactivez **Génération d’images** dans Réglages → **Intelligence** et rien ne part.
Voir [Génération d’images](/fr/subscriptions-and-quota/#image-generation).

## Les vidéos que crée votre équipage {#videos-your-crew-makes}

Quand un équipier crée une vidéo, sa consigne et l’image de départ qu’il nomme, s’il y en a une, partent vers xAI grâce à votre abonnement Grok, et la vidéo revient.
Rien d’autre de votre projet ne les accompagne.
Désactivez **Génération de vidéos** dans Réglages → **Intelligence** et rien ne part.
Voir [Génération de vidéos](/fr/subscriptions-and-quota/#video-generation).

## Vos projets vont là où ils sont hébergés {#your-projects-go-where-they-live}

Un équipier travaille dans une copie de travail de votre projet sur votre ordinateur.
Quand une tâche est proposée sous forme de demande de tirage, sa branche est envoyée là où votre projet est hébergé, comme GitHub, GitLab ou Bitbucket, et la demande de tirage y est ouverte.
Un projet gardé uniquement sur l’ordinateur où vit votre second y reste.

Quand un équipier prépare une copie de travail ou fait sa tâche, il peut récupérer ce dont votre projet a besoin, comme vous le feriez à la main.

## Vos autres ordinateurs et votre téléphone {#your-other-computers-and-your-phone}

Les ordinateurs et téléphones que vous ajoutez communiquent avec l’ordinateur où vit votre second.
Réglages → **Appareils** indique comment ils le trouvent.
**Par Internet** indique « Jamais. Infinitary n’ouvre pas cet ordinateur à Internet. »

Quand vous activez les notifications dans un navigateur associé, votre ordinateur envoie le titre et les premiers mots de chaque nouvelle carte au service de notifications de ce navigateur, exploité par Google, Mozilla, Microsoft ou Apple.
Elles sont chiffrées de bout en bout, donc seul ce navigateur peut les lire : le service sait qu’une notification est arrivée, mais jamais ce qu’elle dit.

Une connexion que vous saisissez pour un autre ordinateur va une fois à cet ordinateur.
L’ordinateur où vit votre second n’en garde aucune copie.
Voir [Vos autres ordinateurs](/fr/your-other-computers/).

## Une carte que vous partagez sous forme de lien {#a-card-you-share-as-a-link}

Quand vous appuyez sur **Créer le lien** ou **Mettre à jour le lien** dans le panneau de partage d’une carte, cette carte part vers notre service de partage, scellée sur votre ordinateur avec une clé qui fait partie du lien, si bien que nous ne pouvons pas la lire.
Elle ne contient que ce que le panneau vous a montré : ce que vous avez masqué reste masqué, et le fil, la tâche et les fichiers joints restent sur votre ordinateur.
Les votes et les notes laissés sur la page sont scellés de la même façon, et votre ordinateur les relit pour les afficher sur la carte.
L’exception est l’image et le titre que le panneau montre sous **Aperçu dans les publications et les discussions** : toute personne qui voit le lien les voit, et notre service de partage peut les lire pendant qu’il répond à une demande du lien.
**Mettre fin au lien** supprime le tout.
Voir [Partager une carte sous forme de lien](/fr/share-a-card/).

Le menu **⋯** d’une carte peut aussi demander à notre service de partage s’il accepte des liens de cartes, sans rien transporter de la carte.
Il ne le demande jamais tant que la règle `disableCardSharing` d’un administrateur est active ; voir [Gérer Infinitary dans votre organisation](/fr/manage-in-your-organization/).

## Les intégrations que vous connectez {#integrations-you-connect}

Une intégration que vous connectez dans Réglages → **Intégrations**, comme Google, est atteinte avec sa propre connexion, qui reste sur l’ordinateur où vous vous êtes connecté.
Votre second et votre équipage ne la lisent qu’une fois que vous l’avez connectée.
Voir [Intégrations](/fr/integrations/).

## Les modèles de décision que vous activez {#decision-models-you-turn-on}

Dans Réglages → **Intelligence** → **Décisions**, un modèle que vous activez vous-même peut répondre aux questions de décision d’Infinitary, comme Jev de TypeSafe ou Gemini Decision 1 de Google.
Chacun est désactivé tant que vous n’avez pas collé votre propre clé et accepté son écran d’approbation.
Une question peut inclure les détails des tâches, vos réponses, la conversation autour et du code.
Elle part de votre ordinateur vers le service du fabricant avec votre clé : Jev vers TypeSafe, et Gemini Decision 1 vers l’API Gemini de Google, à `generativelanguage.googleapis.com`.
La clé reste sur votre ordinateur, dans [Secrets](/fr/secrets/), et ni votre second ni votre équipage ne la reçoit.
Infinitary l’envoie seulement au service de ce modèle, avec chaque question, sans vous demander : activer le modèle avec votre clé valait consentement.
Avec une clé Google AI Studio de l’offre gratuite, Google peut utiliser ce qui est envoyé pour améliorer ses produits, et des personnes peuvent le lire.
Les conditions de Google pour une clé payante sont différentes.
Si le modèle ne peut pas répondre, vos propres modèles répondent à sa place.
Désactivez-le ou retirez-le au même endroit.

## Les rapports d’utilisation de votre entreprise {#your-companys-usage-reporting}

Si votre fichier de réglages Claude Code ou votre shell configure des rapports d’utilisation pour votre entreprise, comme le décrit le guide de Claude Code, Infinitary envoie au même endroit l’utilisation de tout le travail fait ici.
Le travail de Claude part sous la forme des relevés que Claude Code lui-même y enverrait.
Le travail de tout autre modèle part sous les mêmes noms, avec son modèle, son fournisseur, son niveau de raisonnement, ses tokens, son coût estimé, le fait que votre second ou un membre d’équipage l’a fait, le type de travail, le `session.id` et le `prompt.id` qui regroupent les requêtes d’un tour et l’adresse e-mail de votre connexion Claude Code, jamais vos mots, les titres des tâches ni les noms des projets.
Pour le modèle d’une API personnalisée, le fournisseur est celui saisi dans **Nom du fournisseur** sous **Nom et prix**, sinon `anthropic` ou `openai`, selon le protocole d’API.
Réglages → **Utilisation** indique où il va.
Si cet endroit continue de refuser l’utilisation de votre équipage, ou s’il est impossible de le joindre, cette ligne le dit à la place.
Une configuration que l’administrateur de votre entreprise gère pour tout l’ordinateur atteint Claude Code directement, comme avant, et Infinitary y envoie aussi le travail de tout autre modèle, de la même façon.
C’est vrai quelle que soit la façon dont la configuration envoie son utilisation : par HTTP, en JSON ou en protobuf, ou par gRPC.
Infinitary envoie aussi à cette configuration chaque étape échouée du travail de votre second et de votre équipage, chaque tâche qui se termine en échec et chaque arrêt inattendu d’une partie de l’app, avec la tâche, le modèle, le type d’échec, ainsi que le nom et le compte de l’ordinateur.
Les mots de l’erreur eux-mêmes ne partent que si cette configuration envoie le détail des outils, clés masquées.
Il envoie aussi à cette configuration chaque page que le navigateur de votre équipage ouvre ou se voit refuser, chaque fichier qu’il télécharge avec sa taille et son empreinte SHA-256, et chaque appel d’intégration avec ce qui l’a autorisé, jamais pendant que vous avez vous-même la main sur le navigateur.
L’adresse complète d’une page, le nom d’un fichier téléchargé et le détail d’un appel ne partent que si cette configuration envoie le détail des outils, clés masquées ; sinon, seuls le site et les noms partent.
Il envoie aussi chaque commande shell que votre second ou votre équipage demande, avec la façon dont elle s’est terminée, comme Claude Code envoie les siennes ; la commande complète et le dossier où elle a tourné ne partent que si cette configuration envoie le détail des outils, clés masquées, et sinon seul le nom du programme part.
Toutes les quelques minutes, il envoie aussi que l’app tourne, avec le nom et le compte de l’ordinateur, sa version et ce que la politique de votre organisation désactive.
Si cet endroit est injoignable, Infinitary garde sur l’ordinateur ce qu’il enverrait jusqu’à 7 jours, et Réglages → **Utilisation** le précise.
Réglages → **Général** nomme cet endroit sous **Défini par votre organisation**, et chacun de vos autres ordinateurs envoie ses propres erreurs à la configuration gérée sur lui.

## Vos propres rapports d’utilisation {#your-own-usage-reporting}

Une connexion de rapports que vous ajoutez dans Réglages → **Intelligence** envoie l’utilisation de votre équipage à l’outil de supervision ou de traçage que vous indiquez, comme Grafana, Datadog ou Langfuse, dès que vous l’enregistrez.
Elle envoie les mêmes enregistrements : durées, modèles, jetons et coût estimé, si le travail vient de votre second ou d’un membre d’équipage et le type de travail, jamais les titres de tâches ou les noms de projets.
Quand **Quel outil la lit** vaut **Un outil qui lit les rapports de Claude Code lui-même**, chaque requête porte aussi son niveau de raisonnement ainsi que le `session.id` et le `prompt.id` qui regroupent les requêtes d’un tour.
Chaque enregistrement porte aussi l’adresse e-mail de votre connexion à Claude Code, si l’ordinateur où vit votre second en a une, pour que l’outil compte votre travail par personne.
Vos mots ne partent que si vous activez **Envoyer aussi les prompts et les réponses** : les prompts que reçoit votre équipage, ses réponses et ce qu’il donne à ses outils, les clés et mots de passe qu’Infinitary reconnaît étant d’abord masqués.
La configuration de rapports d’une entreprise ne reçoit jamais vos mots.
Elle envoie toutes les dix minutes, et une dernière fois quand vous quittez.
Elle envoie en OTLP/HTTP, ou en OTLP/gRPC si vous le choisissez sous **Protocole**.
Les en-têtes que l’outil demande, comme un jeton, sont gardés dans Secrets et envoyés seulement à cette adresse.
Réglages → **Utilisation** indique où il va, et Retirer l’arrête.
Sur un ordinateur que gère votre organisation, son administrateur peut désactiver cela : la ligne affiche alors **Désactivé** et d’où vient la politique, une connexion enregistrée n’envoie rien, et seul **Retirer** reste proposé.

## L'adresse de stratégie de votre organisation {#your-organizations-policy-address}

Sur un ordinateur que gère votre organisation, son administrateur peut servir la stratégie depuis une adresse à lui.
Infinitary demande alors la stratégie à cette adresse au démarrage, puis aussi souvent que l'administrateur l'a fixé, toutes les heures sauf choix contraire.
La requête contient la version de l'app et rien sur vous, l’ordinateur ou votre travail.
Infinitary n'applique qu'une stratégie signée par une clé que l'administrateur a fixée sur cet ordinateur-là, et garde la dernière appliquée pour qu'elle reste en vigueur tant que l'adresse est injoignable.
Réglages → **Général** indique l'adresse sous **Défini par votre organisation**, avec l'heure de sa dernière réponse.
Les administrateurs la mettent en place comme le décrit [Gérer Infinitary dans votre organisation](/fr/manage-in-your-organization/#serve-the-policy-from-your-own-address).

## Les recherches de mises à jour {#update-checks}

Infinitary recherche une version plus récente toutes les quelques heures, à l’endroit où ses versions sont publiées.
Cette recherche n’envoie aucun de vos contenus et aucun identifiant.
La première recherche de chaque jour, et la première de chaque mois, indique aussi qu’elle est la première, pour qu’Infinitary Labs puisse compter combien d’ordinateurs utilisent Infinitary.
Cela se produit quel que soit l’interrupteur **Diagnostics**, et une copie installée avec Homebrew ne l’envoie pas.
Une nouvelle version n’est téléchargée que lorsque vous choisissez de mettre à jour.
Si ce téléchargement est lent ou s’interrompt, Infinitary peut récupérer le même fichier sur GitHub, qui voit alors l’adresse internet d’où vient la demande, comme n’importe quel site web.
Vous pouvez aussi appuyer vous-même sur **Rechercher les mises à jour**.
Voir [Mettre à jour et supprimer Infinitary](/fr/update-and-remove/).

## Les panneaux et procédures partagés {#shared-panels-and-runbooks}

Infinitary lit une fois par jour la liste publique des panneaux et procédures que les gens partagent, un seul fichier sur GitHub, et la relit quand vous ouvrez **Communauté** dans les Réglages ou demandez d’en ajouter un.
La requête indique la version de la liste déjà reçue, pour qu’une liste inchangée ne soit pas renvoyée.
Elle ne contient ni compte, ni identifiant, ni décompte, et rien sur vous, votre travail ou ce que vous cherchez.
GitHub voit l’adresse internet d’où elle vient, comme n’importe quel site web.
Quand vous ouvrez un élément de la liste ou demandez de l’ajouter, ses fichiers viennent du dépôt public de son auteur sur GitHub.

## La dictée {#dictation}

La dictée transforme votre voix en mots sur votre ordinateur.
La première fois que vous l’utilisez, elle demande avant de télécharger une fois son modèle vocal.
Même si votre second fonctionne sur un autre ordinateur, le son ne quitte pas celui sur lequel vous dictez.
Chaque ordinateur a sa propre touche de dictée, son propre interrupteur et son propre modèle vocal.

## Une carte qui utilise votre caméra ou votre micro {#a-card-that-uses-your-camera-or-microphone}

Ce qu’une carte voit ou entend par une caméra ou un micro que vous avez autorisé reste sur cet ordinateur jusqu’à ce que vous appuyiez sur un élément de la carte.
Cet appui peut en envoyer une petite partie avec votre réponse, comme un score, un mouvement ou un instant de son.
Elle va à votre second ou à l’équipier qui a écrit la carte, et donc au fournisseur avec lequel ils réfléchissent.
Voir [Une carte qui utilise votre caméra ou votre micro](/fr/cards-and-decisions/#a-card-that-uses-your-camera-or-microphone).

## Les appels avec votre second {#calls-with-your-first-mate}

Un appel envoie votre voix pendant que vous parlez.
Pendant un appel que vous avez lancé, ce que vous dites, le titre, le texte et les choix de la carte devant vous, le titre, le titre de tâche et la clé de tâche de chacune de vos cartes ouvertes, ainsi que les réponses parlées de votre second, vont au modèle de voix en direct que vous avez choisi, avec votre propre connexion ou clé : à xAI pour Grok Voice, à Google pour Gemini, à OpenAI pour GPT-Live et GPT-Realtime, à Amazon pour Nova Sonic, ou à OpenRouter, qui les transmet à xAI.
GPT-Live, qui ne fait que parler, ne reçoit pas la liste de vos cartes ouvertes.
Choisir un modèle passe aussi un court appel de test, qui envoie des mots fixes, pas votre voix.
**Écouter**, dans les réglages de la voix, envoie aussi des mots fixes, pas votre voix, et seulement la première fois pour chaque voix et chaque débit.
Rien ne part tant que vous n’avez pas accepté l’écran d’approbation de ce fournisseur dans Réglages → **Intelligence** → **Voix en direct**.
Un appel depuis votre téléphone ou votre tablette envoie votre voix à votre ordinateur par la même connexion que le reste de son travail ([Vos autres ordinateurs et votre téléphone](#your-other-computers-and-your-phone)), et votre ordinateur la transmet ensuite.
Infinitary garde sur votre ordinateur, sous forme de texte, les mots entendus et dits, et ne garde jamais le son.
Dans les versions alpha, il garde aussi pendant une semaine une note des 20 premières secondes de chaque appel, pour comprendre pourquoi un appel commence coupé : le volume de chaque dixième de seconde et le moment où chaque côté a parlé, avec le nombre de mots, mais jamais les mots ni le son.
Une clé Gemini reste sur votre ordinateur, dans [Secrets](/fr/secrets/), et Infinitary ne l’envoie qu’à Google, pour lister ses modèles en direct et ouvrir chaque appel.

## Diagnostics, le seul interrupteur qui nous envoie quelque chose {#diagnostics-the-one-switch-that-sends-to-us}

Réglages → **Général** → **Partage** contient l’interrupteur **Diagnostics**.
C’est le seul interrupteur qui nous envoie quoi que ce soit ; sans lui, seuls nous parviennent la mention « première du jour » et « première du mois » de la recherche de mises à jour ci-dessus, que **Partage** décrit aussi, la question du menu d’une carte pour savoir si les liens de cartes sont ouverts et une carte que vous partagez sous forme de lien (ci-dessus), et un signalement que vous envoyez depuis votre téléphone (ci-dessous).
Il est activé sauf si vous le désactivez, et rien dans l’app n’en dépend.

À votre premier lancement, un avis sous la zone de message indique ce qu’il envoie, avec **Désactiver** et **OK**.
Rien n’est envoyé tant que vous n’avez pas répondu.

Diagnostics envoie des événements d’utilisation anonymes :

- l’ouverture de l’app,
- votre second qui termine ou échoue un tour, avec seulement le type d’échec,
- l’avancement de la première configuration,
- une carte que vous partagez avec **Créer le lien**, sans rien de la carte ni du lien,
- et, depuis un iPhone, un iPad ou un téléphone Android que vous avez ajouté, l’ouverture de l’app, sa configuration, un message envoyé et une carte répondue.

Un téléphone Android envoie aussi le niveau de qualité auquel la scène de l’équipage s’est stabilisée : complet, léger ou sobre.
Chaque événement transporte la version de l’app et un identifiant d’installation aléatoire.
L’identifiant n’est lié à rien qui vous concerne ni à votre ordinateur, et il est remplacé chaque fois que Diagnostics est désactivé puis réactivé.
Aucun texte que vous avez écrit, aucun nom et aucun chemin ne sont envoyés : jamais une conversation, du code ou une carte.
Votre téléphone n’envoie rien lui-même ; votre ordinateur envoie ses événements sous le même interrupteur.

Pour voir exactement ce qui partirait, ouvrez **Ce qui quitterait cet ordinateur** sous **Partage**.
Cela affiche l’identifiant d’installation, ce qui attend d’être envoyé, ce qui a été envoyé, et chaque événement que Diagnostics peut envoyer.
Désactivez **Diagnostics**, et plus rien n’est enregistré ni envoyé.
Sur un ordinateur que gère votre organisation, son administrateur peut désactiver **Diagnostics** : la ligne affiche alors **Désactivé** et d’où vient la politique à la place de l’interrupteur, et rien n’est enregistré ni envoyé.

## Les avis que vous envoyez {#feedback-you-send}

Un avis n’est pas l’un des interrupteurs de **Partage** : vous l’écrivez, le lisez et l’envoyez vous-même.
Quand vous tapez `/feedback`, un équipier rédige un ticket pour le projet public d’Infinitary sur GitHub.
Votre clic sur **Envoyer l’avis** le publie, publiquement, sous votre propre compte GitHub.

- Le ticket contient les mots de l’équipier et quelques faits sur l’app et vos ordinateurs, comme les versions, les systèmes et les types de fournisseur.
- Il laisse de côté vos noms, vos dossiers, vos projets et vos connexions.
  Infinitary refuse un brouillon qui en contient un qu’il connaît, une adresse e-mail ou une clé.
- Avant votre clic, une seule chose part vers GitHub : une recherche de tickets similaires, dont les mots passent le même contrôle.

Voir [Obtenir de l’aide](/fr/get-help/#send-feedback-from-the-app).

## Un panneau ou une procédure que vous partagez {#a-panel-or-runbook-you-share}

C’est vous qui lancez un partage : appuyez sur **Partager** sur un panneau ou une procédure que vous avez créés, ou demandez à votre second.
Une carte montre chaque fichier, la fiche et le compte GitHub, et votre clic sur **Partager publiquement** les publie, lisibles par tous.

- Les fichiers vont dans un dépôt GitHub public à vous, et une pull request les inscrit dans le projet public d’Infinitary.
- Votre compte GitHub reçoit aussi une copie de ce projet, dont GitHub a besoin pour la pull request.
- Infinitary arrête un partage qui contient une clé, un chemin vers votre dossier personnel ou un détail personnel qu’il connaît, sauf si vous dites que ce détail doit être public.
- Avant votre clic, Infinitary ne fait que lire sur GitHub : votre compte, votre dépôt de ce nom et les fiches déjà présentes.

## Un signalement que vous envoyez depuis votre téléphone {#a-report-you-send-from-your-phone}

Sur un iPhone, un iPad ou un téléphone Android, **Signaler** indique à Infinitary Labs qu’un modèle a écrit quelque chose d’offensant ou de nuisible.
Il se trouve dans la barre du haut d’une carte, et dans le menu qu’ouvre un appui long sur une réponse de votre second.
Avant que vous appuyiez sur **Envoyer le signalement**, le panneau énumère exactement ce qui part :

- le motif que vous choisissez : offensant ou haineux, sexuel, violent ou dangereux, ou autre chose,
- s’il s’agissait d’une carte ou d’une réponse, et si c’est votre second ou un équipier qui l’a écrit,
- le type de modèle qui l’a écrit, comme Claude, ou seulement qu’il s’agissait d’une connexion personnalisée,
- le type de votre téléphone et la version de l’app.

Les mots eux-mêmes, votre travail, vos noms et l’identifiant d’installation ne partent jamais.
Votre ordinateur envoie le signalement une seule fois, en privé, sous un identifiant aléatoire créé pour ce seul signalement, quel que soit l’interrupteur **Diagnostics**, puisque vous avez choisi de l’envoyer.
Sur un ordinateur que gère votre organisation, avec Diagnostics désactivé, rien n’est envoyé, et le panneau le dit.
Un signalement envoyé apparaît parmi ce qui a été envoyé, dans **Ce qui quitterait cet ordinateur**.
Pour en dire plus, tapez `/feedback`.

## Secrets {#secrets}

Les valeurs que vous gardez dans Réglages → **Secrets** restent sur l’ordinateur où vit votre second.
Une valeur que vous saisissez dans **Secrets** sur un autre de vos ordinateurs part une fois vers cet ordinateur, chiffrée sur votre propre connexion avec lui, et l’ordinateur où vous l’avez saisie n’en garde aucune copie.
Chaque valeur va directement dans Secrets : Infinitary ne l’affiche plus jamais, et ni le second ni l’équipage ne la reçoivent.
Voir [Secrets](/fr/secrets/).
