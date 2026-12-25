# Refonte de l'interface : site (muret) et bridge

Maquettes validées, à ouvrir dans un navigateur :
- [muret.html](2026-12-12-refonte-ui/muret.html) : écran principal de l'ingénieur, ses états, et les 8 décisions d'ergonomie numérotées.
- [bridge.html](2026-12-12-refonte-ui/bridge.html) : les 7 écrans du bridge à taille réelle (420 × 640).

Ces maquettes sont des pages HTML statiques. Elles fixent le style, la mise en page et les états. On ne copie pas leur code.

## 1. Pourquoi

Le propriétaire trouve les deux applis « pas très belles et pas très utilisables ».

Sur le site, l'écran Stratégie empile une dizaine de cartes de même poids dans une colonne. L'ingénieur doit lire tout l'écran pour savoir s'il a quelque chose à décider. Le style (italique, majuscules espacées, dégradés bleu et rouge, police Chakra Petch) fatigue la lecture.

Sur le bridge, la phrase utile (« est-ce que l'équipe reçoit mes données ? ») est noyée dans trois lignes d'état et une grille de chiffres. Le style est le même que celui du site.

La cible, dans les mots du propriétaire : une ergonomie agréable, claire, détaillée et moderne. Pour le muret : style « pit wall », de la couleur, une vraie passe d'ergonomie, et pas d'aspect « généré par IA ».

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
- L'ingénieur sait en 2 secondes s'il a une décision à prendre, et laquelle.
- Le prochain arrêt se lit d'une traite : quand, qui monte, carburant, pneus, durée.
- La couleur porte du sens, et seulement du sens : pilote, drapeau, classe, code des temps, état.
- Le bridge dit en une phrase si les données du pilote arrivent à l'équipe, et sinon quoi faire.
- Une seule identité pour les deux applis.

**Non-objectifs**
- Pas de nouveau calcul de stratégie : on réutilise les moteurs de `site/src/engine/`, et les ajouts du §6.3 restent petits.
- Pas de thème clair.
- Pas de version mobile dédiée. Le site reste utilisable en largeur réduite (les blocs s'empilent), sans écran spécifique.
- Pas de changement du protocole ni du serveur.

**Anti-objectifs** (ce qui ferait échouer la refonte, même si elle « marche »)
- Un écran où tout est coloré, donc où rien ne ressort.
- Un style qu'on pourrait poser sur n'importe quel produit : cartes à liseré coloré, étiquettes EN MAJUSCULES espacées, dégradés, lueurs, émojis en guise d'icônes.
- Un chiffre figé affiché comme s'il était à jour.
- Perdre une information ou une action qui existe aujourd'hui.

## 3. Contraintes

- Le site est en React 19 + Tailwind 3. Le bridge est en React 19 + Tailwind 4 dans Tauri. On ne les fusionne pas.
- Le bridge doit marcher hors ligne : les polices sont embarquées (`@fontsource`), pas chargées depuis Google.
- Tous les textes sont en français.
- Les tests existants (Vitest + Testing Library) doivent continuer de passer. Ils cherchent souvent par texte ou par rôle, donc un texte qui change se met à jour dans le test au même moment.
- L'accessibilité ne recule pas : un état n'est jamais indiqué par la couleur seule, le focus clavier est visible, les rôles ARIA actuels restent.

## 4. Approches envisagées

| Approche | Principe | Pour | Contre |
|---|---|---|---|
| **A. Tokens d'abord, puis écran par écran (retenue)** | On pose les couleurs, la typo et les composants de base dans chaque appli, puis on refait chaque écran sur ces bases, un par un, en gardant ses calculs et ses tests | Chaque étape se livre et se teste seule ; aucune donnée ni calcul n'est touché par le style | Pendant la transition, les écrans pas encore refaits restent dans l'ancien style |
| B. Restyle global en une fois | On change les classes partout d'un coup | Le résultat est homogène tout de suite | Énorme diff impossible à relire ; casse beaucoup de tests d'un coup ; ne règle pas l'ergonomie, seulement le style |
| C. Paquet de design partagé entre site et bridge | Un paquet npm commun pour les tokens et les composants | Une seule source | Tailwind 3 d'un côté, Tailwind 4 de l'autre : il faudrait aligner les versions d'abord. Trop lourd pour une trentaine de valeurs |

Choix : **A**, décidé par moi, puisque le propriétaire m'a laissé le « comment ». Les tokens (≈ 30 variables CSS) sont recopiés dans les deux applis, avec un commentaire qui renvoie à ce document comme référence.

## 5. Le système visuel (commun aux deux applis)

### 5.1 Couleurs

Neutres « encre », légèrement bleutés :

| Rôle | Valeur |
|---|---|
| Fond le plus profond (barre du haut, pied) | `#07080d` |
| Fond de page | `#0b0d14` |
| Carte | `#11141c` |
| Surélevé (ligne active, champ, bouton secondaire) | `#1a1e28` |
| Filet | `rgba(238,240,245,.08)` |
| Texte principal / secondaire / discret | `#eef0f5` / `#a3a9b8` / `#7a8296` |

Couleurs qui portent un sens, et uniquement celui-là :

| Sens | Valeur | Où |
|---|---|---|
| Notre équipe, sélection | bleu NMFS `#3b7bf6` | notre voiture, le relais sélectionné, le focus |
| Pilotes | palette par défaut `#5b8def`, `#e39b4c`, `#3fb89a`, `#c678dd`, `#e06c75`, `#d7ba7d` | partout où le pilote apparaît. La couleur reste celle choisie dans le plan (`plan.drivers[user].color`, `setDriverColor`) ; cette palette remplace seulement `PALETTE` dans `engine/inputs.ts` pour les pilotes sans choix |
| Drapeau jaune / safety car | `#f2c94c` | bandeau de décision, marques sur la frise |
| Bon / marge | `#4cc38a` | connexion OK, marge carburant, record perso |
| Problème | `#e5484d` | erreur, connexion coupée, dépassement |
| Meilleur tour / secteur | `#b48cf2` | code des écrans de chrono |
| Plus lent | `#f2c94c` | code des écrans de chrono |
| Pluie | `#8fb0ff` en hachures | prévision et pluie sur la frise |
| Classes | Hypercar `#d9434b`, LMP2 `#3d7fe0`, LMGT3 `#2fa66a` | pastilles de classe (remplacent `classes.ts` si les valeurs diffèrent) |

Le tricolore (`#2563eb`, `#f1f1f1`, `#dc2626`) n'est plus qu'une signature : trois barres de 3 à 4 px devant le nom de l'équipe. Il disparaît en bandeau et en dégradé de fond.

À proscrire : dégradés entre deux teintes sur les surfaces, lueurs, ombres colorées, fonds radiaux. Seule exception : le ciel de la frise (§6.2).

### 5.2 Typographie

- **IBM Plex Sans** pour l'interface (400, 500, 600 au plus) et **IBM Plex Mono** pour tous les chiffres, avec `tabular-nums`. Les deux viennent de `@fontsource`. On retire Chakra Petch et JetBrains Mono.
- Tailles : 12 (étiquettes, méta), 13 (texte), 17–18 (valeurs), 26–28 (titres de bloc, chiffres clés), 44 (temps restant, le plus gros chiffre du muret).
- Étiquettes en casse normale, sans espacement de lettres : « Prochain arrêt », pas « PROCHAIN ARRÊT ».
- Pas d'italique. La hiérarchie vient de la taille et de la couleur, pas de la graisse.

### 5.3 Formes, icônes, mouvement

- Grille de 4 px. Rayons : 4 à 6 pour les pastilles et les touches, 8 pour les boutons et les champs, 12 à 14 pour les cartes, 16 pour le cadre.
- Profondeur : un palier de surface plus un filet. Pas d'ombre, sauf sur les info-bulles.
- Icônes : `lucide-react`, 16 px, trait 1,5, couleur du texte. Elles remplacent les émojis (⚡ ⚙ ⎋ ✕).
- Bouton principal : fond `#eef0f5`, texte sombre. Bouton secondaire : surface surélevée plus filet.
- Raccourcis clavier en touches (`Kbd`). Un `Kbd` existe déjà dans le site : on le restyle.
- Mouvement : transitions de couleur et d'opacité en 120 à 180 ms, `cubic-bezier(0.22,1,0.36,1)`. Aucune animation en boucle, sauf un indicateur réellement « en direct ».

## 6. Le site

### 6.1 Navigation

Les onglets passent de 5 à 6. Le contenu de chaque vue actuelle est réparti ainsi :

| Nouvel onglet | Contenu | Vient de |
|---|---|---|
| **Muret** (par défaut) | bandeau de décision, temps et position, prochain arrêt, carburant, écarts, appels, frise, relais à venir, voitures autour de nous | `StrategyView` (le haut), une partie de `LiveView` |
| **Relais** | plan complet des relais (`StintTable`), réglages de course, calculateur carburant, temps de volant, pneus | `StrategyView` (le plan) |
| **Classement** | tableau complet du peloton, filtres de classe | `LiveView` |
| **Analyse** | rythme par pilote, secteurs, dégradation et usure des pneus, télémétrie de la voiture | cartes calmes de `StrategyView`, `TelemetryView` |
| **Direction de course** | phase, drapeaux, pénalités, météo et prévisions | `RaceControlView` |
| **Carte** | inchangé sur le fond | `MapView` |

Ce que je décide (à vérifier en relisant) :
- **La colonne pilote de gauche (`DriverColumn`) disparaît.** Sur le Muret, son contenu est dans le haut de l'écran. Sur les autres onglets, la barre du haut affiche en petit le temps restant, la position et « arrêt dans N tours », pour garder le contexte. La préférence `wideDriverColumn` part avec elle.
- La barre du haut contient : la marque, les onglets (avec un compteur discret quand c'est utile), l'état du bridge et l'âge des données.

### 6.2 L'écran Muret

La maquette [muret.html](2026-12-12-refonte-ui/muret.html) fait foi pour la mise en page. Ses 8 décisions :

1. **Bandeau de décision.** Il apparaît en haut, en jaune drapeau, quand `calculateCautionPit` renvoie `PIT_NOW` ou `STAY_OUT` pendant une neutralisation. Il pose une question fermée (« Safety car : on rentre ce tour ? ») et chiffre les deux choix (gain de l'arrêt immédiat contre le plan). Il affiche « ligne dans ~m:ss », calculé avec `lap_distance_m`, `track_length_m` et la vitesse, et libellé honnêtement comme la ligne et non l'entrée des stands. Deux boutons :
   - « Rentrer ce tour » (touche `R`) modifie le plan : le relais en cours finit au tour actuel. On passe par `edit` / `setStint`, comme les raccourcis ↑ ↓ existants, et c'est annulable par Ctrl+Z.
   - « Garder le plan » masque le bandeau jusqu'à la fin de cette neutralisation.

   Le bandeau de pluie suit le même modèle quand `calculateRainCall` demande un arrêt (`BOX_WETS` / `BOX_SLICKS`). S'il y a deux décisions en même temps, elles s'empilent, la neutralisation en premier.
2. **Où en est la course :** temps restant en 44 px, heure en piste (`time_of_day_s`), tour, heure d'arrivée estimée, position avec la pastille de classe.
3. **Prochain arrêt en compte à rebours :** une case par tour du relais en cours, à la couleur du pilote, avec les tours faits pleins. Dessous : qui monte, carburant à ajouter (`nextStopFuel`), pneus, arrêt plus voie des stands (`pitTimeSeconds`, `pitLaneLoss`). En haut à droite : « dernier tour possible : N », le plus petit entre le carburant et l'énergie restants.
4. **Carburant « on tient ? » :** jauge sur `fuel_capacity_l`. Le segment « jusqu'à l'arrêt » est à la couleur du pilote, le segment « marge » est vert, puis jaune sous 1 tour de marge, puis rouge sous 0. Le même chiffre en tours est écrit à côté, donc la couleur n'est jamais seule.
5. **Écarts qui disent la suite :** l'écart avec la voiture devant et la voiture derrière, plus la tendance en s/tour. La tendance est calculée sur nos 5 derniers tours, en mémorisant `gap_next_s` à chaque tour bouclé, dans la mémoire du navigateur seulement. Quand la tendance est sûre, on affiche « contact dans ~N tours ». Une tendance sur moins de 3 tours ne s'affiche pas.
6. **Frise de la course**, la seule zone riche en couleur. Elle couvre la session du départ à l'arrivée (`elapsed_s`, `end_s`). On y voit :
   - le ciel : jour, coucher, nuit, lever, à partir de `time_of_day_s` ;
   - un bloc par relais à la couleur du pilote (passés à 40 % d'opacité, en cours avec un contour) ;
   - les neutralisations passées en jaune : le client note les passages de `game_phase` à 6 et retour, en mémoire seulement. Une neutralisation antérieure à l'ouverture de la page n'apparaît pas, et c'est accepté ;
   - la pluie prévue en hachures (`forecast` : nœuds dont `rain_chance` ≥ 50 %) ;
   - le trait « maintenant » et le dernier tour possible pour l'arrêt.

   Au survol d'un relais, une info-bulle donne son détail. Un clic le sélectionne, comme dans le tableau.
7. **Relais à venir** (les 4 prochains) avec édition sur place : − / + sur le relais sélectionné, les raccourcis existants rappelés en touches, et le temps de volant de chaque pilote en barre par rapport au maximum (`calculateDriveTime`). Le plan complet est dans l'onglet Relais.
8. **Fraîcheur des données :** « données de il y a X s » dans la barre du haut, à partir de `lastDataAt`. Au-delà de 5 s, un bandeau rouge (« Plus de données de Lucas depuis 18 s ») remplace la ligne d'appels, et tous les chiffres dynamiques passent à 45 % d'opacité.

Appels calmes : sous le bandeau, une liste type journal de direction de course. Chaque ligne a une heure, un petit carré couleur drapeau et une phrase, plus un bouton seulement si une action existe. On y trouve les limites de piste, la pluie qui approche (`RAIN_SOON`), les pneus qui ne suffiront pas (`tyreShortfall`) et l'arrêt en moins possible (`fuelSaving`). Sans appel, une seule ligne : « Rien à décider ».

Les cartes calmes (rythme, secteurs, dégradation, usure) quittent le Muret pour l'onglet Analyse.

### 6.3 Ce qui est nouveau (et pas seulement du style)

Calculé côté client, sans toucher au protocole :
- le temps jusqu'à la ligne (décision 1) ;
- le dernier tour possible (décision 3) ;
- la tendance d'écart (décision 5) ;
- le ciel et la pluie prévue sur la frise (décision 6) ;
- le seuil de fraîcheur des données (décision 8) ;
- l'action « Rentrer ce tour » et le masquage du bandeau (décision 1).

Hors périmètre, pour plus tard : le temps jusqu'à l'entrée des stands (il faudrait connaître sa position sur chaque circuit) et la fenêtre d'arrêt « au plus tôt ».

### 6.4 Les autres pages

L'accueil (connexion), Équipes, Membres de l'équipe et la Démo appliquent le système sans maquette dédiée :
- **Connexion :** même schéma que celle du bridge (ce que fait l'outil en une ligne, deux champs, un bouton). Le lien démo reste.
- **Listes** (équipes, membres) : lignes de 52 px avec un filet, le rôle sous le nom, un chevron.

Les composants de `site/src/ui/` (`Badge`, `Button`, `Card`, `Field`, `Kbd`, `Modal`, `Stat`, `Tabs`) sont restylés en place, sans changer leur API quand c'est possible. `Card` perd sa variante colorée (`variant="info"`).

## 7. Le bridge

La maquette [bridge.html](2026-12-12-refonte-ui/bridge.html) fait foi. La fenêtre garde sa taille de 420 × 640.

- **En-tête :** tricolore, nom de l'équipe, pseudo. Icônes lucide pour les réglages et la déconnexion. La mise à jour disponible devient un bouton discret dans l'en-tête et une ligne dans les réglages, à la place du bandeau bleu.
- **Course.** Le bloc du haut est une phrase d'état plus la chaîne Jeu → Bridge → Serveur. La phrase est choisie à partir de `game`, `server.kind` et `driver` :

| Situation | Couleur | Phrase | Chaîne |
|---|---|---|---|
| en piste, connecté, au volant | vert | « Tout passe, l'équipe te voit » | deux liens verts, âge du dernier paquet |
| serveur `retrying` / `connecting` | rouge / jaune | « L'équipe ne te reçoit plus » plus le délai de réessai et « rien n'est perdu » | lien 2 en pointillés rouges |
| `unauthorized` | rouge | « Session expirée » plus le bouton « Se reconnecter » | lien 2 rouge |
| `refused` | rouge | le message du serveur | lien 2 rouge |
| jeu `not_running` | gris | « Lance Le Mans Ultimate » | lien 1 gris |
| `no_frames` / `in_menu` | gris | « Dans les menus, en attente de la piste » | lien 1 gris |
| `presence_only` | bleu | « Lucas roule, tu es en attente » plus « Ton bridge enverra tes données dès que tu prends le volant » | lien 1 « spectateur », lien 2 vert « présence » |

  Dessous : les chiffres de la voiture (position et classe, tour, relais, carburant, énergie, conso, dernier tour). En pied : « tours enregistrés » avec le nombre en attente (`laps_pending`), mis en avant dans une carte quand il est supérieur à 0 et que la connexion est coupée. Quand le flux est coupé, les chiffres passent à 55 % d'opacité.
- **Connexion, Choix d'équipe, Journal :** comme dans la maquette. Le journal utilise un filtre segmenté (Tout / Alertes / Erreurs) à la place de la liste déroulante. « Alertes » montre les avertissements et les erreurs, « Erreurs » seulement les erreurs. Le niveau debug apparaît dans « Tout » quand le mode debug est actif.
- **Réglages :** interrupteurs appliqués immédiatement pour « Enregistrer mes tours » et « Journal détaillé » (appel `setOptions` à chaque bascule, en revenant à l'ancien état en cas d'erreur). L'adresse du serveur, dans « Avancé », garde un bouton « Appliquer », parce qu'une faute de frappe couperait la connexion. Chaque option a une phrase d'aide.
- La navigation du bas Course / Journal devient un contrôle segmenté.

## 8. Ordre de réalisation

Chaque étape se livre seule et garde les tests au vert :

1. Tokens, polices et icônes dans les deux applis ; restyle des composants de base (`site/src/ui/*`, classes de `theme.css` du bridge).
2. Bridge : en-tête, écran Course et ses états, puis Connexion, Équipes, Réglages, Journal.
3. Site : barre du haut, nouveaux onglets et répartition des vues (§6.1), suppression de la colonne pilote.
4. Site : écran Muret, décisions 2, 3, 4, 7 et 8 (restyle et réorganisation de calculs existants).
5. Site : frise (décision 6), tendance d'écart (5), bandeau de décision et son action (1).
6. Site : Relais, Classement, Analyse, Direction de course, Carte et pages hors tableau de bord dans le système.

## 9. Laissé au constructeur

- Le découpage exact en composants et les noms de fichiers.
- Comment mapper les tokens dans Tailwind 3 (site) et Tailwind 4 (bridge).
- Les valeurs exactes du ciel (heures de transition, couleurs intermédiaires), tant que la nuit se lit clairement.
- Le comportement de la frise pour une session sans `end_s` (course au nombre de tours) : la frise s'appuie alors sur les tours plutôt que sur le temps.
- Les textes des états non montrés en maquette, dans le ton du §7 : une phrase, ce qui se passe, ce qu'il faut faire.
