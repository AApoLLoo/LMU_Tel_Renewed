# Équipe sans voiture, réglages de course lus dans le jeu

Retour du premier test en jeu (2026-12-12).

## Intention

- Une équipe est un groupe de pilotes, pas une voiture : on la crée sans catégorie. La classe vient de la voiture conduite dans le jeu.
- Les réglages de course ne se saisissent plus à la main quand le jeu les fournit. Les valeurs manuelles restent la base, pour préparer une course jeu fermé ; dès que le jeu envoie une valeur, elle la remplace.

## Approches

- **A. Le site choisit à l'affichage (retenue).** Pour chaque réglage : valeur du jeu si elle existe, sinon la valeur manuelle du plan partagé. Rien n'est écrit : pas de conflit entre écrans, retour aux valeurs manuelles quand le jeu se ferme.
- B. Écrire les valeurs du jeu dans le plan partagé : chaque écran ouvert écrirait les mêmes valeurs, d'où des conflits de version inutiles.
- C. Le serveur fusionne et envoie les réglages finaux : même résultat que A, plus de code serveur et protocole.

## Réglages

| Réglage | Source jeu (prioritaire) | Sinon |
|---|---|---|
| Durée de course | `field.session.end_s` | `plan.race.duration_h` |
| Réservoir | `car.fuel_capacity_l` | `plan.race.tank_l` |
| Carburant par tour | `env.expected_fuel_per_lap` | `plan.race.fuel_per_lap` |
| Énergie par tour | `env.expected_ve_per_lap` | `plan.race.ve_per_lap` |
| Durée d'arrêt | estimation LMU (`env.pit_estimate.total`) | `plan.race.pit_time_s` |
| Temps de conduite min / max | aucune connue | manuel |
| Couleur des pilotes | — | manuel |

Les moyennes mesurées (tours bouclés) restent prioritaires sur ces réglages dans les calculs, comme aujourd'hui.

Fenêtre « Réglages de course » : un champ fourni par le jeu affiche sa valeur avec une étiquette « jeu » et n'est pas modifiable ; les autres restent éditables.

## Catégorie

- Classe = `class` du véhicule joueur dans `field`. Hypercar, LMGT3 et usage de l'énergie virtuelle se déduisent de cette classe.
- Sans données de jeu : énergie virtuelle supposée dès que l'énergie par tour manuelle est au-dessus de 0.
- Création d'équipe sans catégorie (site, serveur). Le bridge et le site n'affichent plus que le rôle. Migration `0002` : suppression de `teams.car_category`.

## Laissé au constructeur (mes choix)

- Unité de `env.expected_ve_per_lap` (fraction ou %) à vérifier à la lecture du bridge avant de l'afficher.
- `carCategory` retiré de `/api/my-lineups` sans compatibilité : aucun bridge n'est encore distribué (à confirmer).
- Temps de conduite : à brancher plus tard si un relevé de `/rest/sessions` jeu lancé montre le réglage.
