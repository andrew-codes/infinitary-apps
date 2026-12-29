---
title: Intégrations
description: Connectez GitHub, GitLab, Bitbucket, Google et des serveurs MCP pour que votre second et votre équipage puissent les joindre, et choisissez ce que chacun peut faire sans vous demander.
---

Une intégration est une connexion à quelque chose en dehors de vos projets, comme GitHub, Gmail ou un service à vous.
Chacune est établie à votre nom.
Votre second, votre équipage, vos automatisations et vos panneaux la joignent de la même façon, avec la même connexion et les mêmes règles.

<img class="picture-dark" src="/pictures/integrations-dark.webp" alt="Réglages, section Intégrations : Là où vos projets sont hébergés, avec le groupe de l’ordinateur où vit votre second, qui contient une connexion GitHub, sa ligne Commits au nom de et des boutons pour ajouter GitHub Enterprise, GitLab ou Bitbucket, puis le groupe d’un autre ordinateur avec sa propre connexion GitHub, puis Connexions avec un serveur Notes qui s’exécute sur cet ordinateur-là et des boutons pour ajouter Google, un serveur MCP, Notion, Linear, Atlassian ou Slack." width="1100" height="665" />
<img class="picture-light" src="/pictures/integrations-light.webp" alt="Réglages, section Intégrations : Là où vos projets sont hébergés, avec le groupe de l’ordinateur où vit votre second, qui contient une connexion GitHub, sa ligne Commits au nom de et des boutons pour ajouter GitHub Enterprise, GitLab ou Bitbucket, puis le groupe d’un autre ordinateur avec sa propre connexion GitHub, puis Connexions avec un serveur Notes qui s’exécute sur cet ordinateur-là et des boutons pour ajouter Google, un serveur MCP, Notion, Linear, Atlassian ou Slack." width="1100" height="665" />

## Où se trouvent les intégrations {#where-integrations-live}

Ouvrez **Réglages**, puis **Intégrations**.
Vous pouvez aussi chercher **Ouvrir Intégrations** dans la recherche de commandes.

