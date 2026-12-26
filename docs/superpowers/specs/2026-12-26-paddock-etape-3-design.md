# Le Paddock, étape 3 : les plans sous scellés, les défis fantômes, l'ingénieur invité

Rédigé le 2026-12-26. Statut : **décidé par Claude**, à la demande d'Antoine (« Décide tout de toi même »), et développé. Plan : [2026-12-26-paddock-etape-3.md](../plans/2026-12-26-paddock-etape-3.md).

Étape 3 sur 3. Prend la suite de [l'étape 1](2026-12-25-paddock-design.md) (garages, niveaux, visites) et de [l'étape 2](2026-12-26-paddock-etape-2-design.md) (mur, régie, duels).

## Intention

Jouer ensemble sans tout se dire : prouver après coup que son plan était le bon, se mesurer sur un tour même quand on ne roule pas le même jour, et prêter son muret à un ami le temps d'un relais.

## Ce qu'Antoine a demandé

Il a validé trois idées, ainsi décrites :

- **Stratégie sous scellés.** Pendant la course, les autres voient ta voiture mais pas ton plan. À l'arrivée, les plans s'ouvrent et on compare qui avait raison.
- **Défi fantôme.** Tu laisses un tour, les autres essaient de le battre et comparent leur télémétrie, même sur des jours différents.
- **Ingénieur invité.** Une équipe ouvre sa stratégie et son chat à un visiteur, le temps d'un relais.

## Buts

1. Un plan scellé ne change plus, et personne d'autre ne le lit avant l'arrivée.
2. À l'arrivée, chaque plan se compare à ce que l'équipe a vraiment fait, sans rien demander à personne.
3. Un tour laissé dans le Paddock se bat des jours plus tard, même si son auteur a éteint son PC.
4. Un invité aide sur la stratégie et dans le chat, et tout se referme seul à la fin du relais.

## Non-buts

- L'écart au fantôme pendant que l'on roule : la comparaison se fait après le tour.
- Une preuve contre une appli modifiée : ce sont des amis.
- Un classement de saison, des points, des trophées.
- Plusieurs ingénieurs à la fois, ou un ingénieur qui touche aux réglages de la voiture.

## Anti-buts

- Un plan scellé lisible par les autres avant l'heure, même par un détour.
- Un ancien invité qui garde un accès après son relais.
- Un défi qui révèle plus que le tour choisi : ni séance, ni nom du compte du jeu.
- Une note inventée : sans arrêt prévu ni fait, on ne dit pas qui avait raison.

## Approches

**Plans.** A. Le serveur du garage garde le plan et ne le donne qu'une fois ouvert (retenue). B. Chaque PC reçoit une empreinte du plan, puis vérifie. B protège d'un tricheur, mais montre un code à des gens qui se font confiance, et ne sert à rien si le PC est éteint.

**Fantômes.** A. Chaque PC du Paddock garde une copie de chaque tour et la passe aux autres (retenue). B. Le tour reste chez son auteur. B échoue dès que l'auteur éteint son PC, ce qui est le cas normal « un autre jour ».

**Ingénieur.** A. La porte des visites, qui reconnaît le PC invité (retenue). B. Une troisième porte, avec sa propre clé : prévue d'abord, abandonnée, car la clé n'ajoutait rien à l'identité du PC. C. Un membre de plus dans l'équipe : il aurait les anciennes séances et tout le reste, et il faudrait penser à le retirer.

## Les plans sous scellés

Dans l'onglet **Stratégie**, pendant une course, un encart :

```
Sous scellés
Fige ton plan : 5 arrêts, 187 tours. Personne ne le verra avant l'arrivée,
et tu ne pourras plus le changer.                       [Mettre sous scellés]
```

- Ce qui est scellé : le tour de chaque arrêt encore à faire, et le nombre de tours prévu. Pas les pilotes, ni les pneus, ni l'essence.
- Un seul par course. Le plan suivi peut continuer de changer : c'est le scellé qui sera jugé.
- Il faut un plan qui va jusqu'à l'arrivée ; sinon le bouton dit pourquoi il attend.
- Les autres voient sur la carte du garage : « Plan sous scellés depuis le tour 3 ». Un garage Fermé ne dit rien.
- **Il s'ouvre tout seul** quand la voiture passe le drapeau (ou abandonne, ou que la séance finit), ou quand une autre séance commence. On peut l'ouvrir avant, à la main.

