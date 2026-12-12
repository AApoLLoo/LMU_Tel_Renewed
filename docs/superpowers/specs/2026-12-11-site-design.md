# Site de stratégie : design (chantier 3)

Troisième et dernier chantier de la refonte, après le bridge (`2026-12-11-bridge-rust-tauri-design.md`)
et le serveur (`2026-12-11-server-rust-design.md`). Ce document s'appuie sur le protocole site du
serveur (section 5.4 de sa spec) et sur les trois revues de l'ancien site
(`Le-Mans-Strat-main/AUDIT.md`, `UX_REVIEW.md`, `TECH_REVIEW.md`).

## 1. Intention

Le site est l'outil de l'ingénieur de course pendant une course d'endurance : il voit la voiture, le
classement, la météo et la stratégie de relais, et il décide (arrêt, carburant, pneus, pilote).
L'ancien site (`Le-Mans-Strat-main`) a les bonnes vues et de bons calculs, mais il n'a jamais servi
en vraie course : pas de serveur, affichage mobile cassé, langues mélangées, chiffres contradictoires,
tout le tableau de bord redessiné à chaque paquet.

On le reconstruit sur le nouveau serveur, **avec les mêmes fonctions, rendues fiables**. Le but est
qu'une équipe puisse s'en servir pendant une vraie course : plusieurs ingénieurs sur plusieurs écrans
voient les mêmes chiffres, une page rechargée ne perd rien, et l'écran reste fluide.

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs (version 1, choix de l'utilisateur : « l'existant rendu fiable »)**
- Comptes et équipes : inscription, connexion, créer une équipe, rejoindre une équipe (mot de passe
  facultatif), gestion des membres et des rôles par le chef.
