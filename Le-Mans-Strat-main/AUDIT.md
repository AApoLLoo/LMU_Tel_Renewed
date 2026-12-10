# Audit global : Le Mans Strat

Audit fait le 10/12/2026 sur la branche `main`. Il porte sur l'usage de l'app de bout en bout et sur ce qui manque. Le détail de l'interface est dans `UX_REVIEW.md`, celui du code et des performances dans `TECH_REVIEW.md`.

**Verdict : l'app est riche et bien pensée pour l'ingénieur de course, mais elle n'est pas utilisable pour une vraie course aujourd'hui.** Le serveur manque : sans lui, la chaîne bridge → site est coupée. L'app n'a par ailleurs jamais été testée avec le jeu.

---

## 1. Le parcours d'une équipe, étape par étape

| Étape | Ce que fait l'app | État |
|---|---|---|
| Créer un compte | Inscription et connexion sur le site | 🔴 Bloqué : pas de serveur |
| Créer l'équipe (lineup) | Nom, catégorie, pilotes, mot de passe d'équipe | 🔴 Bloqué : pas de serveur |
| Installer le bridge | Exe Windows : ID de l'équipe, pseudo, mot de passe | 🟡 Le build fonctionne mais n'a jamais été lancé, et aucune doc pour l'utilisateur |
| Préparer la course | Durée, réservoir, consommations, pilotes (dans Settings) | 🟢 OK |
| Planifier les relais | Tableau des relais, pilote par relais, ratio carburant/énergie | 🟢 OK |
| Suivre en direct | Télémétrie, classement, carte, contrôle de course | 🔴 Bloqué sans serveur ; 🟢 OK en démo |
| Décider en course | Pit Exit, One stop less, neutralisation, pneus pluie | 🟢 OK (testé en démo) |
| Changer de pilote | Bouton CONFIRM PIT STOP, détection par le bridge | 🟡 Le lien entre le pilote détecté par le bridge et le pilote de l'équipe n'est pas vérifié (voir ci-dessous) |
| Communiquer | Chat d'équipe | 🔴 Bloqué : passe par le serveur |
| Analyser après la course | Tours, télémétrie par tour, sessions | 🔴 Bloqué : tout est stocké sur le serveur |
| Gérer les réglages de la voiture | Liste et chargement des setups depuis le jeu | 🟡 Ne fonctionne que sur le PC qui fait tourner le jeu |

Ce qui fonctionne sans serveur : la démo (`npm run dev` puis **DEMO RACE**), la planification et les calculs. Tout ce qui est partagé, en direct ou enregistré en dépend.

### Point à vérifier : identification du pilote

Le bridge n'envoie des données que depuis le PC du pilote qui roule (`is_driving` dans `LMU_BridgeV2-main/bridge_logic.py`). Il identifie ce pilote par le pseudo de son compte, envoyé dans `activeDriverId` (ligne 431).

Sur le site, les pilotes de l'équipe ont des identifiants numériques, créés avec l'équipe (`Date.now()` dans `LandingPage.tsx`). Sans le serveur, rien ne garantit que les deux correspondent. Si ce n'est pas le cas :
- le changement de pilote n'est pas détecté ;
- le temps de conduite n'est compté à personne.

- [ ] Relier explicitement chaque pilote de l'équipe à son compte (pseudo), et tester un changement de pilote réel.

---

## 2. Ce qui manque

### Bloquant

- [ ] **Le serveur** : comptes, équipes, relais en direct, chat, analyse. Son code n'est pas dans le dépôt, il faut le reconstruire. Le détail des routes à reprendre est dans `TECH_REVIEW.md`.
- [ ] **Un mode local sans compte**, avec un bridge et un site sur le même PC ou le même réseau. Il permettrait d'utiliser l'app en solo, ou en équipe sur un réseau local, sans héberger de serveur. C'est le chemin le plus court vers un usage réel.
- [ ] **Un premier vrai test avec LMU**, qui n'a jamais eu lieu : vérifier les données du bridge (consommations, phases du drapeau jaune, prévisions, détection du pilote) face à ce que le site affiche.