La page **Les plans** (`/paddock/plans`) montre chaque garage, plan au-dessus, course faite au-dessous :

```
Vortex · P2 GT3 · Le Mans
prévu  ───────┃────────┃────────┃────────  187 tours
fait   ──────┃─────────┃────────┃───────   185 tours
3 arrêts prévus, 3 faits, à 1,3 tour près. 2 tours de moins que prévu.
```

- Le premier de la page est le plan le plus juste : d'abord le nombre d'arrêts, puis l'écart moyen par arrêt, puis le nombre de tours. Il porte la mention « Le plan le plus juste ». Il n'y en a pas s'il n'y a pas deux plans terminés à comparer.
- Un arrêt fait avant le scellé ne compte pas. Un plan ouvert avant l'arrivée montre où il en est, sans note.
- Le garage doit être là : son plan est chez lui. On le voit tant que cette course fait partie de ce que ses visiteurs voient (depuis sa dernière séance).

## Les défis fantômes

Un bouton **Défis** en haut du Paddock ouvre `/paddock/defis`.

- **Lancer un défi :** choisir l'un de ses meilleurs tours enregistrés, un par circuit et par classe. Le tour part chez les autres.
- **Relever un défi :** l'appli propose d'elle-même mon meilleur tour sur le même circuit et dans la même classe. Un clic l'envoie. On n'envoie un autre tour que s'il bat le précédent, qu'il remplace.
- **Comparer :** le classement du défi, et deux tours l'un contre l'autre dans l'écran de Télémétrie déjà connu (relief, virages, courbes).
- **Retirer :** chacun retire son tour ; retirer un défi retire aussi ses réponses, partout.

Règles :

- Un tour doit être valide, chronométré, avec sa télémétrie enregistrée. Il part avec : le nom dans le Paddock, le circuit, la classe, la voiture, le temps, la date, la télémétrie. Rien d'autre.
- 10 défis à la fois dans un Paddock, un tour par PC et par défi. Un tour pèse environ 0,2 à 0,35 Mo.
- Chaque PC présent garde tous les tours et les passe à ceux qui ne les ont pas : un ami absent les trouve en revenant, même si l'auteur est parti.
- Un tour retiré le reste : la nouvelle est gardée 30 jours, comme les départs du Paddock.
- Quitter le Paddock efface de ce PC les tours de ce Paddock. Mes tours d'origine restent dans mes séances.
- La liste ne passe entre deux PC que si elle a changé.

## L'ingénieur invité

Sur la carte d'un garage présent, le chef (ou le pilote seul) a un bouton **Inviter au muret**. Si ce garage a plusieurs PC, il choisit lequel.

```
Léa est à ton muret jusqu'à la fin du relais                    [Arrêter]
```

- L'invité voit, dans sa visite, l'onglet **Stratégie** et le **Chat**, et peut y écrire. Ses changements portent « Léa (invité) ».
- Il ne voit pas plus que ça : ni anciennes séances, ni réglages de la voiture si on ne les montre pas. Le niveau du garage n'y change rien : inviter suffit, même Fermé.
- **Le temps d'un relais :** invité pendant que la voiture roule, il part à la prochaine sortie des stands. Invité quand elle est aux stands ou au garage, il reste pendant tout le relais suivant. Une nouvelle séance, voiture en piste, met fin aussi.
- **Arrêter** coupe tout de suite. Une seule invitation à la fois : la nouvelle remplace l'ancienne.
- Tout le Paddock voit « Léa est au muret » sur la carte du garage. Un garage Fermé ne le dit à personne d'autre que Léa.
- Mon tableau de bord dit aussi quand le muret d'un autre m'attend.
- L'accès est lié au PC invité, dont l'identité est prouvée par la liaison. Il ne passe pas à un autre PC, même avec le même texte.