- Tableau de bord d'une équipe, avec les vues de l'ancien site :
  - **Stratégie** : relais, carburant et énergie virtuelle, encarts d'alerte (Pit Exit, One stop less,
    neutralisation, pluie, usure des pneus, temps de conduite), calculateur de carburant ;
  - **Télémétrie** de la voiture ;
  - **Live** : classement ;
  - **Race Ctrl** : contrôle de course (drapeaux, incidents, pénalités, estimation d'arrêt) et météo ;
  - **Carte** du circuit avec les voitures.
- Les corrections des revues (section 7).
- Un indicateur de connexion : « bridge connecté, pilote X, dernière donnée il y a 0,2 s ».
- La démo (course simulée) gardée, pour travailler et montrer le site sans le jeu.

**Non-objectifs (version 1)**
- Chat, analyse des tours et gestion des setups : le serveur offre déjà le chat et l'analyse, le site
  les ajoutera dans une version suivante. Les setups n'ont pas de chemin (ni le bridge ni le serveur
  ne relaient l'API REST de LMU).
- Les ajouts de l'audit : vue pilote, alertes sonores, export, comparaison entre pilotes, arrêts
  prévus des adversaires, planning sur 24 h, règles de temps de conduite par championnat.
- Le mode local sans serveur.

**Anti-objectifs**
- Un chiffre faux ou dans la mauvaise unité : un ingénieur qui en voit un cesse de croire les autres.
- Deux écrans de la même équipe qui affichent des stratégies différentes.
- Un écran qui rame pendant la course (redessin complet à chaque paquet).
- Recalculer côté site ce que le serveur calcule déjà (relais, moyennes, pilote actif).

## 3. Contraintes

- Langue : **français**, sauf les termes de course consacrés, qui restent en anglais (box, pit,
  stint, delta, push, safety car, full course yellow, etc.). Les messages d'erreur du serveur sont
  déjà en français et s'affichent tels quels.
- Les types des messages viennent de `protocol` (`bridge-rs/crates/protocol/bindings/*.ts`, générés
  par ts-rs). Le site ne redéfinit aucun type du protocole.
- Le jeton passe dans `hello`, jamais dans une URL. Origine du site = `SITE_ORIGIN` du serveur.
- Utilisable de 390 px de large (téléphone) jusqu'au grand écran, lisible à 1 m de l'écran.
- Pas de données personnelles inutiles : le champ « téléphone » des pilotes disparaît.

## 4. Approches

| Approche | Principe | Pour | Contre |
|---|---|---|---|
| **1. Reconstruction guidée (choisie)** | Nouveau projet `site/`, même stack ; on reprend les moteurs de calcul et leurs tests, et l'identité visuelle ; on réécrit la couche de données et les vues | Données et performances bien faites dès le départ ; corrections intégrées vue par vue ; on ne traîne pas `gameUpdate.ts` (836 lignes de décodage défensif) ni `App.tsx` (555 lignes) | Plus de travail au début |
| 2. Refonte sur place | Copier l'ancien site, remplacer socket.io et `gameUpdate`, corriger point par point | Quelque chose à l'écran plus vite | Chaque vue reste branchée sur l'ancien état global ; corriger les performances revient à réécrire cette couche de toute façon |
| 3. Autre framework (Svelte, Solid) | Réécriture complète | Performances | Le problème de performances se règle en React ; on perdrait la reprise des composants et des moteurs |

L'utilisateur a choisi l'approche 1.

## 5. Architecture

### 5.1 Projet

- Dossier `site/` à la racine du dépôt, à côté de `bridge-rs/`.
- React 19, Vite, TypeScript strict, Tailwind, Recharts (ce que l'ancien site utilise déjà).
- Les types du protocole sont importés depuis `bridge-rs/crates/protocol/bindings` (alias de chemin) ;
  un test vérifie que les bindings sont à jour (comme côté bridge).
- Adresse du serveur fournie au build : `VITE_SERVER_URL` (par exemple `https://api.mon-domaine`).

### 5.2 Données

Deux canaux vers le serveur :
- **REST** pour les comptes et les équipes (section 5.5 de la spec serveur), avec `Authorization: Bearer`.
- **WebSocket `/ws/site`** pour le direct d'une équipe : `hello` → `welcome` + `snapshot`, puis les
  événements. Reconnexion automatique avec attente croissante ; à chaque reconnexion, le nouveau
  `snapshot` remplace tout l'état (aucune fusion à faire). `rejected { bad_token }` → retour à la
  connexion ; `not_member` → retour au choix d'équipe.

Un **magasin d'état** unique pour le direct, découpé en tranches qui changent à des rythmes
différents : voiture (≤ 10 Hz), classement (≤ 2 Hz), environnement et météo, tours/relais/moyennes,
présences et pilote actif, stratégie. Chaque composant s'abonne seulement aux tranches qu'il lit
(`useSyncExternalStore` avec sélecteurs) : un paquet `car` ne redessine que ce qui affiche la
voiture. C'est la correction du point « tout le tableau de bord est redessiné à chaque paquet ».

La **démo** est une autre source qui produit les mêmes `SiteEvent` (snapshot puis événements) à
partir d'une course simulée ; le reste du site ne sait pas d'où viennent les données. La démo se
lance depuis l'accueil, sans compte ; les modifications de stratégie y restent locales.

### 5.3 Ce que le site calcule, ce que le serveur donne

- **Donnés par le serveur** : tours, relais (`stints`), moyennes sur 5 tours (`averages`), pilote
  actif (pseudo du compte), présences, session. Le site les affiche, il ne les recalcule pas.
- **Calculés par le site**, avec les moteurs repris de l'ancien site et adaptés aux nouveaux types :
  plan de relais et carburant à venir (`strategyEngine`), One stop less, Pit Exit (position prévue en
  sortie de stand, trafic), neutralisation (`cautionPit`), pluie (`rainCall`), usure des pneus
  (`tyreDeg`), temps de conduite (`driveTime`, à partir des relais et des temps au tour du serveur).
  Ces calculs sont des fonctions pures, testées, recalculées seulement quand leurs entrées changent.
- Les pilotes de l'équipe sont **les membres de l'équipe** (comptes). Le pilote détecté par le bridge
  est le compte : le lien demandé par l'audit est fait par construction.

### 5.4 Stratégie partagée

Tout ce que l'ancien site gardait par équipe dans le navigateur devient le **document de stratégie
partagé** du serveur (JSON libre, versionné, 256 Ko au plus) : réglages de course (durée, réservoir,
consommations de référence, durée d'arrêt), couleur de chaque pilote, plan de relais (pilote, pneus,
carburant, ratio carburant/énergie, réparations, nombre de tours par relais). Il porte un numéro de
schéma (`schema: 1`) pour pouvoir évoluer.

Une modification envoie `strategy_edit` avec la version sur laquelle elle a été faite. Le serveur
diffuse chaque version acceptée à tous les écrans. En cas de `strategy_conflict`, le site adopte le
plan courant reçu et affiche « Plan modifié par X entre-temps : ta modification n'a pas été
appliquée » ; l'ingénieur refait son geste s'il le faut. Les gestes sont petits (un relais, une
valeur), donc rien de lourd n'est perdu.

Restent **dans le navigateur**, par personne : disposition de l'écran, onglet ouvert, filtres du
classement.

### 5.5 Écrans

- **Accueil** : présentation courte, connexion et inscription, et un bouton pour lancer la démo sans compte.
- **Mes équipes** : liste (`/api/my-lineups` ; un admin voit toutes les équipes avec `/api/teams`), créer, rejoindre (avec mot de passe si l'équipe en a
  un).
- **Tableau de bord** d'une équipe : en-tête (équipe, session, chrono de course, indicateur de
  connexion, pilote actif), onglets Stratégie, Télémétrie, Live, Race Ctrl, Carte. Sur petit écran,
  la page défile et les onglets viennent en premier (correction UX priorité 1).
- **Équipe** (chef ou admin) : membres, rôles, retrait, suppression de l'équipe.
- **Réglages de course** : dans le document de stratégie, accessibles à tous les membres.

### 5.6 Carte

Le tracé se construit à partir des positions `x`/`z` des voitures du classement, comme dans l'ancien
site. Pour ne pas attendre un tour après un rechargement de page, le site charge au démarrage le
dernier tour enregistré de la session (`GET /api/sessions/:id/laps` puis `/laps/:n`, API d'analyse du
serveur) et en tire le contour ; s'il n'y en a pas, le tracé se construit en direct. Ta voiture a une
couleur et une taille uniques ; seules ta voiture et les voitures sélectionnées ont une étiquette.

## 6. Ce qui est repris de l'ancien site

- Les moteurs `strategyEngine`, `cautionPit`, `rainCall`, `tyreDeg`, `driveTime`, avec leurs tests,
  adaptés aux types de `protocol`. `gameUpdate.ts` n'est pas repris : le protocole est propre.
- L'identité visuelle : thème sombre, typographie italique « racing », bandeau tricolore, logos.
- Les vues, réécrites une à une sur le nouveau magasin d'état, avec ce que la revue UX dit de garder :
  la vue Télémétrie (jauge de régime, vitesse et rapport en gros, pneus en couleur), Live Timing
  dense et aligné en chiffres à chasse fixe avec filtres par classe, les encarts d'alerte colorés.
- Les raccourcis clavier et l'annulation de la vue Stratégie.

## 7. Corrections intégrées (revues de l'ancien site)

- **Mobile et tablette** utilisables (section 5.5) ; colonne d'alertes de la Stratégie qui défile au
  lieu d'écraser ses cartes ; cibles tactiles assez grandes.
- **Chiffres justes** : un seul module de formatage par type de valeur (temps au tour, durée,
  carburant, énergie, pourcentage), avec l'unité affichée ; « Est. Pit Time » en secondes ; carburant
  à ajouter jamais au-dessus du réservoir ; colonne carburant du classement seulement pour ta voiture.
- **États d'attente** au lieu de fausses valeurs (« en attente du 1er tour », pas de « 300 tours »
  par défaut).
