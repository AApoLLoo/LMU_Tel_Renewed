# L'appli de course : Direct, Stratégie, Télémétrie

Direction validée le 24/12/2026 sur maquette cliquable. Remplace l'identité et les onglets de
`2026-12-12-refonte-ui-design.md`, la disposition du muret de `2026-12-15-muret-v2-design.md` et l'écran Traces de
`2026-12-18-analyse-traces-design.md` ; leurs calculs restent valables.

## Pourquoi

Pilotes et ingénieurs ouvrent la même appli. Elle doit donner envie, se lire en un coup d'œil, permettre de vraiment
construire une stratégie (avant et pendant la course) et montrer toute la télémétrie que le bridge enregistre déjà.

## Ce qui ne change pas

- Le serveur, le protocole et la base : le plan partagé est un JSON que le serveur ne lit pas, les scénarios y vont.
- Les moteurs de calcul du muret (carburant, sorties de stand, rivaux, pluie, neutralisation).
- Aucune information du muret actuel ne disparaît.

## Identité

Chakra Petch et JetBrains Mono, bleu nuit, tricolore. Panneaux plats `#0a101d`, filet fin, rayon 14 px. L'italique est
réservé aux grands chiffres et au nom de l'équipe. Pas de capitales espacées, pas de lueur, pas de bord coloré à gauche.
Couleurs de pilote par défaut : `#4f86ff #c98500 #00a3b4 #d0427e`, lisibles par un daltonien ; le nom accompagne toujours
la couleur. Vert, rouge, ambre et bleu pluie gardent leur sens et ne décorent jamais.

**Signature : le bandeau de course.** Sous l'en-tête, sur tous les écrans : la course entière, son ciel du jour à la nuit,
les relais aux couleurs des pilotes, « maintenant », la pluie prévue, les neutralisations, les arrêts probables des rivaux
et la fin de conduite. Un clic y choisit un relais, sur n'importe quel écran. Sans données, il n'apparaît pas.

## Écrans

Six onglets : Direct, Stratégie, Télémétrie, Classement, Analyse, Direction de course. La carte entre dans Direct ; un
onglet « Carte » gardé en mémoire ouvre Direct.

### Direct
Décision ou appels en haut ; puis la piste en grand avec position, écarts devant et derrière, tour et arrivée ; à droite le
prochain arrêt et « et si on rentre ». Dessous : carburant, pneus, rivaux ; puis relais à venir et tendances.

### Stratégie
- **Scénarios** côte à côte sur le même axe d'heures. Le premier est le plan suivi. Chacun donne ses tours, ses arrêts, ses
  trains de pneus et son écart en secondes avec le plan suivi.
- Tirer le bord d'un relais change sa longueur ; l'envoi à l'équipe se fait au relâcher. Panneau du relais : pilote,
  longueur, pneus. Tout est aussi faisable au clavier (− / +, flèches).
- Créer : dupliquer, ou « Proposer », qui calcule des variantes (pneus gardés un relais sur deux, doubles relais, économie
  juste suffisante pour un arrêt de moins). Une variante sans intérêt possible n'est pas proposée.
- « Suivre ce plan » recopie ses relais **à venir** dans le plan de l'équipe ; les relais courus ne bougent jamais.
- **Avant la course** : sans voiture en piste, on prépare tout depuis les réglages (durée, heure de départ, temps au tour,
  consommations, voie des stands, usure). Dès que le bridge envoie, les mesures remplacent les réglages.
- **Hypothèses** : consommation, usure et voie des stands se bougent pour voir l'effet ; rien n'est enregistré.
- Alertes par scénario : pilote au-dessus du maximum ou sous le minimum, pneus au-delà de l'allocation.
- Restent dessous : temps de volant, table des relais avec notes, bilan prévu contre réel, calculateur.

Calcul : tour par tour ; temps = rythme de base + usure × âge des pneus + coût de l'économie ; un arrêt coûte la voie plus
le temps immobile du jeu (ou l'estimation). C'est une estimation pour **comparer** des plans, pas une prédiction du résultat.

### Télémétrie
- Le tour en relief : hauteur = vitesse, couleur = temps perdu ou gagné. On tourne à la souris ou aux flèches, on rejoue.
- Les courbes de tous les canaux enregistrés, par famille : Pilotage, Moteur, Pneus, Freins, Châssis, Aéro. Pour les canaux
  à quatre roues : les quatre ensemble, ou une roue contre la référence. Un seul curseur pour relief et courbes.
- Les virages triés par temps perdu, avec la cause ; un clic y amène le curseur.
- S'ouvre sans séance en cours, sur la dernière séance enregistrée.
- Un canal que le jeu n'a pas rempli (tout à zéro) est annoncé « pas de donnée », jamais tracé comme une vraie valeur.

## Approches écartées

- Une bibliothèque 3D : un gros téléchargement pour un ruban que le canvas 2D dessine.
- Des scénarios stockés dans une nouvelle table : il faudrait migrer le serveur, pour rien de plus.
- Tout dans la fenêtre du bridge : le site doit rester servi par le serveur.

## Règles

Aucun chiffre inventé : manquant = « — ». Focus visible, cibles d'au moins 32 px (40 px pour les actions), mouvement coupé
si le système le demande. Lisible de 1024 px à 2560 px de large ; les écrans défilent s'ils manquent de hauteur.

## Plan

1. Thème commun (site), en-tête, bandeau de course partagé, onglets.
2. Direct : piste en grand et nouvelle disposition.
3. Stratégie : `engine/scenario.ts` (simulation, variantes) et `strategy/plan.ts` (scénarios), testés d'abord ; puis l'écran.
4. Télémétrie : catalogue de canaux et ré-échantillonnage, testés d'abord ; relief, courbes, virages.
5. Bridge : mêmes polices et couleurs.
6. Captures en 1280 et 2560 sur la démo, puis relecture et corrections.
