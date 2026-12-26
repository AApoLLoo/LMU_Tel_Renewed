# Le Paddock, étape 2 : le mur d'écrans, la régie automatique, les duels

Rédigé le 2026-12-26. Statut : **validé le 2026-12-26**. Les points marqués **(choix de Claude)** n'ont pas été tranchés par Antoine. Plan : [2026-12-26-paddock-etape-2.md](../plans/2026-12-26-paddock-etape-2.md).

Étape 2 sur 3. Prend la suite de [l'étape 1](2026-12-25-paddock-design.md) : les garages, les niveaux Fermé, Discret, Ouvert, et les visites en lecture seule.

## Intention

Suivre plusieurs courses à la fois sans cliquer d'un garage à l'autre, ne pas rater ce qui s'y passe, et savoir où l'on en est face à une équipe que l'on connaît quand on court contre elle.

## Ce qu'Antoine a demandé

- « Naviguer entre plusieurs équipes, voir les courses des autres », de façon créative.
- Il a validé l'idée des trois morceaux : 2 à 4 courses côte à côte, un écran qui saute tout seul là où ça se passe, et un duel affiché quand deux équipes sont dans la même course.

## Buts

1. Voir 1, 2 ou 4 garages en direct sur une page, chacun lisible d'un coup d'œil.
2. Laisser la régie choisir quoi montrer, et toujours dire pourquoi elle le montre.
3. Repérer tout seul qu'une équipe du Paddock est dans ma course, et nous comparer face à face.
4. Ne rien coûter de plus à une équipe regardée quand sa course dure 24 h.

## Non-buts

- La vidéo du jeu : un écran montre le circuit, les écarts et les chiffres, pas l'image.
- Un duel entre deux autres équipes que la mienne.
- Un duel entre deux classes différentes : la carte dit seulement « Dans ta course ».
- Revoir ce que la régie a montré, un commentaire parlé, des alertes sonores.
- Changer les niveaux de l'étape 1.

## Anti-buts

- Un garage Fermé ou Discret qui en montre plus qu'à l'étape 1, à cause du mur ou d'un duel.
- Une régie qui change d'écran sans arrêt, ou sans dire pourquoi.
- Une équipe en course ralentie parce que ses amis ont ouvert un mur.

## Approches

- **A. Des visites allégées, et une régie qui lit les cartes (recommandée).** Chaque écran est une vraie visite en direct, sans l'historique de la course. La régie ne se sert que des cartes, déjà reçues une fois par seconde de chaque garage : elle surveille tout le Paddock sans rien ouvrir de plus.
- **B. Des tableaux de bord complets côte à côte.** Moins à écrire, mais illisible à quatre, et chaque changement d'écran renvoie tout l'historique : environ 0,7 Mo pour 6 h à 40 voitures, 2,8 Mo pour 24 h.
- **C. Des cartes agrandies, sans visite.** Presque gratuit, mais sans circuit ni direct : ce n'est plus un mur.

## Le mur

Un bouton **Mur d'écrans** en haut du Paddock. La page a son adresse, `/paddock/mur`, et se met donc sur un second écran.

```
‹ Paddock     Mur d'écrans    [1] [2] [•4]    Régie auto [•oui]

┌ Vortex · P5 GT3 ───── AUX STANDS ┐ ┌ Écurie du Nord · P2 LMP2 ────────┐
│  (circuit,        Max au volant  │ │  (circuit,        Zoé au volant  │
│   leur voiture    Devant  +3,2 s │ │   leur voiture    Devant  +0,6 s │
│   en évidence)    Derrière 8,1 s │ │   en évidence)    Derrière 4,0 s │
│  Essence 12 tours   reste 6 h 12 │ │                     reste 6 h 12 │
│  [Épingler]            [Visiter] │ │  [Épingler]            [Visiter] │
└──────────────────────────────────┘ └──────────────────────────────────┘
┌ Mon garage ──────────────────────┐ ┌ Léa · essais ──── RECORD 1:47.215 ┐
```

- Un écran montre : le garage, la place dans la classe, le pilote, le temps restant, le circuit avec leur voiture en évidence, les écarts devant et derrière, le dernier et le meilleur tour. Garage Ouvert : aussi l'essence en tours restants et l'usure des pneus.
- Sans la régie, on choisit le garage de chaque écran dans une liste. Ma course peut occuper un écran **(choix de Claude)** : elle vient de mon PC et ne coûte rien.
- **Visiter** ouvre le tableau de bord complet de l'étape 1.
- Le nombre d'écrans, les garages choisis et l'état de la régie sont gardés sur ce PC.

## La régie automatique

Elle remplit les écrans qui ne sont pas épinglés avec les garages où il se passe le plus de choses. S'il y a assez d'écrans pour tout le monde, rien ne bouge : l'écran concerné est seulement mis en évidence.

| Ce qui se passe | Quand | Priorité |
|---|---|---|
| Arrivée | la voiture passe le drapeau à damier | 1 |
| Bagarre | moins de 1 s, dans la même classe, depuis 3 s, en course | 2, ou 1 si les deux sont du Paddock |
| Arrêt aux stands | entrée aux stands en course, jusqu'à 10 s après la sortie | 3 |
| Changement de pilote | un autre pilote prend le volant | 4 |
| Place gagnée ou perdue | dans la classe, en course, hors arrêt | 5 |
| Record personnel | meilleur tour battu | 6 |
| Drapeau jaune | dans leur course | 7 |

- Une bagarre reste intéressante tant qu'elle dure, un arrêt jusqu'à 10 s après la sortie (2 min au plus), les autres évènements 20 s. Un écran garde son garage au moins 12 s, sauf pour une priorité 1 **(durées choisies par Claude, à régler en vrai)**.
- La raison s'affiche sur l'écran : « Bagarre avec Zoé à 0,6 s ».
- Quand rien ne se passe, elle fait le tour des garages qui roulent, un toutes les 30 s.
- Une donnée absente ne déclenche rien. À la première carte reçue d'un garage, rien n'est annoncé : on ne sait pas ce qui vient de changer.
- Un garage Fermé n'a pas de course sur sa carte : la régie ne le montre jamais.

## Le duel

- **Repérage, sans rien demander :** même circuit, même type de séance, temps restant égal à 10 s près, et leur pilote présent dans mon classement, dans ma classe. Si l'une de ces données manque, il n'y a pas de duel.
- **Où :** une ligne « Duel avec Vortex : 12,4 s devant » dans mon onglet Direct, et « Dans ta course » sur leur carte du Paddock. Les deux ouvrent `/paddock/duel/<garage>`.
- **La page du duel**, moi à gauche, eux à droite :
  - l'écart, et ce qu'il gagne ou perd par tour ;
  - la courbe de l'écart, tour après tour ;
  - le rythme : médiane des 5 derniers tours sans arrêt ;
  - les arrêts : nombre, durée de chacun, tours depuis le dernier, prochain arrêt probable avec sa confiance ;
  - si leur garage est Ouvert : essence en tours restants et usure des pneus.
- Tout, sauf la dernière ligne, vient de **mon** classement : ils n'envoient rien de plus. Une équipe Discrète ne montre donc que ce que le jeu me montrait déjà. Une équipe Fermée n'est pas proposée en duel.
- L'écart n'est calculé que si les deux voitures sont dans le même tour. Sinon, la page dit « à 1 tour ». Un calcul sans assez de tours affiche qu'il attend, jamais un chiffre inventé.

## Conception

### Au serveur

- `GarageLive`, la carte, gagne trois champs facultatifs : `ahead` et `behind` (nom du pilote et écart, dans la classe) et `finished`. Le classement du jeu les montre à tous : ils sont permis dès Discret. Une appli de l'étape 1 les ignore, et la sienne reste comprise : il manquera seulement les bagarres.
- Le bonjour d'un écran gagne `light`, facultatif. Avec lui, le serveur n'envoie ni les tours, ni l'historique du plateau, et la voiture 2 fois par seconde au lieu de 5. Le filtre des niveaux passe avant, comme pour toute visite. Un serveur de l'étape 1 l'ignore : le mur marche, en plus lourd.
- Un écran du mur prend une des 4 places du garage, comme une visite. Le nombre de places ne change pas tant que la charge n'a pas été mesurée en jeu.

### À la page

- La connexion d'une visite sort de `pages/Visit.tsx` dans un crochet commun : la visite, le mur et le duel s'en servent.
- `paddock/director.ts` : une fonction pure. Elle reçoit les cartes d'avant, celles de maintenant et l'heure, et rend ce que montre chaque écran et pourquoi. Toute la régie se teste sans écran.
- `paddock/duel.ts` : le repérage et les calculs, purs aussi. Ils reprennent `engine/rivals.ts` (relais, prochain arrêt) et `engine/gapTrend.ts` (évolution de l'écart).
- Les écrans réutilisent la carte du circuit et les écarts de l'onglet Direct.

### La charge visée

- Une visite allégée : 0,23 Mbit/s au plus avec 40 voitures. Une visite complète a été mesurée à 0,25, dont 0,20 pour le classement : le gain est surtout dans l'historique.
- Un changement d'écran : 100 Ko au plus, dessin du circuit compris, quelle que soit la durée de la course.
- Celui qui regarde 4 écrans reçoit moins de 1 Mbit/s.

## Quand ça va mal

- Garage plein : l'écran le dit, garde ce que montre la carte et réessaie toutes les 10 s.
- Un garage se ferme ou disparaît : son écran le dit. La régie passe à un autre ; sans elle, l'écran attend.
- Un PC ne répond plus : l'écran pâlit et reprend tout seul, comme une visite.
- Le rival quitte ma course : la page du duel garde ce qu'elle a et dit qu'il n'est plus dans le classement.

## Comment on saura que ça marche

- La régie : un test par ligne du tableau, plus les durées, l'épingle, les données absentes et deux évènements en même temps.
- Le duel : deux courses sur le même circuit ne sont pas prises pour une seule ; un tour d'écart ; pas assez de tours.
- Les niveaux : la liste de ce qui sort, comparée champ par champ comme à l'étape 1, pour une visite allégée aussi.
- Quatre applis sur ce PC et une page qui montre les quatre, avec le débit mesuré.
- À vérifier avec Antoine : que le jeu donne le même nom de pilote sur deux PC de la même course, et que la régie est agréable à regarder.

## Ce que l'étape 1 n'a pas encore prouvé

Elle n'a pas été essayée en jeu ni entre deux connexions Internet. L'étape 2 s'appuie dessus : un défaut trouvé là se corrige d'abord.
