# Revue technique : performances et améliorations

Revue faite le 10/12/2026 sur la branche `main`. Les chiffres viennent de mesures réelles : un build de production et un benchmark de 2000 paquets de la course démo.

Le coût du rendu React, lui, est déduit de la lecture du code et n'a pas été mesuré : la démo n'envoie que 2 paquets par seconde, ce qui ne reproduit pas le rythme d'une vraie course. Les numéros de ligne correspondent au code du 10/12/2026 et peuvent bouger.

Voir aussi `UX_REVIEW.md` pour la revue de l'interface.

---

## Mesures

| Mesure | Valeur | Verdict |
|---|---|---|
| Traitement d'un paquet du bridge (`processGameUpdate`) | 0,05 ms | Négligeable |
| Calcul complet de la stratégie (`calculateStrategy`) | 0,04 ms | Négligeable |
| Taille d'un paquet complet (12 voitures) | 8,5 kB de JSON | Correct ; environ 30–40 kB avec les 60 voitures d'une vraie grille, mais seulement 2 fois par seconde |
| JavaScript du site | 835 kB en un seul fichier (250 kB compressé) | Trop gros pour un seul fichier |
| Images de la page d'accueil | 2,7 Mo de JPG (LMP3 : 961 kB à elle seule) | Le plus gros poids de la page |
| Composants mémoïsés (`React.memo`) | 0 | Voir « Performances » |

**Conclusion :** les calculs ne sont pas le problème. Le risque se situe dans le rendu React.

---

## Priorités

1. [ ] **Construire le serveur.** Ça débloque l'usage réel de l'app et les correctifs de sécurité.
2. [ ] **Activer le React Compiler et limiter les rafraîchissements à environ 10 par seconde.** C'est le meilleur gain de fluidité pour peu de code.
3. [ ] **Optimiser les images et charger les onglets à la demande** : premier chargement environ 3 fois plus léger.
4. [ ] **Mettre en place l'intégration continue sur GitHub.**
5. [ ] **Définir le format de données commun avec le bridge**, puis nettoyer `gameUpdate.ts`.

Le détail de chaque point est ci-dessous.

---

## Performances

### Tout le tableau de bord est redessiné à chaque paquet (impact élevé)

Chaque `race_update` remplace tout l'état du jeu, donc tout est redessiné : la colonne pilote, la vue active (tableau d'une vingtaine de relais avec leurs champs, graphique recharts, carte…) et les encarts. Le bridge envoie la télémétrie de ta voiture 20 fois par seconde ; si le serveur relaie à ce rythme, ça fait 20 rendus complets par seconde. Sur un PC de joueur ça passe, sur une tablette ça peut ramer.

Solutions, du moins au plus d'effort :
- [ ] **Activer le React Compiler.** Il mémoïse automatiquement les composants, et React 19 le prend en charge (plugin Babel `babel-plugin-react-compiler` dans `vite.config.ts`). C'est le meilleur gain pour le moindre effort, au prix d'un build un peu plus lent.
- [ ] **Limiter l'affichage à environ 10 rafraîchissements par seconde.** Garder chaque paquet reçu, mais ne redessiner qu'une fois par image du navigateur (`requestAnimationFrame`) ou toutes les 100 ms. L'œil ne voit pas la différence.
- [ ] **Séparer les données rapides des données lentes** : la télémétrie de ta voiture (20 fois par seconde) et le reste (classement, météo, stratégie : 2 fois par seconde ou moins). Chaque vue ne réagirait alors qu'à ce qu'elle affiche, par exemple avec `useSyncExternalStore` ou un petit store. C'est le vrai correctif, à faire si les deux points précédents ne suffisent pas.

Avant et après, mesurer avec le profileur React (React DevTools) pendant une vraie course : c'est le seul moyen de savoir si ces changements sont nécessaires et s'ils suffisent.

### Écriture dans le stockage local du navigateur à chaque seconde (impact faible)

Le compteur de temps de conduite modifie la liste des pilotes chaque seconde. Ça relance l'effet de sauvegarde hors ligne de `src/hooks/useRaceData.ts`, qui appelle `localStorage.setItem`, une écriture synchrone qui bloque le navigateur un court instant.

- [ ] Ne sauvegarder que sur un vrai changement de stratégie, ou une fois toutes les 10 s au maximum.

### Images de la page d'accueil non optimisées (impact moyen)

Il y a 2,7 Mo de JPG dans `src/assets/`, surtout pénalisants au premier chargement sur mobile.

- [ ] Les convertir en WebP ou AVIF à la taille réellement affichée : environ 10 fois plus léger.