- **Lisibilité** : contraste WCAG AA pour les libellés, textes de 12 px au minimum ; ta ligne
  nettement surlignée dans Live ; libellé court de classe (HY, P2, GT3) en plus de la couleur.
- **Un seul composant Carte** avec ses variantes (normale, alerte, info) ; tableau des relais allégé
  (les boutons de réglage n'apparaissent que sur la ligne sélectionnée) ; raccourcis affichés en
  touches ; légende ou suppression du bandeau START → FINISH ; une seule commande de disposition au
  lieu de FOCUS / BALANCED / OVERVIEW.
- **Performances** : abonnements par tranche (section 5.2) ; une vue chargée seulement quand on
  l'ouvre (découpage du JavaScript par onglet) ; images de l'accueil optimisées ; aucune écriture dans
  le stockage du navigateur à chaque paquet.

## 8. Sécurité

- Le jeton (30 jours) est gardé dans le `localStorage` : le site est une application statique qui
  appelle le serveur sur un autre domaine, un cookie demanderait un domaine commun et une protection
  CSRF. Le risque est le vol par une faille XSS, d'où : aucune insertion de HTML brut, une politique
  de sécurité du contenu (CSP) stricte qui n'autorise que le site et le serveur, pas de script tiers.
- `401` sur une requête ou `bad_token` sur le WebSocket : déconnexion et retour à la connexion.
- Les droits sont vérifiés par le serveur ; le site cache seulement ce qu'un membre ne peut pas faire.

## 9. Hébergement

Le site est un ensemble de fichiers statiques (`npm run build`). Il est hébergé sur **Cloudflare
Pages** (gratuit, Cloudflare est déjà devant le serveur), avec `VITE_SERVER_URL` réglé au build et
l'origine du site déclarée dans `SITE_ORIGIN` côté serveur. N'importe quel hébergement statique
convient aussi ; la notice de déploiement décrit Cloudflare Pages.

## 10. Tests

- Moteurs de calcul et formatage : tests unitaires (Vitest), repris de l'ancien site et complétés
  pour les erreurs relevées par la revue (unités, carburant au-delà du réservoir).
- Magasin d'état et client WebSocket : tests contre un faux serveur (snapshot, événements dans
  l'ordre, reconnexion avec nouveau snapshot, `bad_token`, conflit de stratégie).
- Vues principales : tests de rendu (Testing Library) sur l'état de la démo, dont « un paquet `car` ne
  redessine pas la vue Live ».
- Intégration continue : un workflow `site` (lint, tests, build) sur les changements de `site/` et
  des bindings.
- Avant la première course : une séance avec le jeu, le bridge et le serveur réels.

## 11. Laissé au développeur

- Le découpage exact en composants et en fichiers, la bibliothèque de routage.
- Le détail du schéma du document de stratégie (sections 5.4), tant qu'il porte `schema`.
- La présentation précise de chaque vue, dans l'identité visuelle et avec les corrections ci-dessus.
- Les bibliothèques de test du rendu.

## 12. Décisions prises par Claude (à vérifier)

- Projet `site/` dans ce dépôt plutôt qu'un dépôt séparé : les types du protocole sont à côté.
- Même stack que l'ancien site (React 19, Vite, Tailwind, Recharts).
- Tout l'état par équipe va dans le document de stratégie partagé ; seules les préférences
  d'affichage restent dans le navigateur.
- En cas de conflit de stratégie, le site adopte le plan courant et prévient, sans fusion automatique.
- La carte utilise le dernier tour enregistré (API d'analyse) pour son contour.
- Les pilotes sont les membres de l'équipe ; le champ téléphone disparaît.
- Jeton dans le `localStorage`, avec une CSP stricte.
- Hébergement sur Cloudflare Pages.
- La démo est gardée, comme source de données interchangeable.