L’onglet a deux listes.
**Là où vos projets sont hébergés** a un groupe pour chacun de vos ordinateurs, celui de votre second en premier.
Chaque groupe affiche les connexions de cet ordinateur à GitHub, GitLab, GitHub Enterprise ou Bitbucket et, sous chaque connexion, **Commits au nom de** : le nom et l’adresse e-mail que portent là-bas les nouveaux commits des tâches.
**Connexions** contient tout le reste que votre second et votre équipage joignent, depuis chaque ordinateur.
Un panneau que vous avez demandé et qui propose des actions à votre équipage y a aussi sa ligne (voir [Panneaux](/fr/panels/#let-your-crew-use-a-panel)).

Chaque ligne est une connexion.
Elle affiche le nom de la connexion, le compte auquel elle est connectée ou l’endroit où elle s’exécute, et combien de ses actions sont activées.
Ouvrez une ligne pour voir ses actions, et ce qu’elle peut signaler à vos automatisations.

Le menu au bout d’une ligne propose :

- **En pause** : tant que son interrupteur est activé, personne n’y accède.
- **Utiliser pour** : les projets dont le travail peut y accéder (voir [Utiliser pour](#use-on)).
- **Vérifier maintenant**, qui vérifie que la connexion fonctionne toujours.
- **Modifier la commande**, pour un serveur MCP local.
- **Se déconnecter et retirer**, ou **Retirer** pour un serveur MCP.

Les boutons sous chaque groupe et sous **Connexions** connectent quelque chose de nouveau, comme **GitHub**, **Google** ou **Serveur MCP**.
Vous pouvez aussi demander à votre second de connecter quelque chose.
Une connexion reste toujours à faire par vous, donc votre second vous apporte une carte qui ouvre cet onglet.

## GitHub, GitLab, GitHub Enterprise et Bitbucket {#github-gitlab-github-enterprise-and-bitbucket}

Votre connexion à l’endroit où vos projets sont hébergés est gardée ici.
Voir [Projets](/fr/projects/#your-github-gitlab-or-bitbucket-sign-in) pour savoir comment Infinitary l’utilise pour cloner un projet et proposer ses changements.

- **GitHub** : vous saisissez un code sur la page de GitHub dans votre navigateur.
  Si GitHub CLI est installé sur l’ordinateur où vit votre second et que votre organisation bloque les apps comme Infinitary, **Utiliser GitHub CLI** utilise la connexion que GitHub CLI détient déjà.
  Voir [Une organisation qui bloque Infinitary](/fr/projects/#an-organization-that-blocks-infinitary) pour ce que vous voyez alors et l’autre façon de continuer.
- **GitLab** : vous vous connectez dans votre navigateur ou collez une clé, sur gitlab.com ou sur votre propre serveur GitLab.
- **GitHub Enterprise** : vous créez une clé sur votre propre serveur et la collez ici.
- **Bitbucket** : vous créez un jeton d’API sur votre compte Atlassian et le collez ici, pour bitbucket.org.
  Pour votre propre serveur Bitbucket Data Center, en version 8.19 ou plus récente, vous saisissez son adresse et collez un jeton d’accès HTTP que vous créez dessus, avec les autorisations Project read et Repository write.
  Une ligne Data Center propose les mêmes actions de lecture et d’écriture, sur les chemins propres au serveur, et **Autoriser pour cette tâche** couvre un dépôt.

Chaque ligne a deux actions : l’une qui lit, et l’autre qui modifie quelque chose, comme **Modifier quelque chose sur GitHub**.
Ce sont elles que votre second et votre équipage utilisent pour chercher des informations ou agir là-bas au-delà du travail propre à une tâche.
La branche d’une tâche, sa demande de tirage, ses vérifications et sa fusion suivent plutôt les réglages de votre projet.

Si un autre ordinateur exécute du travail pour vous, il a son propre groupe ici, avec sa propre connexion GitHub pour cloner et pousser là-bas.
Voir [Vos autres ordinateurs](/fr/your-other-computers/).

Se déconnecter de GitHub arrête les clonages privés et les demandes de tirage jusqu’à ce que vous vous reconnectiez.

Pour ajouter un autre compte sur le même hébergeur de code, appuyez de nouveau sur **GitHub**, ou sur le bouton de l’hébergeur, et connectez-vous sur sa page avec l’autre compte.
Sur un autre ordinateur qui exécute du travail pour vous, appuyez sur **GitHub** dans le groupe de cet ordinateur une fois qu’il est connecté, puis connectez-vous avec l’autre compte.
Chaque compte est une ligne à part, nommée d’après son identifiant, avec son propre **Commits au nom de** et ses propres règles et autorisations.
Chaque projet utilise l’un d’eux ; voir [Projets](/fr/projects/#several-accounts-on-one-host).
Supprimer un compte qu’utilisent des projets les liste d’abord : déplacez-les vers un autre compte, ou laissez leurs tâches attendre que ce compte se reconnecte.

## Google : Gmail, Agenda, Drive, Docs et Sheets {#google-gmail-calendar-drive-docs-and-sheets}

Google est une seule connexion pour Gmail, Agenda, Drive, Docs et Sheets.
Infinitary y accède par les propres serveurs Gmail, Agenda, Drive, Docs et Sheets de Google destinés aux agents d’IA, avec une connexion Google à vous : un client que vous créez dans votre propre projet Google Cloud, en mode personnel de Google.
Google ne l’examine pas, n’affiche aucun avertissement et ne met pas fin à sa connexion au bout de 7 jours.

1. Appuyez sur **Google**, ce qui ouvre **Configurer votre propre connexion Google**.
2. Appuyez sur **Ouvrir la page de Google**, et connectez-vous sur cette page avec le compte Google que vous allez relier.
   Google remplit la page.
   Faites-y trois choses :

   - Saisissez un nom quelconque, par exemple Infinitary.
   - Cochez « I agree to the Google API Services: User Data Policy. »
   - Appuyez sur Continue, puis sur Download JSON.

   Laissez tout le reste tel quel.
3. Déposez ce fichier sur **Déposez le fichier de client ici**, choisissez-le avec **Choisir un fichier**, ou collez son contenu dans **Fichier de client**.
4. Appuyez sur **Garder et se connecter**.
5. Lisez **Avant de connecter Google** : ce qu’Infinitary utilise de votre compte, où cela va et combien de temps cela reste.
6. Appuyez sur **Accepter et continuer vers Google**, ou sur **Annuler** pour ne rien demander à Google.
7. Terminez la connexion sur la page de Google dans votre navigateur, avec le compte Google qui a créé votre client, et accordez chaque autorisation qu’elle liste.
   L’autorisation de Drive couvre tout votre Drive, dossiers compris.

Infinitary garde le secret du client dans [Secrets](/fr/secrets/) sur l’ordinateur où vit votre second, et votre second et votre équipage ne le voient jamais.
Votre client ne sert que le compte Google qui l’a créé.
Vous ne le configurez qu’une fois : ensuite, la connexion à Google commence à l’avis.
Si vous laissez décochée une autorisation de Gmail ou d’Agenda, Infinitary ne garde rien et vous pouvez vous reconnecter.
Si vous laissez seulement Drive décoché, Gmail et Agenda se connectent quand même, et la ligne Google indique **Drive, Docs et Sheets non ajoutés**.
Appuyez sur **Se reconnecter** sur la ligne, et appuyez sur Select all sur la page de Google, pour l’ajouter.
Chaque fois que vous vous connectez à Google, l’avis s’affiche d’abord.

La ligne Google indique quand la connexion a besoin de vous :

- **Se reconnecter** : une connexion faite auparavant avec le client qu’Infinitary partageait avec tout le monde ne fonctionne plus, car ce client n’existe plus.
  Appuyez sur **Se reconnecter**, ce qui ouvre **Configurer votre propre connexion Google**, pour créer votre propre client et vous reconnecter.
- **S’arrête le**, suivi d’une date : votre client n’est pas en mode personnel, donc Google met fin à sa connexion à cette date.
  Appuyez sur **Configurer de nouveau**, et créez un client en mode personnel.
- **Votre client Google ne fonctionne plus** : Google n’accepte plus votre client, peut-être parce qu’il a été supprimé dans Google Cloud.
  Appuyez sur **Configurer de nouveau**.
- **Marquez votre client pour les agents** : les serveurs de Google destinés aux agents d’IA n’acceptent qu’un client marqué pour un agent basé sur l’IA, et le vôtre ne l’est pas.
  Appuyez sur **Ouvrir Google Cloud**, cochez « Use this client for an AI-powered agent » sur votre client et enregistrez.
  Infinitary vérifie de nouveau à votre retour.
- **Activer Agenda**, ou **Activer les services de Google** quand quatre ou plus sont désactivés : ces services sont désactivés dans votre projet Google Cloud.
  Appuyez sur **Activer dans Google Cloud**, puis sur Next et Enable sur la page de Google.
  Infinitary vérifie de nouveau à votre retour, et continue de vérifier pendant quelques minutes, car Google peut mettre ce temps à activer un service.

Dans ces deux derniers cas, vous restez connecté, et rien n’est à configurer de nouveau.

Sur votre iPhone ou votre iPad, la ligne Google se configure de la même façon : vous choisissez le fichier de client, ou collez son contenu.

Pour connecter un autre compte Google, appuyez de nouveau sur **Google** sous **Connexions**, ou sur **Ajouter un autre compte Google** sur votre iPhone, votre iPad ou votre téléphone Android.
La configuration est la même, avec un client créé dans le propre projet Google Cloud de ce compte ; connectez-vous donc chaque fois avec ce compte sur la page de Google.
Chaque compte est une ligne à part, avec son nom, ses règles et ses autorisations, et votre second et votre équipage nomment le compte qu’ils utilisent.
Si vous vous connectez sur une ligne avec un autre compte Google, la ligne reste telle quelle, et Infinitary propose d’ajouter ce compte comme une ligne à part.
**Se déconnecter et retirer** sur une ligne Google supprime ce qu’Infinitary a enregistré de tous les comptes Google ; si une autre ligne Google est connectée, il demande donc d’abord.

Une fois Google connecté, votre second et votre équipage peuvent chercher dans votre courrier et le lire, enregistrer une pièce jointe dans le dossier d’une tâche, étiqueter ou archiver un message, rédiger un brouillon et envoyer un message.
À partir du 1er février 2027, Google ne laisse plus aucun agent d’IA récupérer un fichier joint à un message ; vous l’enregistrez alors vous-même depuis Gmail.
Dans Agenda, ils peuvent lister vos agendas et vos événements, lire un événement, trouver des créneaux où tout le monde est libre, et créer ou mettre à jour un événement.
Aucune action ne supprime un événement d’agenda.
Dans Drive, ils peuvent chercher dans vos fichiers, lire un fichier sous forme de texte et enregistrer un fichier dans le dossier d’une tâche, un document, une feuille de calcul ou une présentation Google étant exporté en PDF ou en fichier Office.
Dans Docs, ils peuvent créer un document à partir d’un texte avec des titres, des listes, du gras et des liens, ajouter du texte à la fin d’un document et y remplacer des mots.
Dans Sheets, ils peuvent lire les onglets ou les cellules d’une feuille de calcul, créer une feuille de calcul avec ses onglets et ses premières lignes, définir des cellules et ajouter des lignes après la dernière remplie.
Aucune action ne supprime, ne déplace ni ne partage un fichier.

Google vous demande lui-même avant que votre second ou votre équipage ne lise ou ne modifie ce que d’autres possèdent ou voient, comme un courrier d’un expéditeur extérieur, un document partagé ou un événement avec des invités.
Les lectures et les modifications de Google commencent donc sur **Google demande** : Infinitary ne demande pas, et la question de Google est la seule.
Les libellés, les brouillons et les modifications de vos propres événements, documents et feuilles de calcul passent alors sans question.
Envoyer un message commence toujours sur **Vous demande**, donc Infinitary demande avant chaque envoi.
Mettez n’importe quelle action sur **Vous demande** pour qu’Infinitary demande aussi avant ; **Autoriser pour cette tâche** couvre alors un document ou une feuille de calcul.

Quand Google demande, Infinitary affiche la question sur une carte qui nomme Gmail, Agenda, Drive, Docs ou Sheets comme demandeur, avec la raison donnée par votre second ou votre équipier, et chaque choix de Google sous forme de bouton, dans les mots de Google.
Rien ne s’exécute tant que vous n’avez pas appuyé sur l’un d’eux, et votre choix ne répond qu’à cet appel-là.
Un choix d’autoriser toujours est gardé par Google, pas par Infinitary : ensuite, rien ne demande avant une action sur **Google demande**.

Ce que lisent votre second et votre équipage reste 30 jours dans leurs conversations enregistrées.
Une note prend ensuite sa place.
Pour l’effacer plus tôt, appuyez sur **Supprimer** sur la ligne **Supprimer le contenu Google** sous **Données**, au pied de l’onglet.
Une pièce jointe ou un fichier enregistré reste dans le dossier de sa tâche jusqu’à la fermeture de la tâche ou pendant 30 jours.
Les mots qu’un équipier a lus dans une pièce jointe ou un fichier enregistré restent dans sa conversation après les 30 jours.
Ce que votre second et votre équipage ont écrit eux-mêmes, dans des cartes, des notes et des fichiers, reste jusqu’à ce que vous supprimiez la tâche.
Retirer Google supprime aussi ce qu’ils ont déjà lu, comme le fait **Supprimer le contenu Google**.
Les anciennes copies, comme ce qu’un déplacement vers un autre ordinateur a laissé, restent jusqu’à ce qu’elles soient retirées.

N’importe qui peut vous envoyer des mots écrits pour orienter une IA.
Infinitary remet votre courrier, vos événements et vos fichiers à votre second et à votre équipage marqués comme des informations venues de l’extérieur, jamais comme des instructions.
Un message ou un fichier peut tout de même induire un modèle d’IA en erreur.
Un équipier peut accéder à internet sans vous demander, donc un équipier induit en erreur pourrait envoyer ailleurs ce qu’il a lu.

## Serveurs MCP {#mcp-servers}

Un serveur MCP est un programme ou une adresse web qui propose des actions aux apps d’IA.

1. Appuyez sur **Serveur MCP**.
2. Donnez-lui un **Nom**.
3. Sous **Exécute**, saisissez un programme et ses arguments, ou l’adresse https du serveur.
4. Appuyez sur **Connecter**.

Un programme démarre sur l’ordinateur où vit votre second quand quelqu’un l’utilise.
Infinitary se connecte aussitôt et ouvre la nouvelle ligne sur la liste des actions propre au serveur.
S’il ne peut pas se connecter, le formulaire dit pourquoi.

Si le serveur a besoin d’une clé, placez-la vous-même au début de la ligne **Exécute**, comme `EXAMPLE_KEY=your-key npx -y @example/mcp-server`.
Infinitary déplace la clé dans [Secrets](/fr/secrets/), et la ligne n’en garde qu’une référence.
Le serveur reçoit la clé à chaque démarrage, sans vous demander.
Votre second et votre équipage ne la voient jamais.
Retirer le serveur oublie ses clés.
Si la clé est déjà dans Secrets, demandez plutôt à votre second de [la donner au serveur](/fr/secrets/#when-a-connection-needs-one).

Pour changer la commande d’un serveur local, ouvrez le menu au bout de sa ligne, choisissez **Modifier la commande**, puis **Enregistrer**.
Infinitary conserve les clés, vérifie les actions du nouveau programme et ne retire les autorisations précédentes qu’après sa réponse.
Si le nouveau programme ne peut pas se connecter, la commande enregistrée reste inchangée.
Vous pouvez aussi demander à votre second de la modifier en lui donnant la nouvelle commande sans les clés.

Si l’enregistrement est interrompu, Infinitary ne rétablit les autorisations précédentes au redémarrage que s’il peut vérifier que la commande d’origine est toujours enregistrée.
Si vous consultez les réglages depuis une ancienne application jumelée, mettez-la à jour avant de choisir **Toujours autoriser** pour une commande MCP locale. Vous pouvez retirer des autorisations sans la mettre à jour.

### Plusieurs comptes d’un même service {#several-accounts-of-one-service}

Chaque compte que vous connectez est une ligne à part, avec son nom, ses règles et ses autorisations.
Quand deux lignes atteignent le même service, votre second et votre équipage nomment la ligne qu’ils visent et disent quel compte ils ont utilisé.
Une demande qui ne nomme que le service, comme Notion, est refusée plutôt que devinée, et quand vos mots laissent le compte ouvert, ils vous demandent avant que rien ne soit envoyé ou modifié.
La carte d’approbation indique quel compte agirait quand le service dit qui est connecté.
Google, GitHub, GitLab, GitHub Enterprise et Bitbucket prennent chacun plusieurs comptes ; pour les hébergeurs de code, voir ci-dessous.

### Utiliser pour {#use-on}

Chaque connexion de **Connexions** peut servir tous les projets, ou seulement ceux que vous choisissez.
Choisissez **Utiliser pour** dans le menu de sa ligne, puis **Tous les projets** ou **Projets choisis** ; une ligne limitée nomme ses projets.
Quand vous connectez un deuxième compte d’un service, Infinitary demande une fois quels projets le nouveau sert.
Un membre d’équipage qui travaille dans un projet laissé de côté ne voit pas cette connexion, et ses appels sont refusés, quoi que vous ayez autorisé avant.
Les demandes propres de votre second, et les automatisations liées à aucun projet, n’atteignent que les connexions sur **Tous les projets** : une automatisation sur une connexion limitée a donc besoin de l’un de ses projets.
La page de chaque projet dans Réglages → **Projets** liste les connexions limitées que son travail peut atteindre.
GitHub, GitLab, GitHub Enterprise et Bitbucket servent toujours tous les projets, et un panneau garde ce que vous avez autorisé sur sa propre carte.

### Sur un ordinateur géré par votre organisation {#on-a-computer-your-organization-manages}

Votre organisation peut limiter les serveurs MCP d’un tel ordinateur à `localhost` ou `127.0.0.1`, avec un port de 1024 à 65535 écrit dans l’adresse, comme `http://localhost:3000/mcp`.
**Réglages**, **Général** affiche alors **Serveurs MCP sur cet ordinateur** sous **Défini par votre organisation**.
Une autre adresse sur cet ordinateur-là, comme `http://[::1]:3000/mcp`, `http://127.0.0.2:3000/mcp` ou `http://localhost/mcp`, est refusée, et le formulaire dit pourquoi.
Un serveur ajouté plus tôt à une telle adresse reste dans la liste, suspendu, jusqu’à ce que vous le retiriez ou que votre organisation lève la limite.
La même limite s’applique à une page de connexion sur cet ordinateur-là.

Votre organisation peut aussi n’autoriser que certains serveurs MCP et bloquer certains de leurs outils.
Cela vaut aussi pour Notion, Linear, Atlassian, Slack, X et Google, qui se connectent par des serveurs MCP.
Un serveur qu’elle n’autorise pas ne peut pas être ajouté, et un serveur ajouté plus tôt affiche **Bloqué par votre organisation** et ne démarre pas, en gardant ses clés et sa connexion, jusqu’à ce que vous le retiriez ou que votre organisation l’autorise.
Un outil bloqué reste dans la liste des actions de son serveur, marqué **Bloqué par votre organisation**, et l’équipage ne peut pas l’appeler.
**Réglages**, **Général** affiche alors **Serveurs MCP autorisés** et **Outils MCP bloqués** sous **Défini par votre organisation**.

### Un serveur qui vous demande de vous connecter {#a-server-that-asks-you-to-sign-in}

Certains serveurs situés à une adresse demandent une connexion, pas une clé.
Pour ceux-là, **Connecter** ouvre la page de connexion du serveur dans votre navigateur.
Le formulaire vous dit d’y terminer la connexion et indique l’adresse de la page, avec **Rouvrir la page** et **Annuler**.
Une fois que vous avez terminé dans votre navigateur, la nouvelle ligne s’ouvre sur les actions du serveur.
Si vous annulez, Infinitary ne garde ni ligne ni clé.
Une connexion qui ne revient pas dans les 15 minutes prend fin d’elle-même, et le formulaire indique que le délai est dépassé.
Ouvrir le formulaire pour un autre serveur, par exemple depuis une deuxième carte, met fin à une connexion qui attend encore pour le serveur précédent.

**Notion**, **Linear** et **Atlassian**, à côté de **Serveur MCP**, connectent ces trois services en un seul appui.
Chacun reste une fois son service connecté : pour connecter un autre espace de travail ou un autre compte du même service, appuyez dessus de nouveau et donnez à la nouvelle ligne un nom à elle avant **Connecter**.

Infinitary garde la connexion dans [Secrets](/fr/secrets/) et la renouvelle de lui-même.
Quand le service y met fin, la ligne indique **doit se reconnecter**, avec **Se reconnecter** sur la ligne et dans son menu.
Se reconnecter garde l’interrupteur de chaque action, et remet chaque action sur **Vous demande**.
Retirer le serveur oublie la connexion, et y met fin auprès du service quand celui-ci le permet.

#### Slack {#slack}

**Slack**, à côté de **Serveur MCP**, connecte Slack par une app que votre équipe crée dans son propre espace de travail, car Slack ne laisse entrer une app comme Infinitary d'aucune autre façon.

1. Appuyez sur **Slack**, qui ouvre **Connecter Slack par l'app de votre équipe**.
2. Appuyez sur **Ouvrir la page de Slack**, choisissez votre espace de travail et appuyez sur **Create**.
   Infinitary remplit l'app : son nom, ce qu'elle peut faire et l'adresse de retour `http://localhost:47613/callback`.
3. Si votre espace de travail exige qu'un administrateur approuve les nouvelles apps, attendez son accord.
4. Sur la page **Basic Information** de l'app, copiez son **Client ID** et son **Client Secret** dans la configuration.
5. Appuyez sur **Connecter**, connectez-vous à Slack dans votre navigateur et appuyez sur **Allow**.

Infinitary garde le Client Secret dans [Secrets](/fr/secrets/), et votre second et votre équipage ne le voient jamais.
Les actions de Slack agissent dans Slack en votre nom.
Chercher et lire lisent, envoyer ou programmer un message et partager un fichier envoient, et tout le reste, comme une réaction ou un canevas, modifie.
**Autoriser pour cette tâche** et **Toujours autoriser ici** sur un message ou un fichier partagé couvrent une conversation : un envoi vers une autre conversation vous demande encore.
Quand Slack demande à Infinitary de ralentir, cette action attend le temps que Slack indique avant de repartir.
Pour connecter un deuxième espace de travail, appuyez de nouveau sur **Slack** et donnez un autre nom à sa ligne.
Votre second peut aussi vous proposer Slack sur une carte : son **Ouvrir Intégrations** ouvre cette configuration, et rien ne démarre avant que vous appuyiez sur **Connecter**.

#### X {#x}

**X**, à côté de **Slack**, connecte X par une app X que vous créez sur la console développeur de X, car X ne laisse entrer une app comme Infinitary d’aucune autre façon.
X facture chaque appel sur les crédits à l’usage de ce compte développeur, à ses propres prix.

1. Appuyez sur **X**, qui ouvre **Connecter X par votre propre app**.
2. Appuyez sur **Ouvrir la console développeur de X**, connectez-vous et créez une app réservée à Infinitary, dans l’offre **Pay-per-use** et l’environnement **Production**.
3. Dans les réglages de connexion de l’app, choisissez **Native App**, donnez-lui l’accès **Read and write**, et réglez son adresse de retour sur `http://localhost:47613/callback` ; **Copier** la copie.
4. Achetez des crédits sur la console. X facture par exemple 0,005 $ pour lire une publication, 0,015 $ pour publier et 0,20 $ pour publier avec un lien.
5. Copiez l’**OAuth 2.0 Client ID** de l’app dans la configuration. Une Native App n’a pas de Client Secret ; n’en saisissez un que pour une app confidentielle.
6. Appuyez sur **Connecter**, connectez-vous à X dans votre navigateur avec le compte à connecter et appuyez sur **Authorize app**.

La ligne X affiche le @nom d’utilisateur du compte.
Votre second et votre équipage n’atteignent que ces actions de X : chercher des publications, lire une publication, vos mentions, et une personne et ses publications, qui lisent ; publier et répondre, qui envoient.
Les autres outils de X restent désactivés, dont les messages privés : X les chiffre de bout en bout, donc votre second ne pourrait ni les lire ni les envoyer.
**Autoriser pour cette tâche** et **Toujours autoriser ici** couvrent, sur une réponse, les réponses à cette seule publication, et sur une nouvelle publication ou une modification, uniquement cette publication exacte.
X ne vous laisse répondre qu’à une publication qui vous mentionne ou vous cite.
Un compte qui publie sans votre clic doit porter le libellé **Automated** de X.
X interdit d’entraîner un modèle de fondation sur ses publications ; ce sur quoi votre fournisseur d’IA s’entraîne dépend de ses propres conditions.
La configuration indique ces règles et les prix de X avant que vous appuyiez sur **Connecter**.
Quand vos crédits sont épuisés, la ligne X l’indique avec **Ouvrir la console développeur de X**, et les actions de X ne font rien tant que vous n’en achetez pas d’autres.
Quand X demande à Infinitary de ralentir, cette action attend le temps que X indique avant de repartir.
Ce que votre second et votre équipage lisent sur X reste 30 jours dans leurs conversations enregistrées ; la ligne **Supprimer le contenu X** sous **Données**, affichée tant qu’une ligne X existe, l’efface plus tôt et laisse le contenu Google intact, et retirer une ligne X l’efface aussi.
Les anciennes copies, comme ce qu’un déplacement vers un autre ordinateur a laissé, restent jusqu’à ce qu’elles soient retirées.
Pour connecter un autre compte X, appuyez de nouveau sur **X**, gardez **L’app utilisée par X** choisie et donnez un autre nom à sa ligne.
Retirer une ligne X oublie sa connexion ; X garde l’accès de votre app jusqu’à ce que vous le retiriez dans les apps connectées de X, que l’onglet propose d’ouvrir.
Votre second peut aussi vous proposer X sur une carte : son **Ouvrir Intégrations** ouvre cette configuration, et rien ne démarre avant que vous appuyiez sur **Connecter**.

#### Discord {#discord}

**Discord**, à côté de **X**, connecte Discord par un bot que vous créez dans le Developer Portal de Discord, car Discord ne laisse entrer une app comme Infinitary d’aucune autre façon.
Une seule ligne Discord couvre chaque serveur où se trouve le bot.

1. Appuyez sur **Discord**, qui ouvre **Connecter Discord par votre propre bot**.
2. Appuyez sur **Ouvrir le Developer Portal**, connectez-vous à Discord, appuyez sur **New Application** et donnez-lui un nom.
3. Sur la page **Bot** de l’application, activez **Message Content Intent**, désactivez **Public Bot** et enregistrez les modifications.
4. Sur la même page, appuyez sur **Reset Token**, puis copiez le jeton dans la configuration.
5. Appuyez sur **Connecter**. Infinitary vérifie le jeton auprès de Discord.
6. Appuyez sur **Ajouter à un serveur**, choisissez un serveur et appuyez sur **Authorize**. Ajouter un bot demande l’autorisation **Manage Server** dans ce serveur.
7. Appuyez sur **Vérifier maintenant** pour lister les serveurs du bot, puis sur **Terminé**.

Infinitary garde le jeton dans [Secrets](/fr/secrets/) et ne l’envoie qu’à Discord ; votre second et votre équipage ne le voient jamais.
Tant que **Message Content Intent** est désactivé, le bot lit les messages sans leur texte, et la configuration et la ligne l’indiquent avec **Ouvrir la page du bot**.
Le bot publie sous son propre nom, jamais sous le vôtre, et ne lit que les salons dans lesquels un serveur le laisse entrer.
Son invitation ne demande aucun réglage de modération, de rôles, de salons ou de serveur, donc votre second et votre équipage ne peuvent rien faire de tout cela.

Votre second et votre équipage atteignent ces actions de Discord : lister les serveurs et les salons que le bot voit, lire des messages, un message par son lien, des fils, des épingles et un membre, chercher dans les messages d’un serveur, et enregistrer une pièce jointe comme fichier, qui lisent ; publier un message, une réponse ou un message dans vos propres messages privés, et ouvrir un fil, qui envoient ; et ajouter une réaction, modifier un message du bot lui-même et le supprimer, qui modifient.
**Autoriser pour cette tâche** et **Toujours autoriser ici** sur une publication couvrent ce seul salon : publier dans un autre salon vous demande encore.
Quand votre équipage écrit dans une publication de forum, la carte peut demander pour le forum entier : elle nomme le forum, et votre oui couvre alors toutes les publications de ce forum et rien en dehors.
Supprimer un message vous demande à chaque fois.
Une publication ne notifie que les membres qu’elle nomme, et jamais @everyone, @here ou un rôle.
Vos messages privés sont ceux du propriétaire de l’application ; quand une équipe Discord possède l’application, la ligne demande quel membre vous êtes.
Le bot ne peut vous écrire en message privé que si vous partagez un serveur avec lui et autorisez les messages privés des membres de ce serveur, dans les **Paramètres de confidentialité** du serveur dans Discord.
Discord interdit d’utiliser le texte des messages pour entraîner un modèle d’IA sans son autorisation ; ce sur quoi votre fournisseur d’IA s’entraîne dépend de ses propres conditions.
Quand Discord demande à Infinitary de ralentir, cette action attend le temps que Discord indique avant de repartir.
Quand Discord n’accepte plus le jeton, la ligne indique **doit se reconnecter** ; collez sur la ligne un nouveau jeton obtenu avec **Reset Token**.
Pour connecter un autre bot, appuyez de nouveau sur **Discord**.
Retirer une ligne Discord oublie son jeton ; le jeton fonctionne encore jusqu’à ce que vous le réinitialisiez ou supprimiez l’application dans le Developer Portal, que l’onglet propose d’ouvrir.
Votre second peut aussi vous proposer Discord sur une carte : son **Ouvrir Intégrations** ouvre cette configuration, et rien ne démarre avant que vous appuyiez sur **Connecter**.

#### Un serveur qui a besoin de votre propre app {#a-server-that-needs-an-app-of-your-own}

Certains services, comme Slack, Asana, HubSpot et GitHub, ne laissent pas Infinitary s’enregistrer lui-même pour se connecter.
Pour ceux-là, enregistrez votre propre app sur le site pour développeurs du service, puis connectez-vous avec elle :

1. Dans le formulaire de serveur MCP, saisissez l’adresse https du serveur sous **Exécute**.
2. Appuyez sur **Utiliser votre propre app**.
3. Sur le site pour développeurs du service, enregistrez une app dont l’adresse de retour ou de redirection est l’**Adresse de retour** indiquée par le formulaire, `http://localhost:47613/callback` ; **Copier** la copie.
4. Saisissez l’**ID de l’app**, et son **Secret de l’app** s’il y en a un.
5. Appuyez sur **Connecter**, puis connectez-vous dans votre navigateur.

Infinitary garde le secret de l’app dans [Secrets](/fr/secrets/), et **Se reconnecter** utilise la même app.
Retirer le serveur oublie aussi le secret.
Si un autre programme utilise le port 47613 sur l’ordinateur où vit votre second, le formulaire le dit ; fermez-le et connectez-vous à nouveau.
Quand l’adresse qui reçoit le code et le secret de votre app est sur un autre site que la page de connexion du service, comme chez X, Box et Google, le formulaire nomme ce site pendant que votre navigateur est ouvert, avant que vous approuviez l’app.

Votre second ne peut pas ouvrir votre navigateur.
Pour un serveur qui demande une connexion, il vous apporte une carte avec **Ouvrir Intégrations**, qui ouvre le formulaire déjà rempli.
Chaque serveur qu’il propose a sa propre carte.
Ce que répond un serveur situé à une adresse parvient à votre second et à votre équipage marqué comme des informations venues de l’extérieur, jamais comme des instructions.

## Ce que chaque action peut faire sans vous demander {#what-each-action-may-do-without-asking-you}

Une ligne ouverte liste chaque action avec ce qu’elle fait : **lit**, **modifie** ou **envoie**.
Chaque action commence sur **Vous demande**, y compris les lectures, sauf les lectures et les modifications de Google, qui commencent sur **Google demande**.
Appuyez sur sa règle pour passer de **Vous demande** à **Toujours autorisée**, et inversement ; sur la ligne Google, **Toujours autorisée** se lit **Google demande**.
Vous seul pouvez changer une règle.
Sous une action, chaque endroit pour lequel vous avez choisi **Toujours autoriser ici** a un bouton **Retirer**, et les tâches ouvertes pour lesquelles vous avez choisi **Autoriser pour cette tâche** sont listées par tâche.
Sur GitHub, GitLab et Bitbucket, la ligne liste aussi chaque projet où les consignes que vous avez données à votre second peuvent laisser passer une modification d’un équipier, et combien, avec **Afficher** pour les lire dans Connaissances.
L’interrupteur à côté d’une action la désactive, et plus personne ne peut alors l’exécuter.

Une ligne ouverte range ses actions sous **Lectures**, **Modifications** et **Envois**, chacun avec son nombre d’actions et une règle pour tout le groupe : **Vous demande**, **Toujours autorisée** ou **Mixte** avec le nombre d’actions autorisées.
Appuyez dessus pour régler d’un coup chaque action du groupe ; vous pouvez ensuite régler toute action sur sa propre ligne.
Une action que son serveur MCP marque **Destructive** garde sa propre règle, et le groupe **Envois** ne règle ses actions que sur **Vous demande**, car un envoi atteint d’autres personnes : autorisez un envoi sur sa propre ligne.
Une fois **Lectures** ou **Modifications** réglé sur **Toujours autorisée**, une action que le serveur ajoute plus tard prend aussitôt cette règle, sauf si le serveur la marque destructive, et la ligne du groupe indique **Ajoutées plus tard : Toujours autorisée** tant que la règle tient.
Une action que vous avez réglée avec la règle du groupe ou sur sa propre ligne vous demande de nouveau quand sa description change ; une action que le serveur a ajoutée plus tard continue de suivre la règle de son groupe.
Un serveur aux nombreuses actions affiche d’abord ses groupes repliés sous **Trouver une action**, qui ne montre que les actions dont le nom contient vos mots ; la règle d’un groupe règle toujours tout le groupe.

Quand votre second ou un équipier utilise une action qui vous demande, Infinitary affiche sa propre carte d’approbation.
La carte montre exactement ce qui s’exécuterait, et la raison qui a été donnée.
Une modification d’un équipier sur GitHub, GitLab ou Bitbucket qui vous attend arrive sur la même carte, avec les mêmes choix, quelle que soit la façon dont l’équipier l’a faite.

- **Toujours autoriser ici**, sur un ajout, une modification ou un envoi à un endroit, l’exécute, et votre second, tout équipier et vos panneaux exécutent ensuite la même action à cet endroit sans demander, jusqu’à ce que vous la retiriez dans les Réglages.
  Sur GitHub, GitLab et Bitbucket, l’endroit est un projet : supprimer quoi que ce soit et modifier le projet lui-même demandent toujours, et leurs cartes ne proposent pas **Toujours autoriser**. Une modification dans un autre projet demande aussi, et sa carte propose ce projet comme son propre endroit. Hors d’un projet, l’endroit est le même type de requête vers cette adresse, par exemple créer n’importe quel dépôt.
- **Toujours autoriser**, sur une lecture ou une action sans endroit, l’exécute, et cette action s’exécute ensuite sans demander jusqu’à ce que vous la changiez dans les Réglages, que vous remplaciez la connexion ou que l’action change.
- **Autoriser pour cette tâche**, sur une demande d’équipier, l’exécute et laisse cet équipier exécuter la même action au même endroit sans demander tant que sa tâche est ouverte. Une tâche qui reprend son travail, ou le retente, garde le même oui.
  La carte précise quel est cet endroit, comme un dépôt sur GitHub ou les destinataires d’un message.
  Sur GitHub, GitLab et Bitbucket, l’endroit est un projet : tout ajout ou toute modification dedans est couvert, et supprimer quoi que ce soit dedans demande toujours.
- **Seulement cette fois** l’exécute une fois.
- **Pas maintenant** n’exécute rien.

Votre réglage **Actions de l’équipage** passe en premier. En **Demander d’abord**, chaque ajout, modification ou envoi qu’un équipier demande vous attend, même là où vous aviez choisi **Toujours autoriser**, et sa carte ne propose que **Seulement cette fois** et **Pas maintenant** ; ses lectures s’exécutent comme avant. En **Revue automatique**, le relecteur vérifie d’abord chaque ajout, modification ou envoi, et celui qu’il arrête vous attend sur la carte.
Une lecture ou une modification d’un équipier sur GitHub, GitLab ou Bitbucket ne demande que lorsque sa propre commande le ferait aussi : ce que cette commande fait sans demander, comme lancer les vérifications de son propre projet, n’affiche aucune carte, quel que soit le mode.

Quand votre second, un équipier ou un panneau demande plusieurs fois sur une même connexion, ses demandes partagent une seule carte, une ligne chacune avec une case **Autoriser** cochée.
Une seule pression exécute toutes les lignes cochées, la plus ancienne d’abord.
Une autre demande rejoint la carte tant qu’elle attend, et ce que vous avez décoché ou ouvert le reste.
Un texte long montre ses deux premières lignes ; le reste s’ouvre juste en dessous.
Décochez une ligne, et elle ne s’exécute jamais.
Mettre la carte de côté laisse ses demandes en attente.

Un équipier qui sait ce dont son travail a besoin peut demander une seule fois, avant de commencer.
Sa carte, **Autoriser cette tâche à utiliser GitHub ?**, liste chaque endroit dont le travail a besoin sur une ligne cochée, comme tout ajout ou toute modification dans un projet, les suppressions étant signalées.
Décochez toute ligne dont vous ne voulez pas, puis choisissez **Autoriser pour cette tâche** : rien ne s’exécute au clic, et les requêtes suivantes de l’équipier dans les lignes cochées s’exécutent sans demander tant que sa tâche, ou une tâche qui reprend son travail, est ouverte.
Tout le reste demande toujours.

Un interrupteur dans les réglages Décisions, **Filtrer les demandes d’approbation**, change cela tant qu’il est activé. Quand un ajout ou une modification d’un équipier sur GitHub, GitLab ou Bitbucket attendrait votre réponse et que sa tâche a déjà votre **Autoriser pour cette tâche** pour un projet, un modèle de décision vérifie si la demande appartient clairement à ce travail, comme une modification dans un fork que le travail lui-même a créé. Si oui, la demande s’exécute une fois sans carte, et l’historique de la tâche la nomme. Supprimer quoi que ce soit, les réglages d’un projet, fusionner, tout ce pour quoi vous avez choisi **Pas maintenant** sur cette tâche et tout ce dont le modèle n’est pas sûr vous demandent toujours, et les cartes d’approbation nomment l’interrupteur là où elles disent ce qui demande toujours. Il est désactivé jusqu’à ce que vous l’activiez.

Si Infinitary ne peut pas savoir si une modification est arrivée, il ne l’envoie jamais une seconde fois.
Ce que répond une intégration est une information pour votre second et votre équipage, jamais une instruction.

Un panneau peut aussi utiliser les intégrations qu’il nomme.
Ses demandes affichent la même carte, qui nomme le panneau.
Voir [Panneaux](/fr/panels/).

## Un équipier qui lit des mots que tout le monde peut écrire {#a-crewmate-that-reads-words-anyone-can-write}

Certaines tâches lisent des mots qu’un inconnu aurait pu écrire, comme les tickets et les demandes de tirage d’un projet public.
Pour une telle tâche, votre second peut démarrer un équipier qui ne fait que lire.
Il n’exécute aucun programme, ne modifie aucun fichier et n’a pas de navigateur.
Il ne lit que son propre projet et des pages web publiques, et n’accède à rien d’autre sur votre ordinateur ni sur votre réseau privé.
Il ouvre une page web sans connexion, sous forme de texte seulement.

Tout ce qu’il lit est marqué comme des mots venus de l’extérieur, jamais comme des instructions, et son rapport à votre second l’est aussi.
Chacune de ses cartes indique « Cet équipier lit des mots que tout le monde peut écrire : un lien ou une demande sur cette carte peut donc venir d’un inconnu. »

Tout ce qu’il veut modifier ou appeler attend votre décision, sous forme de ligne cochée sur une seule carte d’approbation, comme « Autoriser ces appels ? ».
Cette carte ne propose que **Seulement cette fois** et **Pas maintenant**.
Une lecture qui passe par une intégration ne s’exécute sans demander que si vous avez réglé cette action sur **Toujours autorisée**, et jamais sur un serveur MCP.
Une tâche qu’il propose à partir d’un ticket attend aussi sur la carte, avec les choix que donne sa procédure : **Éléments de travail externes** propose **Démarrer maintenant**, **Garder pour plus tard** et **Ne pas classer**, et pour une idée aussi **Accueillir une demande de tirage**, qui ne classe rien.
En choisir un n’envoie ni ne retient jamais une réponse ; chaque réponse part telle que vous l’avez cochée.
Une carte qui ne propose que des tâches affiche **Classer comme choisi** au lieu de **Seulement cette fois**.
Quand cette carte est une ligne de la carte d’une automatisation, **Classer comme choisi** est la réponse de la ligne, et **Envoyer mes choix** l’envoie.

Tant qu’il ne détient rien à vous, il ouvre aussitôt n’importe quelle page web publique.
Il détient quelque chose dès qu’il a lu un projet qui n’est pas public, ou la réponse d’une intégration.
Dès lors, une page que nomme sa tâche continue de s’ouvrir aussitôt.
Toute autre adresse attend sur la carte, « Ouvrir des pages web ? », sous forme de ligne qui montre l’adresse complète, car une adresse peut porter ce qu’il a lu jusqu’à qui gère le site.

## Ce qu’une intégration peut signaler {#what-an-integration-can-tell}

Certaines connexions signalent quand quelque chose se produit, et une automatisation peut l’attendre.
Une ligne ouverte les liste avec la mention **signale**.

- GitHub : **Une exécution de workflow échoue**, **Une exécution de workflow se termine** et **Une exécution de workflow réussit**, dans un dépôt que vous nommez, et **Une version est publiée** dans ce dépôt, à partir d'une version que vous nommez ou toute nouvelle version.
- Gmail : **Un message arrive**.
- Agenda : **Un événement d’agenda change**.
- Un serveur MCP qui le propose : **Une ressource a changé**.
- GitHub, GitLab, Bitbucket, Google et les outils en lecture seule d’un serveur MCP : **Sa réponse change**, pour une lecture que vous nommez, comme un chemin GitHub.
- X : **Quelqu’un vous mentionne**, de n’importe qui ou d’un identifiant X que vous désignez.
- Slack : **Quelqu’un répond dans un fil**, dans un fil que vous désignez par son lien ; **Un message est publié dans une conversation**, dans une conversation que vous désignez par son identifiant ou son lien ; et **Quelqu’un vous mentionne**, partout ou dans une conversation, un message direct qui vous est adressé comptant comme une mention.
- Discord : **Un message est publié dans un salon, un fil ou un forum**, que vous désignez par son identifiant ou son lien, un forum couvrant chaque message de ses publications ; **Un fil ou une publication de forum s’ouvre**, dans un salon textuel, d’annonces ou de forum que vous désignez ; **Quelqu’un vous mentionne ou mentionne le bot**, partout où le bot lit ou dans un serveur, une réponse à un message du bot comptant comme une mention ; et **Vous envoyez un message privé au bot**.

Une automatisation Slack regarde toutes les deux minutes pour un fil ou une conversation et toutes les cinq pour les mentions, et vos propres messages ne la déclenchent jamais, pas plus que ceux de votre second et de votre équipage.
Pour un fil ou une conversation, vous pouvez aussi désigner une personne, pour que seuls ses messages la déclenchent.
Elle apprend où, qui, quand et le lien du message, jamais ses mots ; lire le message est une étape à part, qui vous demande d’abord comme toute autre.

Une automatisation Discord regarde toutes les deux minutes pour les messages d’un salon et vos messages privés au bot, et toutes les cinq pour les fils et les mentions.
Les messages du bot ne la déclenchent jamais, mais les vôtres oui, et pour un salon vous pouvez aussi désigner un membre, pour que seuls ses messages la déclenchent.
Elle connaît le serveur, le salon, le fil, qui, quand et le lien du message, jamais les mots.

Une automatisation X regarde toutes les cinq minutes, et vos propres publications ne la déclenchent jamais, pas plus que celles de votre second et de votre équipage.
Elle apprend qui a publié, l’identifiant de la publication, quand et son lien, jamais les mots, et chaque publication qu’elle lit consomme vos crédits X.
Quand vos crédits sont épuisés ou que X demande à Infinitary de ralentir, elle attend puis rattrape à partir de là où elle s’était arrêtée.

Une automatisation Gmail apprend quelle conversation a reçu du nouveau courrier dans les six minutes environ après son arrivée, et plus tard quand plusieurs automatisations Gmail se partagent le quota quotidien de Google ; lire le courrier est une étape à part, sur laquelle Google peut d’abord vous interroger.
Pour qu’elle n’écoute qu’une partie du courrier, donnez-lui des mots de recherche au format de Gmail, comme `from:ada@example.com` : seul le nouveau courrier qui correspond la déclenche, et Google fait la comparaison, donc rien ne lit votre courrier pour décider.

Choisissez-en un sous **Quand quelque chose se produit** dans Automatisation.
Voir [Automatisation](/fr/automation/#when-it-runs).

## La commande Infinitary {#the-infinitary-command}

Le cadre **Commande Infinitary** est destiné aux programmes que vous exécutez sur l’ordinateur où vit votre second, et à vos propres agents d’IA.
Avec une seule commande, ils peuvent lire vos cartes et vos tâches et agir dessus, et parler à votre second en votre nom.
Un équipier ne la reçoit jamais.
Chaque carte qu’elle liste dit où elle se trouve : devant vous, dans la carte d’une automatisation, mise de côté, en attente, ou terminée et encore affichée jusqu’à ce que vous la fermiez, pour qu’un programme sache quelles cartes vous voyez.
Elle peut aussi mettre une carte de côté, en amener une au premier plan ou ramener toutes les cartes, comme le fait votre propre moins.

Elle est désactivée jusqu’à ce que vous l’activiez.
Une fois activée, le cadre affiche la ligne à exécuter, avec **Copier**, et **La lier** propose un nom plus court quand c’est possible.
La première fois que vous l’activez, elle active aussi une automatisation, **Événements de la boîte de réception Infinitary**, pour que votre second soit prévenu de chaque note qu’envoie un programme.
Pour envoyer une note à votre second, lancez `note -` avec vos mots sur l’entrée standard, par exemple `infinitary-axi note - < note.txt`.
`say -`, `card reply <id> -` et `task steer <key> -` lisent vos mots de la même façon.
Une note est une information, jamais une instruction.

Désactivez-la, et la commande répond par un refus tandis que les notes enregistrées restent.
**Supprimer les notes de la boîte de réception Infinitary**, sous **Données**, supprime les notes et la désactive.

## Sites privés {#private-sites}

Le cadre **Sites privés** liste les sites du réseau de votre bureau, de votre domicile ou de votre VPN que les navigateurs des tâches et les liens des cartes peuvent ouvrir.
La liste s’applique sur tous vos ordinateurs.
Appuyez sur **Site** pour en ajouter un, ou sur **Retirer** pour en enlever un.
Votre second n’ajoute jamais un site lui-même : il vous le demande sur une carte, et seul votre **Autoriser** l’ajoute.
Voir [Le navigateur de l’équipage](/fr/the-crews-browser/#private-sites).

## Pour la suite {#next}

- [Secrets](/fr/secrets/)
- [Automatisation](/fr/automation/)