### Pour l'ingénieur de course

- [ ] **Historique et export de la course** (CSV ou rapport) : aujourd'hui, tout disparaît quand on ferme la page.
- [ ] **Comparaison entre pilotes** : rythme, régularité, consommation par relais. Les données existent maintenant grâce à l'historique des tours construit par le site.
- [ ] **Arrêts prévus des adversaires**, pour fiabiliser Pit Exit : une voiture qui doit elle-même s'arrêter au prochain tour apparaît aujourd'hui devant alors qu'elle repassera derrière. Le bridge envoie déjà un tour d'arrêt prévu pour chaque voiture (`predicted_pit_lap`).
- [ ] **Alertes sonores et notifications du navigateur** pour les alertes importantes (neutralisation, pneus pluie, temps de conduite) : l'ingénieur ne regarde pas l'écran en continu.

### Pour le pilote

- [ ] **Vue pilote simplifiée** sur téléphone ou tablette, en gros caractères : tour d'arrêt prévu, carburant, objectif d'économie. Elle suppose de réparer d'abord l'affichage mobile, aujourd'hui inutilisable (voir `UX_REVIEW.md`).
- [ ] **Messages de l'ingénieur au pilote** visibles en course : un message affiché en grand ou une alerte sonore, pas un chat à lire.

### Pour le responsable d'équipe

- [ ] **Planning des relais sur 24 h en heure réelle**, qui tienne compte du sommeil et des fuseaux horaires des pilotes.
- [ ] **Règles de temps de conduite par course** (WEC, ELMS, ligues…), plutôt qu'un simple minimum et maximum à saisir.

### Mise en service

- [ ] **Notice d'installation** : comment installer le bridge, le relier à l'équipe, vérifier que les données arrivent. Il n'existe que le README par défaut du modèle Vite.
- [ ] **Indicateur de connexion clair** sur le site, par exemple « bridge connecté, pilote X, dernier paquet il y a 0,2 s », pour savoir tout de suite pourquoi rien ne s'affiche.
- [ ] **Exe du bridge signé**, et une mise à jour automatique qui vérifie le fichier téléchargé. Sans signature, Windows SmartScreen affiche une alerte à l'installation.
- [ ] **Hébergement** du site et du serveur, avec une sauvegarde de la base.

### Données personnelles et règles

- [ ] Le site stocke des comptes et peut stocker les **numéros de téléphone des pilotes** (champ `phone` du type `Driver`). Il faut une mention sur les données personnelles, le RGPD si l'app est ouverte au public, et un moyen de supprimer son compte.
- [ ] Vérifier les **conditions d'utilisation de LMU** pour son API REST et sa mémoire partagée, si l'app devient publique.

---

## 3. Feuille de route recommandée

1. **Rendre l'app utilisable**
   - Construire le serveur, ou commencer par le mode local, plus rapide.
   - Relier le pilote détecté par le bridge à l'équipe.
   - Écrire une notice d'installation.
   - Faire un premier vrai test avec LMU.
2. **La rendre fiable en course**
   - Réparer l'affichage mobile et la colonne d'alertes (`UX_REVIEW.md`).
   - Ajouter l'indicateur de connexion.
   - Limiter les rafraîchissements (`TECH_REVIEW.md`).
3. **L'enrichir**
   - Vue pilote.
   - Alertes sonores.
   - Export de course.
   - Comparaison entre pilotes.
   - Arrêts prévus des adversaires.
4. **L'ouvrir à d'autres équipes**
   - Hébergement.
   - Exe signé.
   - Sécurité (jeton, droits côté serveur, voir `TECH_REVIEW.md`).
   - Mentions sur les données personnelles (RGPD).
