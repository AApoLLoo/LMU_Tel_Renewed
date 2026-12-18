# Relais : le prévu contre le réel

## Pourquoi

L'onglet Relais montre le plan à venir. Une fois un relais fini, il n'affiche plus que « fait ». L'ingénieur veut lire relais par relais :

- ce qui était prévu ;
- ce qui s'est passé ;
- ce que l'écart a coûté.

Il comprend ainsi où la course a dévié : un pilote plus lent, une consommation plus forte, un arrêt plus long.

## Approches

1. **Plan figé à chaque relève (retenu par l'utilisateur).** Quand un relais commence, on garde ce que le plan attendait de lui. Chaque relais est ensuite jugé sur ce qui était prévu à son départ.
2. **Plan de référence d'avant-course**, figé par un bouton. On mesure la dérive de toute la course, mais la comparaison perd son sens dès qu'une neutralisation bouscule le plan.
3. **Comparer aux réglages de course** (consommation, temps d'arrêt). C'est sans mémoire de ce qui était vraiment prévu : écarté.

## Conception

- **Le plan figé** vit dans le plan partagé, sous `frozen = { session, stints: { [index]: FrozenStint } }`. Une autre séance le remplace.
- **`FrozenStint`** contient :
  - le pilote ;
  - les tours prévus ;
  - le temps au tour ;
  - le carburant et l'énergie par tour ;
  - l'arrêt prévu qui termine le relais.
- **Le gel est écrit par n'importe quelle page ouverte** de l'équipe, dès qu'elle voit un relais en cours sans plan figé et qu'un temps au tour est connu. Un composant posé dans la coquille du tableau de bord s'en charge, quel que soit l'onglet ouvert.
  - L'écriture passe par l'édition normale du plan, sans entrer dans l'annulation.
  - En cas d'écriture simultanée, la version du serveur gagne, et la page qui a perdu ne réécrit rien.
- **Tours prévus = tours déjà faits + tours restants selon le plan au moment du gel.** Un gel tardif, page ouverte au milieu d'un relais, reste donc juste sur la longueur du relais.
- **Le réel de chaque relais** se lit dans les tours enregistrés :
  - rythme médian des tours valides hors stands, et meilleur tour ;
  - carburant et énergie moyens par tour ;
  - temps à l'arrêt du tour au stand qui termine le relais ;
  - usure des pneus par tour ;
  - nombre de tours invalidés.
- **Le bilan en secondes** = (rythme réel − rythme prévu) × tours courus + (arrêt réel − arrêt prévu). Positif : du temps perdu sur le plan.
- **L'écran.** Une carte « Prévu contre réel » s'ajoute dans l'onglet Relais, sous le plan :
  - une ligne par relais fini, plus le relais en cours, marqué « en cours » ;
  - les écarts sont écrits en clair (+0,8 s/tour, +3 %) ;
  - le total des relais finis est en tête ;
  - un clic sur une ligne déplie ses tours : temps, écart au rythme prévu, carburant et tour invalidé.
- **Un relais sans plan figé** (page fermée pendant tout le relais) montre son réel, avec « pas de plan figé » à la place du prévu.
- **La démo** fournit un plan figé pour ses relais passés, pour qu'on voie la carte sans le jeu.

## Non-buts

- Pas de plan de référence d'avant-course.
- Pas de nouveau calcul côté serveur : le plan reste un JSON opaque pour lui.
