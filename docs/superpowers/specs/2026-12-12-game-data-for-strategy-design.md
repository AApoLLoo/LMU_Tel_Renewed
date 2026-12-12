# Données du jeu pour la stratégie

Validé le 2026-12-12 : les 5 données et les 5 améliorations de stratégie (A à E).

## Intention

Le jeu expose des données utiles en course que le bridge ne lit pas. L'équipe les veut sur le site pour décider des arrêts, des pneus et des relais, et pour éviter les pénalités. Aujourd'hui, deux tours ont été annulés pour limites de piste sans que personne ne le voie venir, et la stratégie applique la même durée à tous les arrêts.

## Buts

Remonter jusqu'au site :
1. **Limites de piste** : points accumulés par la voiture du joueur, et le seuil de pénalité de la session.
2. **Temps d'arrêt du jeu** : débits et durées par opération (carburant, énergie, pneus, changement de pilote), avec les opérations qui se font en même temps.
3. **Secteurs** : temps des secteurs de chaque tour de l'équipe (enregistrés), et secteurs du dernier tour de chaque voiture (en direct).
4. **Pneus** : pneus disponibles pour l'épreuve, et température optimale de chaque pneu. Le composé est déjà transmis.
5. **Hybride** : régénération (kW), état de charge, progression du lift-and-coast.

Améliorer la stratégie du site :
- **A. Durée de chaque arrêt calculée**, d'après le carburant et l'énergie à remettre, les pneus changés et le changement de pilote. Elle sert dans le tableau des relais, la prédiction de position à la sortie des stands et le gain d'un arrêt évité.
- **B. Pneus par relais modifiables** (4, 2 ou aucun), et compteur des pneus utilisés et prévus par rapport aux pneus disponibles.
- **C. Usure par tour et tours restants** sur le train monté.
- **D. Alerte de limites de piste** : points et seuil, mise en avant avant la pénalité.
- **E. Comparaison des pilotes par secteur** : meilleurs secteurs de chaque pilote et meilleur tour théorique.

## Non-buts

- Ne pas recalculer le nombre de tours de la course en retirant le temps passé aux stands. Le leader s'arrête aussi ; le calcul actuel (tours du leader) reste.
- Pas de mesure de la perte dans la voie des stands : la constante `PIT_LANE_LOSS` reste.
- Pas de géométrie fine des roues, d'orientation du châssis, ni d'informations du serveur (IP, port).
- Pas de nouvelle route REST du jeu : seulement les 6 déjà interrogées.

## Anti-buts

- Une valeur du jeu mal comprise (unité, échelle) affichée comme sûre. Chaque donnée dont l'unité n'a pas été vérifiée en jeu est listée plus bas et vérifiée à la première session avec le jeu.
- Une durée d'arrêt calculée qui contredit l'estimation du jeu sans que l'équipe le voie : les deux sont affichées côte à côte pour le prochain arrêt.

## Approches

- **Champs typés dans le protocole (retenue).** Le bridge lit, convertit et nomme ; le site affiche et calcule. C'est le modèle de tout le reste du protocole.
- Réponses REST brutes transmises au site, comme `pit_estimate` : la route des arrêts fait 15 Ko et est lue 5 fois par seconde, et le site devrait connaître le format du jeu. Écartée.
- Calcul de la stratégie dans le bridge : le plan partagé et ses réglages vivent sur le site. Écartée.

## Conception

### Protocole (`crates/protocol`)

Tous les nouveaux champs sont optionnels (`Option`, ou `#[serde(default)]` pour les tableaux) : un bridge plus ancien reste lisible.

