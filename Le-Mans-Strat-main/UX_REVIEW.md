# Revue UX/UI : choses à corriger

Revue faite le 10/12/2026 à partir de captures de toutes les vues pendant la course démo (`npm run dev` puis **DEMO RACE**), sur grand écran (1600×900) et sur mobile (390×844), et vérifiée dans le code.

Les cas « course réelle » (pluie, arrêts) n'ont pas été capturés, car la démo n'était qu'à 2 minutes de course. Les contrastes ont été estimés à l'œil, sans mesure.

Les tâches sont classées par priorité. Les numéros de ligne correspondent au code du 10/12/2026 : ils peuvent bouger.

---

## Priorité 1 : bloquant en course

- [ ] **Rendre le tableau de bord utilisable sur mobile et tablette.**
  Aujourd'hui, sur petit écran, seule la colonne pilote s'affiche : les onglets, les vues et le chrono de course sont inaccessibles.
  - Cause : cette colonne prend toute la hauteur (`h-full shrink-0`) et la zone qui la contient coupe le reste (`overflow-hidden`), dans `src/App.tsx` vers les lignes 225-228.
  - À faire : sur petit écran, laisser la page défiler et placer les onglets en premier. C'est indispensable pour la future vue pilote sur tablette.

- [ ] **Débloquer la colonne d'alertes de la vue Stratégie.**
  Les encarts Pit Exit et Virtual Energy sont écrasés jusqu'à n'afficher que leur titre (« CLEAR » est coupé).
  - Cause : dans `src/components/views/StrategyView.tsx`, la colonne de gauche est en `flex flex-col overflow-y-auto`, et ses cartes en `overflow-hidden` rétrécissent au lieu de faire défiler la colonne.
  - À faire : empêcher les cartes de rétrécir, par exemple avec `[&>*]:shrink-0` sur la colonne.

- [ ] **Corriger les données contradictoires.** Un ingénieur qui voit un chiffre faux cesse de faire confiance aux autres.
  - « Est. Pit Time 62.00 min » dans Race Ctrl, alors que la valeur est en secondes : unité à corriger dans `src/components/views/RaceControlView.tsx`, ligne 217.
  - « Pit Fuel 94.0 L » pour un réservoir de 90 L, alors que l'encart voisin affiche « FUEL ADD 2.1 L ». Le 94 L vient du calcul des relais dans `src/engine/strategyEngine.ts` (carburant estimé à partir de l'énergie virtuelle) : à vérifier.
  - La colonne Fuel de Live Timing est remplie pour tous les adversaires, alors que le jeu ne donne que le carburant de ta voiture : la retirer pour eux.

## Priorité 2 : lisibilité

- [ ] **Une seule langue.** L'interface est en anglais avec du français mélangé : « Degage », « GRIP: INCONNU », « TEMP MOTEUR », « COUPLE », « Choisir une session », « CANAUX », la phrase « VE active: la durée de relais est contrainte… », et la description du Setup Manager. L'anglais domine et correspond au vocabulaire de la course auto.

- [ ] **Plus de contraste sur les petits libellés.** Les libellés gris très pâles (`text-slate-500` à 9–10 px) sont probablement sous le ratio de contraste minimum de 4,5:1 (norme WCAG AA). Exemples : PRESS/TEMP/BRAKE dans Telemetry, S2/S3 dans Live, « No events ». Grossir aussi les textes de 9–10 px : on doit pouvoir les lire à 1 m de l'écran pendant qu'on pilote.

- [ ] **Rendre la carte lisible quand les voitures sont groupées.** Les étiquettes se chevauchent (« P1 M P P4 ») et ta voiture ne se distingue pas. N'afficher l'étiquette que pour ta voiture et les voitures sélectionnées, et donner à ta voiture une couleur et une taille uniques.

- [ ] **Mieux surligner ta voiture dans Live Timing.** Sa ligne est à peine visible (`bg-indigo-900/20`). Utiliser un fond plus marqué ou une bordure, car c'est la ligne qu'on cherche en premier en course.

## Priorité 3 : finition

- [ ] **Remplacer le mur d'erreur de l'onglet Setups.** Il affiche les endpoints essayés, le CORS et des conseils au développeur, en rouge. Afficher plutôt « Bridge non joignable : lance le bridge sur ce PC », avec le détail derrière un bouton « Détails ».

- [ ] **Afficher un état d'attente quand une valeur manque**, au lieu d'une fausse valeur :
  - Average lap « --:--.--- » → « en attente du 1er tour » ;
  - Total laps à 300 (valeur par défaut) en début de course.

- [ ] **Alléger le tableau des relais.** Les boutons −/+ et 80/100/120 répétés sur chaque ligne noient les infos utiles (pilote, tours, carburant). Ne les montrer qu'au survol ou sur la ligne sélectionnée. Ils sont aussi petits et serrés, donc difficiles à toucher sur tablette.

- [ ] **Bandeau START → FINISH de la vue Stratégie.** Il prend de la place sans être lisible : ajouter une légende, ou le supprimer.

- [ ] **Raccourcis clavier.** Ils sont affichés dans une ligne de texte brut (« P pit stop • U undo… »). Les afficher en touches (`<kbd>`) ou dans une infobulle « ? ».

- [ ] **Boutons FOCUS / BALANCED / OVERVIEW.** La différence entre les trois n'est pas évidente : ajouter une infobulle, ou les remplacer par un seul bouton « colonne pilote large/étroite ».

- [ ] **Harmoniser les formats** : une seule fonction de formatage par type de valeur (temps au tour, durée, pourcentage). On voit aujourd'hui « 62.0 s », « 62.00 min » et « 1:40.323 », et l'usure des freins en « 0.92 » à côté de valeurs en pourcentage.

- [ ] **Un seul style de carte.** Au moins 3 styles coexistent : `fbt-panel`, `bg-slate-900 border-white/5`, et le dégradé des encarts d'alerte. En faire un composant Card avec ses variantes (normal, alerte, info).

- [ ] **Classe des voitures dans Live Timing.** Elle n'est indiquée que par la couleur de la bordure : ajouter un libellé court (HY, P2, GT3) pour ceux qui distinguent mal les couleurs.

---

## À garder

- L'identité visuelle : thème sombre, typo italique « racing », bandeau tricolore.
- La vue Telemetry : jauge de régime, vitesse et rapport en gros, pneus en couleur avec leur pourcentage. On comprend tout en un coup d'œil.
- Live Timing : colonnes denses mais bien alignées, chiffres en police à chasse fixe, filtres par classe.
- Les encarts d'alerte de la vue Stratégie (GET READY, BOX FOR WETS, RAIN 80 %…) : une couleur par type d'alerte et un message court, comme une consigne de l'ingénieur.
