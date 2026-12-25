# Seul, Course en équipe, Serveur en ligne : les trois modes de l'appli

Rédigé le 2026-12-25. Statut : **validé par Antoine le 2026-12-25**, sauf la partie « Entraînement », ajoutée ensuite à sa demande et à valider avec les plans.

Ce document complète [la conception du 13 décembre](2026-12-13-hebergement-equipe-design.md), qui reste la référence pour le vote à la majorité, les tunnels et les commandes. En cas de désaccord entre les deux, celui-ci l'emporte.
Les points marqués **(choix de Claude)** n'ont pas été tranchés par Antoine.

## Liaison directe à la place des tunnels

Ajouté le 2026-12-25, au début de l'étape 2 **(choix de Claude)**. Cette partie l'emporte sur tout ce qui parle de Cloudflare plus bas.

Antoine a demandé un partage « sans avoir à passer par un serveur entre », et le [partage direct](2026-12-25-partage-direct-design.md) l'a montré possible. La course en équipe se sert donc de la même liaison (iroh), au lieu de tunnels Cloudflare.

- **Ce qu'on gagne :** ni domaine, ni compte Cloudflare, ni préparation par un responsable, ni `cloudflared` à livrer.
- **Ce qu'on perd :** il faut l'appli pour suivre la course, un simple navigateur ne suffit plus. Et une box très fermée empêche un pilote de rejoindre.
- **Une adresse qui ne change pas** n'est plus utile : chaque appli parle à un relais sur son propre PC (`127.0.0.1`), qui trouve l'hôte. À l'étape 3, ce relais suivra le nouvel hôte.
- **Le code d'équipe** contient l'identité du PC hôte et un secret. L'un et l'autre sont gardés : le même code sert pour toutes les courses que ce PC ouvre. « Nouveau code » rend l'ancien inutilisable et coupe les PC reliés.
- **Pas de compte à créer :** un pilote donne son nom. Son PC est reconnu par sa clé, qui ne quitte pas la machine.

## Intention

L'appli dépend d'un serveur en marche permanente, alors qu'elle sert surtout pour des courses longues, qui sont rares. Le partage en réseau devient donc une option, ouverte le temps d'une course et portée par les PC de l'équipe. Le reste du temps, l'appli marche seule.

## Ce qu'Antoine a décidé

- Le réseau partagé est une option.
- Si l'hôte tombe pendant la course, un autre PC reprend **automatiquement**.
- Entre deux courses, chacun garde sa copie, consultable même seul. Les entraînements vont dans l'espace *Seul*, que l'équipe ne voit pas.

## Les trois modes

| Mode | Où tourne le serveur | Qui voit les données |
|---|---|---|
| **Seul** (par défaut) | dans l'appli, joignable depuis ce PC uniquement | toi |
| **Course en équipe** | dans l'appli de l'hôte, avec une copie sur les autres PC | l'équipe |
| **Serveur en ligne** | à une adresse, comme aujourd'hui | l'équipe |

```
┌ Mode ─────────────────────────────────┐
│ ● Seul                                │
│ ○ Course en équipe                    │
│     [Ouvrir une course]  [Rejoindre]  │
│     Dernière course : Spa, 14/12      │
│     [Consulter]                       │
│ ○ Serveur en ligne   https://…        │
└───────────────────────────────────────┘
```

## Buts

1. L'appli installée marche seule : ni PostgreSQL, ni script, ni compte à créer.
2. Un pilote ouvre une course, et les autres la rejoignent sans réglage réseau.
3. Si l'hôte tombe et que la majorité des PC votants reste en ligne, la course reprend en quelques secondes à la même adresse.
4. Après la course, chaque PC de l'équipe peut consulter sa copie, même hors connexion.

## Non-buts

- Pas de WebRTC ni de liaison directe entre navigateurs.
- Pas de synchronisation des entraînements entre pilotes.
- Pas de fusion entre deux copies qui ont divergé.
- PostgreSQL n'est pas conservé : SQLite sert dans les trois modes.

## Anti-buts

- Une donnée confirmée puis perdue.
- Deux hôtes qui écrivent en même temps.
- Une action humaine nécessaire pour reprendre après la panne de l'hôte.
- Une ancienne copie qui écrase une copie plus récente.
- Des saccades en jeu causées par l'hébergement.