- `Car.track_limits_steps: Option<u8>` (`mTrackLimitsSteps`).
- `SessionInfo.track_limits_steps_per_point: Option<u8>` et `track_limits_steps_per_penalty: Option<u8>` (`mTrackLimitsStepsPerPoint` et `mTrackLimitsStepsPerPenalty` ; `None` si 0).
- `Tyres.optimal_c: Wheels<Option<f64>>` (`mOptimalTemp`).
- `Hybrid.regen_kw: Option<f64>` (`mRegen`), `Hybrid.soc: Option<f64>` (`mSoC`), `Hybrid.lift_and_coast: Option<u8>` (`mLiftAndCoastProgress`).
- `FieldVehicle.last_sectors_s: [Option<f64>; 3]` : temps séparés du dernier tour, pas cumulés. S1 = `mLastSector1`, S2 = `mLastSector2 − mLastSector1`, S3 = `mLastLapTime − mLastSector2` (l'en-tête précise que `mLastSector2` inclut le secteur 1). Une valeur ≤ 0 donne `None`.
  - Les meilleurs secteurs du jeu ne sont pas repris. `mBestSector2` cumule le meilleur S1+S2, et l'en-tête ne dit pas si `mBestLapSector2` est cumulé : aucun des deux ne donne un meilleur S2 fiable (choix du constructeur).
- `LapCompleted.sectors_s: [Option<f64>; 3]` et `LapRecord.sectors_s` : les secteurs du tour, lus au moment où le classement compte le tour (comme le temps). Ils valent `None` si le temps du tour est absent.
- `Env.pit_stop_times: Option<PitStopTimes>`, avec :
  - `fuel_fill_lps`, `fuel_insert_s`, `fuel_remove_s`, `fuel_concurrent` (bool) ;
  - `ve_fill_pct_s` (le jeu donne une fraction par seconde, multipliée par 100), `ve_insert_s`, `ve_remove_s`, `ve_concurrent` ;
  - `four_tyres_s`, `two_tyres_s`, `tyres_concurrent` ;
  - `driver_change_s`, `driver_concurrent`.

  Tous les champs sont des `f64` ou `bool`. Un drapeau `*Concurrent` est vrai quand il est différent de 0. Ils sont lus dans `/rest/garage/UIScreen/RepairAndRefuel`, sous `pitStopTimes.times` (`FuelFillRate`, `FuelInsert`, `FuelRemove`, `FuelTimeConcurrent`, `virtualEnergyFillRate`, `virtualEnergyInsert`, `virtualEnergyRemove`, `virtualEnergyTimeConcurrent`, `FourTireChange`, `TwoTireChange`, `TireTimeConcurrent`, `DriverChange`, `DriverConcurrent`). Si une clé manque, le champ vaut `None`.
- `Env.tyres_available: Option<i64>` (`SESSSET_tires_available_in_garage.currentValue` dans `/rest/sessions`).
- Les bindings TypeScript sont régénérés, et le test d'obsolescence passe.

### Bridge

- `convert.rs` remplit les champs depuis la télémétrie et le classement. `rest.rs` lit `pitStopTimes` et `tyres_available`.
- `race.rs` : le helper `scored` lit aussi `mLastSector1` et `mLastSector2` quand le tour a un temps.

### Serveur

- Migration `0003` : colonnes `sector1`, `sector2`, `sector3` (`double precision`, null) dans `laps`. L'insertion et le chargement les gèrent, et `LapRecord` les transporte.
- Les moyennes ne changent pas.

### Site

- **Durée d'un arrêt** (A). Fonction pure `stopSeconds(times, stop)`, où `stop = { fuelL, vePct, tyres: 0|2|4, driverChange: bool }`. Chaque opération dure : mise en place + retrait + quantité / débit, ou la durée fixe pour les pneus et le pilote ; une opération sans quantité dure 0. Les opérations dont le drapeau « simultané » est vrai forment un seul groupe et se déroulent en parallèle. Chaque opération non simultanée s'ajoute ensuite : `max(simultanées) + somme(non simultanées)`.
  - C'est la règle du jeu. L'estimation relevée en jeu la confirme : carburant 5,17 s et énergie 4,11 s, tous deux simultanés, pour un total de 5,17 s. Les délais aléatoires du jeu ne sont pas comptés.
  - Le moteur de stratégie reçoit les temps et calcule, pour chaque relais futur, la durée de l'arrêt qui le précède : carburant et énergie remis selon le plan (même logique que `nextStopFuel`), pneus du relais, et changement de pilote si le pilote diffère du relais précédent.
  - `pitLossSeconds` prend la durée du prochain arrêt quand les temps du jeu sont connus. Sinon, il garde le comportement actuel (estimation du jeu, puis réglage manuel).
  - Le tableau des relais affiche la durée de chaque arrêt. Le prochain arrêt affiche aussi l'estimation du jeu à côté.
- **Pneus par relais** (B). Le champ `tyres` du plan prend `'4' | '2' | '0'`. Toute autre valeur, dont l'ancien `'AUTO'`, compte comme 4. Il se règle dans le tableau des relais.
  - Un compteur « pneus : utilisés + prévus / disponibles » apparaît quand `tyres_available` est connu. Le relais 0 (départ) ne compte pas de changement. Il passe en alerte au-delà du disponible.
- **Usure** (C). Usure par tour de chaque pneu, calculée sur le relais en cours à partir de `car.tyres.wear` relevé à chaque tour terminé (dans le store, en mémoire). Elle donne les tours restants jusqu'à un seuil d'usure de 30 % restant (constante).
  - Le site n'utilise pas `stint_usage` : son format n'est connu que par un seul exemple.
- **Limites de piste** (D). Points = pas / pas par point, arrondi à l'inférieur. Seuil = pas par pénalité / pas par point, arrondi au supérieur. La pénalité tombe quand les points atteignent le seuil (choix du constructeur, à vérifier). Ils s'affichent dans la colonne du pilote et la direction de course. Une carte d'alerte de stratégie s'affiche à partir de la moitié du seuil, et devient urgente à un point de la pénalité.
- **Secteurs** (E).
  - Vue stratégie : un tableau par pilote de l'équipe, avec meilleur S1, S2 et S3 (tours valides de la session) et meilleur tour théorique (somme). La meilleure valeur de l'équipe est mise en avant.
  - Les tours enregistrés avant cette version n'ont pas de secteurs (colonnes nulles, aucune reprise). Le tableau ne compte que les tours qui en ont, et affiche « pas encore de secteurs » pour un pilote qui n'en a aucun (choix du constructeur).
  - Chronos en direct : colonnes S1, S2 et S3 du dernier tour de chaque voiture. Dans chaque colonne, le meilleur secteur des voitures de la même classe est mis en avant.
- **Hybride** : régénération, état de charge et lift-and-coast dans la vue télémétrie, à côté de la batterie.
- **Température optimale** : la couleur de la température d'un pneu se compare à son optimale quand elle est connue (±10 °C vert), sinon les seuils actuels s'appliquent.

## Contraintes

- Ne rien casser pour un bridge ou un site plus ancien : nouveaux champs optionnels, `#[serde(default)]` sur les tableaux.
- Tests : chaque fonction de calcul a ses tests, chaque conversion du bridge a un test sur `SnapBuilder` ou sur un JSON REST d'exemple, et la migration est testée par les tests serveur existants.
- Le site respecte ses vérifications : lint, typecheck, tests et build.

## Unités non vérifiées en jeu (à vérifier à la première session avec le jeu)

| Champ | Hypothèse | Si elle est fausse |
|---|---|---|
| `mOptimalTemp` | °C si < 200, sinon Kelvin (le bridge convertit) | couleurs des pneus fausses |
| `mSoC` | fraction 0–1 si ≤ 1, sinon % (le bridge normalise en fraction) | affichage faux |
| `mLiftAndCoastProgress` | 0–100 (%) | affichage faux |
| `mTrackLimitsSteps` et `…Per*` | pas entiers, points = pas / pas par point | alerte décalée |
| `SESSSET_tires_available_in_garage` | nombre de pneus (56 vu, soit 14 trains) | compteur ×4 |
| `virtualEnergyFillRate` | fraction de l'énergie par seconde | durée d'arrêt fausse ; visible à côté de l'estimation du jeu |
| `FuelFillRate`, `FuelInsert`, `FuelRemove`, durées des pneus et du pilote | litres par seconde (3,4 L/s vu), secondes | durée d'arrêt fausse ; visible à côté de l'estimation du jeu |
| déclenchement de la pénalité de limites de piste | quand les points atteignent le seuil ; `mTrackLimitsSteps` peut plafonner à 255 | alerte décalée d'un point |

La vérification consiste à relever les valeurs brutes avec l'exemple `capture` (REST) et une sonde mémoire partagée pendant quelques tours, puis à corriger les hypothèses fausses.

## Laissé au constructeur

- Placement exact dans les écrans existants et libellés, dans le style actuel (cartes, `Stat`, couleurs).
- Découpage en fichiers dans `site/src/engine` et `site/src/views`.
