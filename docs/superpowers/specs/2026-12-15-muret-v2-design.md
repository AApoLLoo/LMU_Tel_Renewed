# Muret, deuxième version : décider en un coup d'œil, simuler avant d'agir

Rédigé le 2026-12-15. C'est le premier des trois chantiers de l'outil complet. Les deux suivants sont les Relais (le plan contre le réel) puis l'Analyse des traces.

L'équipe a délégué les choix : « fais ce qui te semble le plus cohérent ». Les points marqués **(choix de Claude)** sont donc à relire.

## Intention

Le Muret actuel montre surtout des valeurs à l'instant. L'équipe n'est pas convaincue : « il manque beaucoup de choses ».

L'ingénieur doit pouvoir répondre en quelques secondes à quatre questions :
- Quand s'arrêter ?
- Que se passe-t-il si on s'arrête maintenant ?
- Qui nous menace ?
- La voiture et le rythme tiennent-ils ?

Il doit pouvoir y répondre sans quitter l'écran, et sans perdre l'historique quand il recharge la page.

## Buts

1. **La frise de course.** Une seule bande, de maintenant jusqu'au drapeau, qui montre :
   - nos arrêts prévus ;
   - les derniers tours possibles avec le carburant, l'énergie et les pneus ;
   - les bandes de pluie prévues ;
   - les arrêts probables des rivaux de la classe ;
   - la fin du temps de conduite du pilote en piste ;
   - les neutralisations passées.
2. **« Et si on rentre ? »** Trois colonnes : ce tour, le suivant, et dans 2 tours. Pour chacune :
   - la position prévue en sortie des stands (générale et classe) ;
   - les voitures autour, avec leurs écarts ;
   - le carburant et l'énergie à remettre ;
   - la durée de l'arrêt ;
   - le temps perdu par rapport au plan.
3. **Le tableau des menaces.** Les rivaux de la classe à portée d'un arrêt. Pour chacun :
   - l'écart ;
   - les tours depuis son dernier arrêt ;
   - son prochain arrêt probable, avec une confiance (haute, moyenne ou basse) ;
   - une lecture : « undercut possible », « risque d'undercut », « overcut » ou « hors de portée ».
4. **Les tendances.**
   - L'écart avec les voitures devant et derrière sur les 10 derniers tours, en courbe.
   - Notre rythme corrigé du carburant.
   - Pour les pneus, roue par roue : les trois couches de température comparées à la plage idéale, la dérive de pression, l'usure par tour et les tours restants.
5. **Carburant et énergie par tour.** Les 8 derniers tours comparés à l'objectif du plan, en barres. Le message « économiser X % par tour » existe déjà et reste.
6. **Un historique qui survit au rechargement.** Le serveur garde l'historique de chaque voiture de la séance : le temps de chaque tour et chaque passage aux stands. Il l'envoie au site à la connexion.

## Non-buts

- Pas de simulation de toute la course tour par tour pour chaque voiture. Les projections restent simples : le rythme récent de chaque voiture, plus les pertes aux stands.
- On ne devine pas le carburant des rivaux : le jeu ne le donne que pour notre voiture.
- On ne change pas le style : le look actuel reste (Chakra Petch, panneaux ardoise, bande tricolore).
- Les Relais et l'Analyse sont les chantiers 2 et 3.

## Anti-buts

- **Un écran plus chargé et plus lent à lire qu'avant.** La décision reste en haut, et le détail est en dessous.
- **Une prévision affichée comme une certitude.** Toute prévision sur un rival montre sa confiance. Sans au moins un arrêt observé, sa confiance est basse.
- **Un calcul lourd qui fait ramer l'écran** à chaque paquet de données (2 par seconde). Les calculs se font une fois par tour, ou sur des données échantillonnées.

## Approches envisagées

- **Historique des rivaux dans la page seulement.** C'est simple, mais un rechargement ou un ingénieur qui arrive en cours de course part de zéro. Écartée.
- **Historique tenu par le serveur, à partir des données de classement qu'il reçoit déjà.** C'est l'approche **retenue (choix de Claude)**. Le serveur voit déjà toutes les voitures 2 fois par seconde. Il note les tours et les passages aux stands, les enregistre en base et les envoie dans l'instantané initial. Plus tard, l'hébergement d'équipe répliquera ces données comme les autres.
- **Historique tenu par le bridge.** Écartée : le bridge du pilote change à chaque relais.

## Conception

### Données : l'historique des voitures (serveur)

- **Deux nouvelles tables :**
  - `field_laps (session_id, vehicle_id, lap, driver, class, lap_time, pit)` : une ligne par tour bouclé par chaque voiture ;
  - `field_stops (session_id, vehicle_id, lap, pit_in_s, pit_out_s)` : une ligne par passage aux stands, avec l'heure de séance à l'entrée et à la sortie.
- **Repérage :**
  - un nouveau tour d'une voiture se voit quand son compteur de tours augmente ;
  - un arrêt se voit quand `in_pits` passe de faux à vrai, puis l'inverse.
