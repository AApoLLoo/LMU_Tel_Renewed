# Analyse des traces : le dernier tour contre la référence

## Pourquoi

Le bridge enregistre la trace de chaque tour : vitesse, gaz, frein, volant, rapport et position, tous les 2 m (0,5 m en courbe). Le serveur les garde, mais le site ne les montre nulle part.

Pendant la course, l'ingénieur veut voir d'un coup d'œil où le pilote en piste perd du temps sur le dernier tour, et pourquoi. Entre les séances, il veut pouvoir comparer deux tours de son choix.

## Approches

1. **Suivi en direct (retenu, avec le sélecteur).** Le dernier tour est comparé automatiquement à la référence :
   - la perte cumulée au fil du tour ;
   - les virages où le temps se perd, avec la raison.
2. **Analyse entre séances seule** : deux tours choisis à la main. Plus profond, mais rien ne se met à jour pendant la course.

L'utilisateur a choisi le 1 plus un sélecteur, qui permet aussi le 2.

## Conception

- **Un onglet « Traces »**, après Analyse.
- **Par défaut :**
  - le tour comparé est le dernier tour enregistré de la séance en cours ; il suit les nouveaux tours tant que « Suivre le dernier tour » est coché ;
  - la référence est le meilleur tour valide enregistré de la séance, autre que le tour comparé.
- **Le sélecteur.** Le tour et la référence se choisissent chacun par séance de l'équipe et par tour. Les séances sur le même circuit passent en premier.
- **Le calcul**, en fonctions pures dans `engine/traces.ts` :
  - le temps au fil du tour s'obtient en intégrant la distance par la vitesse, puis en le recalant sur le temps du tour ;
  - les deux tours sont ré-échantillonnés tous les 5 m sur leur distance commune ;
  - l'écart cumulé = temps du tour − temps de la référence, au même point ;
  - les virages sont pris sur la référence : chaque creux de vitesse d'au moins 20 km/h. Un virage va du pic de vitesse qui le précède au pic qui le suit ;
  - pour chaque virage : le temps perdu ou gagné, l'écart du point de freinage (en m), de la vitesse minimale (en km/h) et du point de remise des gaz à fond (en m) ;
  - une raison en clair, par exemple « freine 15 m plus tôt » ou « 6 km/h de moins au point de corde ».
- **L'écran :**
  - une ligne de résumé : les deux tours, leurs temps, l'écart, et les 3 virages qui coûtent le plus ;
  - la courbe d'écart cumulé, avec les virages numérotés ;
  - à côté, le circuit coloré là où on perd et là où on gagne ;
  - les courbes superposées : vitesse, gaz et frein, rapport, volant. Un curseur commun au survol affiche les valeurs des deux tours au même point ;
  - le tableau des virages.
- **Le chargement** passe par le contexte du tableau de bord (`traces`) :
  - en direct, c'est le client du serveur ;
  - dans la démo, ce sont des traces générées, avec des écarts propres à chaque pilote.

  Une trace déjà chargée n'est pas redemandée. Quand la trace d'un nouveau tour n'est pas encore arrivée, on redemande toutes les 5 s, une minute au plus.
- **Sans trace**, l'écran dit pourquoi : l'enregistrement des tours est désactivé par défaut dans le bridge, et chaque pilote doit l'activer dans ses réglages.

## Non-buts

- Pas de traces des rivaux : le jeu ne donne la télémétrie que de notre voiture.
- Pas de changement côté serveur ni dans le bridge.
