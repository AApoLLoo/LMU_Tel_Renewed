# Hébergement par l'équipe, sans serveur loué

> **Mis à jour le 2026-12-25** par [les trois modes](/docs/superpowers/specs/2026-12-25-trois-modes-design.md), qui l'emporte en cas de désaccord.

Rédigé le 2026-12-13, à relire avant l'exécution. Les points marqués **(choix de Claude)** n'ont pas été tranchés par l'équipe : à valider ou corriger.

## Intention

Aujourd'hui, tout passe par un serveur loué (`api.racetelemetrybyfbt.com`) et sa base Postgres. Le bridge y envoie les données, le site les lit, et le serveur garde les comptes, les tours, la stratégie, le chat et les tracés. L'équipe veut supprimer le coût et l'entretien de cet hébergement.

À la place, les PC de l'équipe hébergent eux-mêmes : un hôte attitré, et des PC de secours qui gardent une copie complète. Si l'hôte plante, la course continue sans que personne n'intervienne, et aucune donnée n'est perdue.

## Buts

1. **Un hôte attitré.** L'hôte reste toujours le même PC, sauf s'il passe la main à un autre membre.
2. **Une copie complète chez chaque nœud.** Chaque PC qui participe à l'hébergement (un « nœud ») garde toutes les données. Une écriture n'est confirmée qu'une fois enregistrée par la majorité des nœuds.
3. **Une bascule automatique.** Si l'hôte tombe, les nœuds restants élisent un nouvel hôte en quelques secondes, à la même adresse. Les bridges et le site se reconnectent seuls.
4. **Jamais deux hôtes à la fois.** Seul un nœud élu par la majorité peut écrire.
5. **Deux dossiers au choix sur chaque nœud** : un pour la base (petite) et un pour les tours (télémétrie, volumineuse).
6. **Passer l'hôte.** L'hôte peut désigner un autre nœud comme hôte attitré. La main passe sans coupure.
7. **Rien de payant à héberger.**

## Non-buts

- Pas de connexion directe entre navigateurs (WebRTC). Le site reste une page statique, comme aujourd'hui.
- Pas de bascule quand la majorité des nœuds est hors ligne. Dans ce cas, le service s'arrête, mais rien n'est perdu : les bridges gardent leurs tours en attente, et les nœuds reprennent quand la majorité revient.
- On ne garde pas Postgres en parallèle : la base devient SQLite partout.
- Pas d'outil d'administration à distance des nœuds.

## Anti-buts

Ce qui rendrait la solution ratée, même si elle fonctionne :
- **Une donnée confirmée puis perdue.** Exemple : un tour accepté par l'hôte, l'hôte plante avant de l'avoir copié, et le tour n'existe plus nulle part.
- **Deux hôtes qui écrivent chacun de leur côté**, et des données qui divergent.
- **Une intervention humaine nécessaire** pendant la course pour que le service reprenne.
- **Un nouveau coût mensuel.**

## Contraintes

- La bascule automatique suppose **au moins 3 nœuds votants** : il faut une majorité pour élire un hôte. Avec 3 nœuds, l'équipe supporte la panne de 1 nœud ; avec 5, celle de 2. Avec seulement 2 nœuds en ligne sur 3, ça continue. Avec 1 seul sur 3, tout s'arrête sans rien perdre.
- **Les nœuds sont chez des particuliers, derrière une box.** Aucun ne peut recevoir de connexion directe. Chaque nœud ouvre donc un tunnel sortant gratuit vers Cloudflare.
- Le domaine `racetelemetrybyfbt.com` est géré chez Cloudflare (à vérifier). Les tunnels nommés sont gratuits.
- Le site reste une page statique sur Cloudflare Pages, gratuite.
- Le bridge (Tauri, Rust) est déjà installé chez chaque membre. Le serveur est déjà une bibliothèque Rust (`nmfs-server`) que l'appli peut embarquer.

## Approches envisagées