Le **chat** n'avait encore aucun écran. Il arrive ici, dans le tableau de bord : un bouton en bas à droite, avec le nombre de messages non lus. On le voit en équipe, site en ligne compris, et seul dès que quelqu'un est venu au muret. Le dernier message lu est gardé sur chaque PC : ce qui arrive pendant que je suis sur une autre page compte comme non lu.

## Conception

- **Serveur.** Migration `0007` : table `seals` (une ligne par course) ; `0008` : table `engineers` (une ligne par équipe). Les deux passent par `store`, donc suivent la course chez tous les PC de l'équipe, et survivent à un changement d'hôte. La tâche de l'équipe, qui lit déjà chaque image du classement, ouvre le scellé à l'arrivée et ferme l'invitation à la sortie des stands.
- **Carte.** `GarageCard` gagne `seal` et `engineer`, facultatifs. Le plan n'y entre qu'une fois ouvert : rien d'autre ne sort du serveur, donc il n'y a pas de détour à surveiller.
- **Porte de l'ingénieur.** `/visite`, la même que pour tous. L'appli du garage écrit elle-même dans chaque demande quel PC demande, d'après la liaison : ce que le visiteur en dit est écrasé. Pour le PC invité, même liste fermée d'adresses et même filtre qu'un garage Ouvert, sauf la stratégie et le chat. Le droit est relu à chaque message et plusieurs fois par seconde : la ligne effacée, l'écran est coupé.
- **Fantômes.** Dans l'appli seule (`paddock/ghosts.rs`) : `%APPDATA%\NMFS\fantomes\`, une liste et un fichier compressé par tour. Le serveur ajoute seulement une lecture : mes meilleurs tours par circuit et par classe.
- **Site.** `engine/sealed.ts` (comparaison pure), `/paddock/plans`, `/paddock/defis`, `/paddock/defis/<défi>`, l'encart de l'onglet Stratégie, le chat, l'invitation.

## Quand ça va mal

- **L'appli est fermée avant l'arrivée :** le scellé reste fermé jusqu'à la séance suivante, ou jusqu'à « Ouvrir maintenant ».
- **Un tour reçu est illisible ou trop gros :** il n'est pas gardé, et sera redemandé à un autre PC.
- **Un tour manque encore :** le défi dit « le tour arrive », sans le compter dans le classement.
- **Le dossier des fantômes est illisible :** les défis restent vides avec une phrase ; le reste du Paddock marche, le fichier n'est pas réécrit.
- **L'invité perd sa liaison :** il retrouve sa place en revenant, tant que le relais n'est pas fini.
- **Une appli de l'étape 1 ou 2 dans le Paddock :** elle ne voit ni scellés, ni défis, ni invitation, et tout le reste marche.

## Comment on saura que ça marche

- Tests : contenu d'une carte avec un plan scellé (aucun chiffre du plan) ; ouverture à l'arrivée, une fois ; trois PC, l'auteur part, le troisième arrive et reçoit le tour ; un autre PC avec le texte de l'ingénieur est refusé ; l'invité est coupé à la sortie des stands.
- Essai avec 5 vraies applis et de fausses courses, images à l'appui.
- Mesure : la carte d'un garage reste sous 1,5 Ko, une visite légère sous 0,23 Mbit/s à 40 voitures.
- Reste à vérifier avec Antoine : en jeu, deux PC, deux connexions Internet.

## Choix de Claude

1. Le plan scellé ne contient que les tours des arrêts et le total : c'est ce qui se juge.
2. « Qui avait raison » se lit sur les arrêts, pas sur la place : une place dépend des autres.
3. Pas de preuve contre une appli modifiée, pour les plans comme pour les fantômes.
4. Un défi compare des tours, pas des conditions : météo et gommes ne sont pas égalisées.
5. L'invitation finit à la sortie des stands, un drive-through compris.
6. Une seule porte pour les visiteurs et pour l'ingénieur.

## Mesures (26/12/2026, 5 applis sur ce PC, 40 voitures)

- Carte d'un garage : 0,9 Ko, 1,1 Ko avec un plan scellé.
- Visite légère : 0,225 Mbit/s ; visite complète : 0,26 Mbit/s.
- Un tour du Mans avec sa télémétrie : 1,65 Mo de texte, compressé avant de partir.
