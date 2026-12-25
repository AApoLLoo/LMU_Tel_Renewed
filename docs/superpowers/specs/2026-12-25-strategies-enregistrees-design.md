# Stratégies enregistrées, et onglets visibles dans Réglages

Rédigé le 2026-12-25. Antoine a approuvé la proposition dans la conversation ; les points marqués **(choix de Claude)** ont été décidés en écrivant.

## Intention

Une équipe n'a qu'une stratégie à la fois : préparer Monza écrase celle du Mans. Antoine veut en garder plusieurs, et préparer seul celle d'une course en équipe.

## Ce que ça fait

- Onglet **Stratégie** : le bouton **Mes stratégies** ouvre la liste (nom, circuit, date, **Charger**, **Supprimer**), avec un nom et **Enregistrer** pour garder celle à l'écran.
- Un nom déjà pris : l'appli demande avant de remplacer. Supprimer demande aussi une confirmation **(choix de Claude)**, car Ctrl + Z ne rend pas une stratégie supprimée.
- Gardé : réglages de course, relais, notes, variantes, économie demandée, mesures de l'entraînement.
- Pas repris au chargement : les couleurs des pilotes et les relais figés, qui appartiennent à la course à l'écran.
- Charger est un changement comme un autre : il part à toute l'équipe et Ctrl + Z l'annule.
- En pleine course, les réglages, les mesures et les relais déjà faits ne changent pas. Le relais en cours ne prend que sa fin, comme avec « Suivre ce plan » **(choix de Claude)**.
- Un pilote absent de l'équipe est retiré des relais au chargement.
- La liste est la même en mode Seul et en Course en équipe.
- **Réglages** (panneau Bridge) garde les onglets du bas : Course, Journal, puis Équipe ou Partage.

## Hors sujet

L'envoi d'une stratégie à un ami, et le mode Serveur en ligne : le site y vient d'un autre serveur, qui n'a pas accès au PC. Le bouton n'y apparaît pas, ni chez un ami regardé par le partage.

## Façons de faire

1. **Un fichier de l'appli, `%APPDATA%\NMFS\strategies.json` (retenu).** Le même pour les deux modes, copié avec le reste des données. Il faut une petite adresse locale, `/pc/strategies`.
2. Le stockage de la page web. Moins de code, mais chaque adresse a le sien : Seul (port 47800) et équipe (port 47801) auraient deux listes.
3. Une table dans la base. Seul et équipe ont deux bases, et celle de l'équipe est recopiée chez les autres pilotes.

## Comment

- `app/src-tauri/src/strategies.rs` : `router(file)`, avec `GET`, `PUT` et `DELETE ?name=` sur `/pc/strategies`. Chaque réponse est la liste entière.
- L'écriture passe par un fichier à côté, puis remplace l'ancien : une coupure de courant laisse une version entière. Un fichier illisible donne une erreur et n'est jamais écrasé.
- L'adresse n'existe que sur la page de ce PC : ni les amis ni les autres PC de l'équipe ne l'atteignent.
- `site/src/strategy/plan.ts` : `loadStrategy(plan, saved, currentStint, members)`, pure.
- `site/src/views/strategy/SavedStrategies.tsx` : la fenêtre. La page la propose quand `DashboardValue.saved` existe.