- **A. Vote à la majorité, avec l'algorithme Raft.** C'est l'approche **retenue par l'équipe**. Elle est sûre par construction : jamais deux hôtes. Elle demande 3 nœuds en ligne pour basculer, et c'est la plus lourde à écrire.
- **B. Un secours unique, puis une fusion des données.** Elle marche avec seulement 2 PC. Mais pendant une coupure réseau, il peut y avoir deux hôtes pendant quelques secondes, et une modification de stratégie peut être écrasée. Écartée par l'équipe : « A me paraît la plus quali ».
- **C. Un arbitre gratuit chez Cloudflare** (Worker et Durable Object). C'est simple, mais c'est un bout de serveur à déployer, et la bascule dépend de Cloudflare. Écartée.

## Conception

### Ce qui est copié, et ce qui ne l'est pas

Seules les **données enregistrées** passent par le vote :
- comptes ;
- équipes et membres ;
- séances ;
- tours en direct ;
- traces de tours ;
- stratégie ;
- chat ;
- tracés de circuit ;
- purge de rétention.

L'**état de course en direct** ne passe pas par le vote. Il s'agit des positions, du classement, de l'état de la voiture et des pilotes connectés. Cet état vit en mémoire chez l'hôte, et les bridges le renvoient à chaque reconnexion (2 fois par seconde). Après une bascule, le nouvel hôte le reconstruit en quelques secondes.

### Les écritures deviennent des commandes

Chaque écriture actuelle en base, il y en a 17, devient une **commande** :
- l'hôte la propose ;
- la majorité l'enregistre dans son journal ;
- chaque nœud l'applique ensuite à sa propre base SQLite, dans le même ordre.

Les commandes doivent donner le même résultat sur tous les nœuds. Toute valeur qui varie d'un nœud à l'autre est donc fixée par l'hôte **avant** de proposer la commande, et voyage dans la commande :
- l'heure ;
- le hachage des mots de passe ;
- la compression des traces ;
- le seuil de rétention.

Les identifiants (comme le numéro d'un message de chat) sont attribués par la base dans l'ordre des commandes, donc ils sont identiques partout.

**Une réponse positive ne part qu'après validation par la majorité.** Cela vaut pour la réponse HTTP 201 au bridge (traces) et pour l'accusé de réception d'un tour en direct. Un bridge garde donc son tour en attente tant que la majorité ne l'a pas.

### Lectures, connexions et réglages communs

- **Toutes les requêtes sont servies par l'hôte**, y compris les lectures. Un nœud qui n'est pas hôte relaie la requête à l'hôte. **(Choix de Claude)** Ainsi, personne ne lit une copie en retard.
- **Un nouvel hôte ne sert qu'une fois à jour.** Il commence par appliquer tout le journal déjà validé, puis il recharge l'état des équipes depuis sa base.
- **Le secret des jetons de connexion (JWT) est le même sur tous les nœuds.** Il voyage dans le code d'adhésion. Sans ça, une bascule déconnecterait tout le monde.
- **Les réglages communs sont des commandes**, comme les données : la durée de rétention, l'origine du site et l'hôte attitré. Les commandes d'administration `set-admin` et `reset-password` en sont aussi.
- **Les tours en direct reçoivent un accusé.** Aujourd'hui, l'hôte ne confirme pas un tour reçu par WebSocket. Un nouveau message `LapStored` le confirmera après validation par la majorité. Le bridge garde chaque tour jusqu'à cet accusé et le renvoie après une reconnexion. Les doublons sont ignorés, car un tour est unique par séance et par numéro.

### Stockage sur chaque nœud

| Dossier | Contenu |
|---|---|
| **Base** | `nmfs.db` (SQLite) ; le journal du vote et ses instantanés |
| **Tours** | une trace par fichier : `<séance>/<tour>.json.gz` |

L'instantané qu'un nœud envoie à un nouveau nœud contient la base et les traces. **(Choix de Claude)** Les traces sont envoyées fichier par fichier, pour ne pas devoir tout tenir en mémoire.

### Réseau

Chaque nœud ouvre deux tunnels Cloudflare sortants, avec `cloudflared` livré avec l'appli :
- **Son adresse de nœud**, par exemple `n-<nom>.racetelemetrybyfbt.com`. Les autres nœuds s'en servent pour voter et copier les données. Ces échanges sont protégés par une **clé de grappe** que partagent les nœuds.
- **L'adresse publique de l'équipe**, par exemple `equipe.racetelemetrybyfbt.com`. Tous les nœuds se branchent sur ce même tunnel. Cloudflare envoie chaque requête à l'un d'eux :
  - si c'est l'hôte, il répond ;
  - sinon, le nœud **relaie** la requête vers l'hôte par l'adresse de nœud de celui-ci. Cela vaut aussi pour les WebSocket.
  - **(Choix de Claude)** On relaie plutôt que de rediriger, parce que les clients WebSocket ne suivent pas les redirections.

Les bridges et le site pointent vers l'adresse publique, comme ils pointent aujourd'hui vers le serveur. **(Choix de Claude)** La mise en place des tunnels se fait une seule fois, dans le tableau de bord Cloudflare, par le responsable de l'équipe. Chaque nœud reçoit son jeton de tunnel par le code d'adhésion (voir plus bas).

### Hôte attitré et passage de main

- La grappe garde le nom de l'**hôte attitré** (une commande l'enregistre).
- Quand l'hôte attitré est en ligne et à jour, et qu'un autre nœud est hôte, ce dernier lui **rend la main**. C'est un transfert prévu par Raft, sans élection ni coupure.
- **Passer l'hôte** revient à changer l'hôte attitré. Le transfert suit tout seul.