- **Arrêts manqués.** Pendant notre changement de pilote, aucun bridge n'envoie de données, et le passage aux stands d'un rival peut donc ne pas être vu. Le compteur d'arrêts du jeu (`pit_stops`) sert de filet. S'il augmente sans qu'on ait vu le passage, on enregistre un arrêt au tour où le compteur a changé, sans heures d'entrée ni de sortie.
- **Tour passé par les stands.** Le champ `pit` d'un tour vaut vrai si la voiture a été vue aux stands pendant ce tour. Ces tours sont exclus du rythme.
- **Démo.** La course de démo simule des arrêts de rivaux, avec des relais de longueurs différentes selon la classe, et envoie `FieldLap` et `FieldStop`. Ainsi, la frise, les menaces et « Et si on rentre ? » se voient sans le jeu.
- **Identité d'une voiture :** `id` du jeu plus le nom du véhicule. **(Choix de Claude)** Si un même `id` change de véhicule, on considère que c'est une autre voiture.
- **Transmission :**
  - l'instantané du site (`Snapshot`) gagne `field_history: { laps, stops }` pour la séance en cours ;
  - deux nouveaux événements, `FieldLap` et `FieldStop`, l'actualisent ensuite.
- **Volume :** 60 voitures × 400 tours = 24 000 lignes pour 24 h. C'est négligeable.

### Moteurs de calcul (site, fonctions pures, testées)

- **`rivalStints(history, vehicleId)`** donne les relais passés d'une voiture : sa longueur en tours, son rythme médian et la durée de l'arrêt.
- **`nextStop(rival, currentLap)`** donne le tour probable du prochain arrêt : le dernier arrêt plus la longueur médiane de ses relais. La confiance vaut :
  - haute avec 2 relais ou plus, quand leurs longueurs varient de 2 tours au plus ;
  - moyenne avec 1 seul relais ;
  - basse sans arrêt observé. Dans ce cas, **(choix de Claude)** on utilise la longueur de relais médiane de sa classe, ou à défaut la nôtre.
- **`pitWhatIf(field, history, plan, lapsFromNow)`** projette chaque voiture à `lapsFromNow` tours, avec son rythme récent médian. Il ajoute à la nôtre la durée de l'arrêt (moteur `pitStop` existant) et la perte dans la voie des stands (`pitLaneLoss`), puis il classe. Le résultat donne :
  - nos positions ;
  - les 2 voitures juste devant et les 2 juste derrière, avec leurs écarts ;
  - le carburant et l'énergie à remettre ;
  - la durée de l'arrêt ;
  - le temps perdu par rapport au plan.
- **`threatOf(rival, me)`** applique ces règles :
  - **undercut possible** : le rival est devant, à moins d'une perte d'arrêt plus 5 s, et son arrêt probable vient après le nôtre ;
  - **risque d'undercut** : le rival est derrière, à portée, et son arrêt probable vient avant le nôtre ;
  - **overcut** : c'est l'inverse ;
  - sinon, **hors de portée**.
- **`fuelCorrectedPace(laps)`** corrige chaque temps au tour du carburant embarqué. **(Choix de Claude)** La correction est de 0,03 s par litre, une constante réglable dans `engine/constants.ts`. On ne la mesure pas.
- **`tyreTrend(samples)`** calcule, par roue, l'écart de chaque couche avec la température idéale, la pente de la pression par tour, l'usure par tour et les tours restants. L'usure reprend le moteur `tyreWear`.

### Écran

L'ordre de lecture va du haut vers le bas. On garde la grille actuelle et le style actuel.

1. **Bandeau de décision et appels**, inchangés.
2. **Trois colonnes :**
   - **Course** : le bloc actuel ;
   - **Et si on rentre ?** : remplace « Prochain arrêt ». Il garde le prochain arrêt prévu en titre, puis les trois colonnes ;
   - **Carburant et énergie** : le bloc actuel, plus les barres par tour.
3. **La frise de course**, sur toute la largeur. Elle remplace la bande actuelle (`RaceStrip`) en gardant la sélection d'un relais au clic et au clavier. Chaque couche est une ligne fine :
   - nos relais ;
   - les limites (carburant, énergie, pneus) ;
   - la pluie ;
   - les rivaux ;
   - les pilotes ;
   - les neutralisations.

   Une légende courte accompagne la frise.
4. **Trois colonnes :**
   - **Menaces** ;
   - **Écarts et rythme** : les courbes ;
   - **Pneus** : la grille des 4 roues.
5. **Relais à venir**, inchangé.

**(Choix de Claude)** Les courbes sont dessinées en SVG simple, sans nouvelle dépendance, comme la carte.

## Ce que l'équipe a décidé

- On fait les trois chantiers dans l'ordre : Muret, Relais, Analyse.
- Le contenu du Muret reprend ce qui a été proposé : la frise, « Et si on rentre ? », les menaces, les tendances, et le carburant et l'énergie par tour.
- Les choix d'écran et de conception sont délégués à Claude.

## Laissé à l'exécutant

- Le découpage exact des composants.
- Les couleurs des couches de la frise, prises dans la palette existante.
- Les seuils d'affichage des écarts de température des pneus.