## Contraintes

- La reprise automatique demande au moins 3 PC votants. Avec 3, on supporte 1 panne ; avec 5, on en supporte 2.
- Les PC sont derrière des box : tout passe par des tunnels Cloudflare sortants.
- Une adresse qui ne change pas demande un domaine géré par Cloudflare. **À vérifier avant l'étape 2.**
- Si Cloudflare tombe, le partage s'arrête. Les bridges gardent leurs tours en attente.

## Approches

- **A. Vote à la majorité entre les PC (Raft). Retenue.** Jamais deux hôtes, mais il faut 3 PC, et c'est la plus longue à écrire.
- **B. Attendre le retour de l'hôte, ou reprise en un clic.** Beaucoup plus simple. Écartée par Antoine, qui veut une reprise automatique.
- **C. Pair à pair pur, sans hôte.** Chaque PC devrait fusionner seul la stratégie, le chat et les comptes. Écartée : le serveur actuel repose sur un point unique qui tranche.

## Conception

### Un seul programme

L'appli embarque la bibliothèque `nmfs-server`, passée à SQLite. Le mode *Serveur en ligne* utilise le même code, lancé seul sur une machine.

**Le serveur sert aussi le site (choix de Claude).** Aujourd'hui, l'adresse du serveur est figée dans le site à sa construction (`VITE_SERVER_URL`). Servi par le serveur lui-même, le site appelle l'adresse d'où il vient, et les trois modes marchent avec le même site. `VITE_SERVER_URL` reste possible pour un site hébergé à part.

### Des espaces séparés

- L'espace *Seul* et l'espace de l'équipe ont chacun leur base, leurs traces et leur jeton de connexion. Changer de mode change d'espace et ne copie jamais rien de l'un à l'autre.
- Les tours en attente d'envoi restent liés à leur espace : un tour de course ne part jamais dans l'espace *Seul*.
- On ne peut pas changer de mode en roulant **(choix de Claude)**.

### Seul

- Le serveur n'écoute que sur `127.0.0.1`.
- L'appli crée un compte et une équipe locale, et s'y connecte sans rien demander **(choix de Claude)**.
- Elle peut reprendre les données actuelles de `FBT Local` (PostgreSQL) par un export, puis un import. L'ancienne base n'est pas supprimée.

### Entraînement

Demandé par Antoine : le mode *Seul* doit vraiment servir à s'entraîner, à chercher une stratégie, à tester, et si possible à créer des setups. Le détail ci-dessous est un **choix de Claude**.

- **Séries.** Chaque départ des stands ouvre une série. L'appli mesure son rythme, sa régularité, sa consommation, l'usure et la dégradation des pneus. On peut la nommer et l'annoter.
- **Essais.** On prépare une liste de choses à tester (rythme, relais long, économie, setup), avec un nombre de tours. L'essai lancé se rattache à la série suivante.
- **Comparaison.** Deux séries côte à côte. Quand l'écart est trop petit ou qu'il y a trop peu de tours, l'écran dit « pas concluant » au lieu de désigner un gagnant.
- **Stratégie.** « Utiliser pour la stratégie » remplit les scénarios de course avec les valeurs mesurées à l'entraînement, sans voiture en piste.
- **Setups.** Le setup utilisé est relevé à chaque série, et on voit ce qui change entre deux séries. On crée un setup en partant d'un fichier du jeu : l'appli modifie des valeurs et enregistre **toujours un nouveau fichier**, sans jamais toucher à l'original. Ce point dépend de ce que le jeu accepte, à mesurer d'abord.

Hors périmètre : inventer un setup de zéro, conseiller des réglages, modifier la voiture pendant qu'elle roule.

Les séries, les essais et la stratégie marchent dans tous les modes, car le code est commun. La création de fichiers de setup n'existe qu'en mode *Seul* : elle écrit sur le PC du pilote.

### Course en équipe : première fois

Le responsable prépare Cloudflare une seule fois : un tunnel public et cinq tunnels de PC. L'appli en tire un **code d'équipe**, que chaque pilote colle une fois. Il sert ensuite pour toutes les courses.