### Un seul fichier JavaScript de 835 kB (impact moyen)

Recharts (le graphique de l'onglet Analyse) et toutes les vues sont chargés dès la page d'accueil.

- [ ] Charger chaque onglet à la demande avec `React.lazy` et `Suspense`, à commencer par `AnalysisView`.

---

## Architecture

### Pas de serveur (bloquant)

C'est le plus gros manque technique. Sans serveur, pas de connexion, pas d'équipes, pas de relais en direct entre le bridge et le site, pas d'analyse des sessions. Son code n'est pas dans le dépôt.

- [ ] Un petit serveur Node avec Express, Socket.IO et SQLite dans un dossier `server/`, qui reprend exactement les routes que le site appelle déjà :
  - **Comptes** : `/api/auth/login` et `/api/auth/register`.
  - **Équipes** : `/api/lineups/...`.
  - **Analyse** : `/api/analysis/...`, `/api/telemetry/...`, `/api/tracks`.
  - **Relais temps réel** : il reçoit `telemetry_data` du bridge et renvoie `race_update` au site.

  Il doit se lancer en local avec `npm run dev`, et pouvoir être mis en ligne plus tard sur n'importe quel petit VPS.

### Pas de format de données partagé entre le bridge et le site

`src/engine/gameUpdate.ts` contient 135 `as any`, et la fonction qui cherche le niveau d'adhérence teste une soixantaine de chemins possibles dans les données : le site devine le format au lieu de le connaître.

- [ ] Décrire une seule fois le format envoyé par le bridge : des types communs, ou un schéma JSON partagé entre Python et TypeScript.
- [ ] Supprimer ensuite les suppositions et les `as any` de `gameUpdate.ts`. Le fichier passerait d'environ 840 lignes à quelques centaines.
- [ ] Au passage, faire transmettre au bridge le champ `start_percent` des prévisions météo. Le site suppose aujourd'hui que les points de prévision sont répartis régulièrement sur la course (voir `src/engine/rainCall.ts`).

---

## Qualité du code

- [ ] **Découper les trois fichiers de plus de 800 lignes** : `src/components/LandingPage.tsx`, `src/components/views/AnalysisView.tsx` et `src/engine/gameUpdate.ts`. À faire au moment où on y touchera, pas avant.
- [ ] **Lanceur de tests instable.** Juste après un build (`tsc -b`), le premier lancement de vitest échoue parfois sans exécuter un seul test, avec « Cannot read properties of undefined (reading 'config') » ou « failed to find the current suite » ; le deuxième lancement passe. Désactiver le cache de modules (`fsModuleCache: false` dans `vite.config.ts`) a réduit le problème sans l'éliminer, et la cause exacte n'est pas trouvée. Contournement : relancer les tests. Pistes : un changement de version de vitest, ou un rapport de bug à l'équipe vitest.

**Ce qui est sain et à garder :**
- le moteur (stratégie, alertes) est fait de fonctions pures testées (74 tests) ;
- chaque vue est entourée d'un ErrorBoundary, donc un plantage ne casse pas tout l'écran ;
- la vérification des types et le lint sont propres ;
- les dépendances sont à jour (React 19.2, Vite 7, TypeScript 5.9).

---

## Outillage

- [ ] **Intégration continue** : une GitHub Action qui lance, à chaque push, la vérification des types (`tsc -b`), le lint (`eslint .`), les tests (`vitest run`) et le build (`vite build`). Environ 20 lignes dans `.github/workflows/`.
- [ ] **Tests des composants d'affichage** : le moteur est bien couvert, pas l'interface. Quelques tests de rendu des encarts d'alerte suffiraient pour commencer.

---

## Sécurité (à régler en même temps que le serveur)

- [ ] **Jeton de connexion stocké dans le `localStorage`**, donc lisible par n'importe quel script injecté dans la page. Le remplacer par un cookie `httpOnly` posé par le serveur.
- [ ] **Appels au serveur sans jeton** : plusieurs appels partent sans authentification, dont la suppression d'une session d'analyse (`DELETE /api/analysis/sessions/...` dans `AnalysisView.tsx`). Le serveur doit vérifier qui appelle à chaque requête.
- [ ] **Rôle ADMIN et code manager choisis dans le formulaire d'inscription** : la vérification doit se faire uniquement côté serveur.
- [ ] **Mise à jour automatique du bridge** : elle ne vérifie pas que le fichier téléchargé est authentique. Vérifier au minimum son empreinte SHA-256, ou mieux sa signature.