### La grappe : création et adhésion

1. Le premier nœud crée la grappe. Il choisit ses deux dossiers, et ses tunnels sont configurés.
2. Il affiche un **code d'adhésion**, qui contient :
   - la clé de grappe ;
   - les adresses des nœuds ;
   - le jeton du tunnel public.
3. Un autre membre colle ce code dans son appli, choisit ses dossiers, et devient votant après avoir reçu la copie.
4. L'hôte peut retirer un nœud.
5. Sous 3 votants, l'écran avertit que la bascule automatique est impossible.

### Écran « Hébergement » dans le bridge

Il affiche :
- l'état : hôte, secours à jour, secours en retard ou hors ligne ;
- l'adresse publique ;
- les deux dossiers, avec un bouton « Changer… » pour chacun ;
- la liste des nœuds, avec leur état et leur retard ;
- le code d'adhésion ;
- les boutons « Passer l'hôte » et « Arrêter ».

Changer un dossier copie les données vers le nouvel emplacement, puis bascule. Le nœud est hors ligne pendant la copie.

### Reprise des données actuelles

La version actuelle du serveur gagne une commande `export`. Elle écrit tout le contenu de Postgres dans un fichier : comptes, équipes, séances, tours, traces, stratégies, chat et tracés. La grappe le relit avec `import`, qui rejoue chaque ligne comme une commande. On peut arrêter le serveur loué ensuite.

## Ce que l'équipe a décidé

- On se passe du serveur loué, pour supprimer son coût et son entretien.
- L'hébergement se fait sur les PC de l'équipe.
- Il y a un hôte attitré, qui peut passer la main.
- Il y a deux dossiers séparés, au choix de chaque nœud.
- La bascule est automatique, sans aucune intervention.
- L'approche est A : un vote à la majorité.

## Laissé à l'exécutant

Ces points sont à régler pendant le développement :
- la version exacte d'`openraft`, et la forme de ses adaptateurs ;
- les délais d'élection : **(choix de Claude)** un battement toutes les 250 ms, et une élection après 1 à 2 s sans nouvelles ;
- le format du code d'adhésion ;
- l'emplacement de `cloudflared` dans l'installateur, et la façon de le relancer.
