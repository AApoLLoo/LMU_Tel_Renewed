# Le Paddock : un lobby privé entre équipes

Rédigé le 2026-12-25. Statut : **à valider par Antoine**. Les points marqués **(choix de Claude)** n'ont pas été tranchés par lui.

Étape 1 sur 3. S'appuie sur la liaison entre PC de la [course en équipe](2026-12-25-trois-modes-design.md) et prend la suite du [partage direct](2026-12-25-partage-direct-design.md).

## Intention

Se retrouver entre équipes que l'on connaît, passer de l'une à l'autre et regarder leurs courses, sans quitter la sienne.

## Ce qu'Antoine a demandé

- Un lobby où l'on navigue entre plusieurs équipes et où l'on voit leurs courses.
- Quelque chose de créatif.
- Un Paddock **privé** : on y entre avec un code, il n'est pas ouvert à tous.

## Les trois étapes

1. **Ce document :** le Paddock, les garages, les visites.
2. [Le mur d'écrans, la régie automatique, les duels](2026-12-26-paddock-etape-2-design.md).
3. [Les stratégies sous scellés, le défi fantôme, l'ingénieur invité](2026-12-26-paddock-etape-3-design.md).

Chaque étape s'installe et sert seule. Les étapes 2 et 3 ont leur propre conception.

## Buts

1. On crée un Paddock ou on en rejoint un avec un code, une seule fois. L'appli y revient à chaque lancement.
2. Un garage par pilote seul, et un seul garage par course en équipe, quel que soit le nombre de ses PC présents.
3. Chaque garage montre en direct où en est sa course. « Visiter » ouvre son tableau de bord en lecture seule.
4. Chacun choisit ce que les autres voient, et un rival n'apprend rien que le jeu ne lui montre déjà si on ne le veut pas.
5. Pendant une visite, ma course et mes tours continuent de s'enregistrer.

## Non-buts

- Un annuaire public, des inconnus, de la modération.
- Un chat entre équipes.
- Voir une équipe dont aucun PC n'est allumé : son garage montre seulement quand on l'a vue.
- Exclure quelqu'un : pour écarter une personne, on crée un autre Paddock et on donne le nouveau code aux autres.
- Être dans deux Paddocks à la fois.
- Le mode **Serveur en ligne**, dont le site ne vient pas de ce PC.

## Anti-buts

- La stratégie, le chat, le setup ou les anciennes séances d'une équipe visibles sans son accord.
- Un visiteur qui change quelque chose.
- Le secret d'une course qui sort de l'équipe.
- Des saccades en jeu à cause des visiteurs.
- Des données qui passent par un serveur.

## Approches

- **A. Entre PC, avec un code (choisie par Antoine).** Rien à payer, on sait qui regarde. Il faut qu'un PC de l'équipe regardée soit allumé et qu'une liaison directe soit possible.
- **B. Lobby public avec un serveur annuaire.** On y découvre des inconnus, mais il faut l'héberger, le modérer, et des inconnus verraient l'adresse Internet de chacun.
- **C. Plusieurs codes de partage à la fois.** Presque rien à écrire, mais un partage meurt quand on le quitte, ignore les courses en équipe et n'a pas d'écran pour comparer.

## L'écran

Un bouton **Paddock** en haut du tableau de bord, toujours visible, en mode Seul et en Course en équipe. Tout se passe dans la grande page, rien dans le panneau repliable **(choix de Claude)** : l'onglet « Partage » y était difficile à trouver.

```
‹ Mon tableau de bord          Paddock « Les potes du Mans »   [Inviter] [Quitter]

Mon garage : Antoine, seul      visible par 5 pilotes   ( Fermé | Discret |•Ouvert )

┌ Vortex ──────────────┐ ┌ Léa ─────────────────┐ ┌ Écurie du Nord ──────┐
│ Course, Le Mans      │ │ Essais, Monza        │ │ Vue hier à 21:40     │
│ P5 en GT3 sur 14     │ │ Meilleur 1:47.215    │ │                      │
│ Max au volant        │ │                      │ │                      │
│ reste 6 h 12         │ │                      │ │                      │
│ [Visiter]            │ │ [Visiter]            │ │                      │
└──────────────────────┘ └──────────────────────┘ └──────────────────────┘
```

- Avant d'être dans un Paddock : « Ton nom », puis **Créer un Paddock** (avec un nom) ou coller un code et **Rejoindre**.
- Ordre des garages : ceux qui roulent, puis ceux qui sont là, puis les absents. Un garage absent depuis 30 jours disparaît.
- « Aux stands » et « Drapeau jaune » s'affichent sur la carte.
- Une visite a son adresse, `/paddock/<garage>`, avec un bandeau « Tu visites Vortex » et **Retour au Paddock**. Seuls les onglets qui ont quelque chose à montrer sont là.
- Dans « Télémétrie », mes séances restent proposées à côté des leurs, marquées « Moi », comme dans le partage actuel.

## Ce que voient les autres

| Donnée | Fermé | Discret | Ouvert |
|---|---|---|---|
| Nom du garage, présence | oui | oui | oui |
| Circuit, type de séance, temps restant, météo | non | oui | oui |
| Classement, tours et arrêts de toutes les voitures, pilote au volant | non | oui | oui |
| Carburant, énergie, pneus, freins, dégâts, pédales | non | non | oui |
| Traces des tours, entraînement | non | non | dernière séance et suivantes |
| Valeurs du setup, fichiers de setup | non | non | si on les coche |
| Stratégie, chat, anciennes séances | non | non | non |

**Discret** se limite à ce que le classement du jeu montre à tout le monde. C'est le niveau à choisir face à une équipe rivale : le carburant et l'usure suffisent à deviner une stratégie.

- **Pilote seul :** Ouvert en entrant, comme le partage actuel **(choix de Claude)**.
- **Course en équipe :** Fermé tant que le chef de l'équipe ne l'a pas ouvert **(choix de Claude)**, car il décide pour tous. Son choix et le nom du garage sont gardés dans les données de la course : ils survivent à un changement d'hôte. Les autres pilotes voient le niveau sans pouvoir le changer. Le chef est celui qui a ouvert ou relancé la course.
- **Nom du garage :** celui du pilote quand il est seul. En équipe, le chef le choisit ; sinon « Équipe de » suivi de son nom.
- **Setup :** jamais montré en Course en équipe. Seul, chacun coche ce qu'il montre, comme aujourd'hui.
- Passer à un niveau plus fermé agit tout de suite : les visites en cours sont coupées et repartent avec ce qui reste permis.

Le filtre est au serveur, pas à l'écran. Il liste ce qui passe : une donnée ajoutée plus tard reste cachée tant qu'on ne l'a pas inscrite.

## Conception

### Les liaisons

- `team/mesh.rs` fait déjà tout le travail : clé gardée, code, liaison directe ou rien, rappel des PC absents, une question par seconde. Il devient commun aux deux, avec le type de réponse et le protocole en paramètres. La course en équipe ne change pas de comportement.
- Le Paddock a **sa propre clé** par PC. Celle de l'équipe ne peut pas servir : un PC peut être dans une course et dans le Paddock en même temps, et une clé ne se connecte qu'une fois au rendez-vous.
- Le code commence par `PADDOCK-`. Il reste le même. Clé et secret vont dans le gestionnaire d'identification de Windows, jamais dans le journal ni dans `config.json`.
- `%APPDATA%\NMFS\paddock.json` garde les PC connus : identité publique, nom, dernière fois vus. On retrouve ainsi le Paddock même si celui qui a donné le code est absent. La première entrée demande que l'auteur du code soit là.
- 24 PC au plus **(choix de Claude)**, à vérifier en mesurant la charge.

### Un garage

- Chaque PC répond une fois par seconde avec les PC qu'il connaît et sa **carte** : identité et nom du garage, niveau, circuit, type de séance, classe, places, pilote, temps restant, stands, meilleur et dernier tour. Moins de 1 Ko.
- Les PC d'une même course donnent la même identité de garage, et la page n'en montre qu'un. Une visite passe par n'importe lequel d'entre eux, et par un autre si la liaison tombe.
- **L'identifiant d'une course est aussi la clé qui signe les accès de l'équipe : il ne sort jamais.** L'identité du garage et la clé de sa porte sont deux empreintes différentes de cet identifiant. Un accès de visiteur n'ouvre donc rien chez l'équipe, et reste bon quand l'hôte change.

### La porte

- `guest.rs` a déjà une porte en lecture seule. Elle reçoit le niveau, et le niveau Discret n'envoie ni la voiture, ni les consommations et l'usure notées dans les tours et les moyennes, ni le carburant des voitures du classement. Des données lues par l'adresse web du jeu, il ne garde que les prévisions météo et les contacts.
- En course en équipe, l'hôte sert cette porte. Un PC de l'équipe qui n'est pas l'hôte transmet la demande par la liaison de l'équipe.
- Une nouvelle migration `0006` ajoute le nom et le niveau du garage à l'équipe. Toute l'équipe doit donc avoir la même version, comme aujourd'hui.

### La page

- L'appli répond sur `/pc/paddock` (état, créer, rejoindre, quitter, régler son garage), et sur `/pc/garages/<garage>/api` et `/ws` pour une visite. Comme `/pc/strategies`, ces adresses n'existent que sur ce PC. Elles demandent en plus le jeton de la page, car l'état contient le code.
- La page de visite est le tableau de bord actuel, avec une autre adresse et `readOnly`. Le code affiché vient toujours de mon appli, jamais du PC visité. Ce choix prépare le mur d'écrans : plusieurs visites tiennent dans une page.

### La charge

Mesuré sur la course de démo : 1,5 Ko par relevé de voiture, 20 fois par seconde, et 0,6 Ko par voiture du plateau, 2 fois par seconde. Avec 40 voitures, un visiteur coûterait environ 0,65 Mbit/s d'envoi.

- Les visiteurs reçoivent la voiture 5 fois par seconde et le plateau 1 fois : environ 0,3 Mbit/s.
- 4 visiteurs à la fois par garage **(choix de Claude)**. Le suivant lit « Garage plein ».

### Ce que devient « Partage »

Le Paddock fait tout ce que fait l'onglet **Partage**, y compris les fichiers de setup. Garder les deux embrouillerait : la dernière tâche de l'étape 1 déplace les setups dans le Paddock et retire « Partage » **(choix de Claude)**. Les codes `NMFS-…` ne marchent alors plus.

## Quand ça va mal

- Pas de liaison directe possible avec un PC : la carte le dit, les autres restent visibles.
- L'équipe visitée change d'hôte : la page attend, puis reprend toute seule.
- Le garage se ferme pendant une visite : retour au Paddock avec une phrase qui le dit.
- `paddock.json` illisible : l'appli le dit et ne l'écrase pas.
- Le Paddock ne démarre pas : le reste de l'appli marche comme sans lui.

## Vie privée

Tous les PC d'un Paddock sont reliés deux à deux : chacun peut donc connaître l'adresse Internet des autres. L'écran le dit avant de créer ou de rejoindre. Être dans un Paddock montre aussi quand l'appli est ouverte, même garage fermé.

## Comment on saura que ça marche

- Trois applis sur ce PC, chacune avec ses données : un pilote seul et une équipe de deux. Deux garages, et la visite de l'équipe continue quand son hôte s'arrête.
- Pour chaque niveau, un test compare tout ce qui sort à la liste permise, y compris un champ nouveau.
- Le jeton d'un visiteur est refusé partout sur le vrai serveur de l'équipe.
- Une course en jeu avec 4 visiteurs, sans perte d'images notable : avec Antoine.
- Deux connexions Internet différentes : avec un ami.