Ce code donne tous les droits sur l'espace d'équipe : il ne se partage qu'entre pilotes de confiance. Un ingénieur qui veut seulement suivre la course reçoit le lien du site et utilise son compte. Le responsable peut générer un nouveau code, qui rend l'ancien inutilisable.

### Ouvrir, rejoindre, terminer

- **Ouvrir** crée une nouvelle grappe à partir de la copie d'équipe de ce PC : les comptes, la stratégie et les courses passées suivent.
- **Rejoindre** reçoit la copie, puis le PC devient votant. Il y a au plus 5 votants **(choix de Claude)**. Un PC de plus suit la course normalement et reçoit la copie à la fin.
- Sous 3 votants en ligne, l'écran affiche « Reprise automatique inactive ».
- **Terminer** enregistre la clôture, attend que les PC en ligne soient à jour, puis ferme les tunnels.
- **Quitter l'appli** pendant une course retire d'abord proprement ce PC des votants, s'il en reste au moins 3.

### Quelle copie fait foi

Chaque ouverture ajoute un numéro de course unique à l'historique de la copie. Quand un PC rejoint :
- si son historique est contenu dans celui de l'hôte, sa copie est mise à jour ;
- s'il est plus récent, l'appli refuse et indique quel PC doit ouvrir la course ;
- si les deux ont divergé, l'appli garde l'ancienne copie à part, consultable, et prend celle de l'hôte après confirmation.

Si tous les PC s'arrêtent en pleine course, elle reprend dès que la majorité revient. Si cette majorité ne reviendra pas, un pilote peut « Repartir de ma copie », avec un avertissement : les dernières données peuvent manquer.

### Consulter après la course

L'appli ouvre la copie d'équipe en **lecture seule**, sur `127.0.0.1`. Toute écriture est refusée par le serveur, pas seulement masquée à l'écran. Un PC absent au moment de la clôture voit « Copie arrêtée à telle heure ».

### Pendant la course

Tout est décrit dans la conception du 13 décembre : commandes, vote, relais vers l'hôte, accusé des tours, hôte attitré. Un ajout : les tables `field_laps` et `field_stops`, créées depuis, passent aussi par des commandes, groupées par lot.

Sur le PC d'un pilote qui roule, les instantanés sont reportés, et l'hôte attitré est de préférence un PC qui ne roule pas.

### Sécurité

- Chaque PC votant possède toute la base, y compris les mots de passe hachés et le chat.
- Le code d'équipe et les jetons sont rangés dans le Gestionnaire d'identification de Windows, jamais dans `config.json` ni dans les journaux.
- Les échanges entre PC sont protégés par la clé d'équipe.

## Ordre de construction

Chaque étape a son plan, se livre seule et se teste avant la suivante.

1. **Seul.** SQLite, serveur et site dans l'appli, import des données locales, choix du mode *Seul* ou *Serveur en ligne*. `appli-locale` disparaît. Puis **Entraînement** : séries, essais, comparaison, stratégie, setups.
2. **Partage.** Tunnel public, code d'équipe, ouvrir, rejoindre, terminer. Un seul PC héberge : s'il tombe, on attend son retour.
3. **Reprise automatique.** Vote, copies sur chaque PC, règle de la copie qui fait foi, consultation après course.

Plans de l'étape 1 : [mode Seul](../plans/2026-12-25-mode-seul.md), puis [entraînement](../plans/2026-12-25-entrainement.md). Pour la suite, le plan du 13 décembre servira de base : tâche 9 pour l'étape 2, tâches 3 à 8 et 10 pour l'étape 3.

## Comment on saura que ça marche

- **Étape 1 :** sur un PC sans PostgreSQL, l'appli s'installe, s'ouvre et enregistre un tour, sans Internet.
- **Étape 2 :** deux PC sur deux connexions différentes suivent la même course.
- **Étape 3 :** avec 3 PC, on coupe l'hôte en roulant. Un autre reprend, le site se reconnecte et aucun tour confirmé ne manque.

## Laissé à l'exécutant

Le port local, le format du code d'équipe, la version d'`openraft`, les délais d'élection et la mise en page finale de l'écran.
