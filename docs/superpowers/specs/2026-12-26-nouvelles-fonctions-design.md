# Nouvelles fonctions : fiabilité, équipe, Paddock, progrès, après-course

Demande du 26/12/2026 : tout construire, dans l'ordre de la liste, sans validation intermédiaire.
Chaque lot est livré, testé et enregistré avant le suivant. Règles communes : aucune donnée inventée
(sans mesure : « — » ou une phrase), aucun fichier de setup existant modifié, aucun code ni mot de
passe écrit dans un fichier ou un journal, aucune nouvelle dépendance de plus de quelques lignes utiles.

## Lot 1 : fiabilité

**Nombre de tours.** Aujourd'hui, la cible est celle du leader au général, sans ses arrêts. La cible
devient le nombre de tours que *ma* voiture fera : temps restant jusqu'au drapeau, à mon rythme, moins
mes arrêts prévus. Le drapeau tombe quand le leader passe la ligne après la fin du temps ; ma voiture
finit son tour. Sans tour mesuré : l'estimation du jeu pour ma voiture. Le plan est calculé jusqu'à
l'arrivée (garde-fou à 200 relais), donc `lookahead` disparaît.

**Sauvegardes.** Au démarrage, avant d'ouvrir les données : si la version de l'appli a changé depuis le
dernier lancement, tout le dossier de données (sauf les sauvegardes) est copié dans
`sauvegardes\<date> (<version d'avant>)`. Cela couvre la mise à jour automatique et l'installeur lancé
à la main. On garde les 3 dernières. Réglages > Sauvegardes : liste et
« Revenir à celle-ci ». Revenir met d'abord les données actuelles de côté, dans une sauvegarde qui
n'est jamais effacée toute seule. Une copie qui échoue est dite dans le journal, et retentée au
lancement suivant.

**Rapport de panne.** Le journal est aussi écrit dans un fichier (1 Mo, puis un fichier d'avant), et
une panique de l'appli s'y inscrit. Bouton « Rapport de panne » dans Journal : un fichier texte sur le
Bureau, avec version, Windows, mode, état du jeu et des liaisons, réglages, taille des données et
dernières lignes. Codes d'invitation, jetons et nom du compte Windows y sont masqués.

**Relais de secours.** Réglage « Relais de secours », éteint par défaut. La liaison directe reste
cherchée d'abord (20 s) ; sans elle, la liaison passe par un relais public d'iroh, chiffrée de bout en
bout : le relais voit les adresses et le volume, jamais le contenu. Il faut l'accord des deux PC. L'écran
dit « par relais ».

**Essai à deux.** Une fiche pas à pas, `docs/essai-a-deux.md` : quoi faire, ce qu'on doit voir, quoi
envoyer si ça ne marche pas.

**Version publiée.** En dernier, quand tout est construit : version 0.2.0, installeur, signature et
`latest.json` dans une « release » GitHub.

## Lot 2 : équipe et stratégie

**Disponibilités.** Dans le plan partagé, chaque pilote a des absences « de HH:MM à HH:MM », répétées
chaque jour et gardées en temps universel (chacun les lit à son heure). La rotation automatique saute un
pilote absent pendant son relais ; s'ils le sont tous, elle ne change rien. Un pilote choisi à la main
n'est jamais remplacé : le relais est marqué « indisponible » dans le tableau, le direct et les
scénarios. « Proposer » offre « Selon les disponibilités ». Avant la course, il faut l'heure réelle du
départ ; sans elle, rien n'est signalé.

**Rappel de relais.** Sur le PC du pilote qui va prendre le volant : une notification Windows 30 min puis
10 min avant, d'après le plan suivi. Si le relais recule de plus de 5 min, le rappel est redonné. L'appli
peut être réduite près de l'heure, mais la page de la course doit y être ouverte.

**Météo.** D'après la météo que le jeu donne pour la course : les périodes où la pluie est probable (50 %
ou plus), le tour où passer en pneus pluie, celui où revenir aux slicks. « Préparer le plan pluie »
ajoute un scénario : le plan suivi, coupé à ces tours ; un arrêt déjà prévu à deux tours près sert au
changement. Aucun écart en secondes n'est affiché pour ce plan : l'appli ne sait pas ce que coûte un
tour sous la pluie.

**Partager une stratégie.** Dans « Mes stratégies », un interrupteur par stratégie : les autres PC du
Paddock la voient et peuvent la charger ou la garder. L'équipe, elle, partage déjà le plan à l'écran.

## Lot 3 : Paddock

**Notifications.** Données par l'appli, même fenêtre réduite : un ami prend la piste (son garage n'est pas
fermé, et il n'y était pas depuis 10 min) ; quelqu'un passe devant mon tour alors que j'étais premier d'un
défi, y compris pendant que mon PC était éteint ; on m'appelle à un muret ; quelqu'un propose une course.
Un message du chat est annoncé par la page de la course quand elle n'est pas sous les yeux. Rien au
démarrage pour ce qui était déjà là. Tout passe par l'interrupteur « Notifications ».

**Calendrier.** `calendrier.json` : circuit, date et heure (chacun les lit à son heure), durée et note
facultatives, et la réponse de chacun (« Je viens », « Je ne peux pas »). La liste se copie de PC en PC
comme les défis : une réponse porte un numéro qui monte, le plus grand gagne, donc une horloge fausse ne
change rien. Seul l'auteur retire sa course. Une course disparaît 6 h après sa fin. 20 courses au plus.
Page « Calendrier » avec compte à rebours, et la prochaine en haut du Paddock.

**Exclure, changer le code.** N'importe quel membre peut le faire : il n'y a pas de chef dans un Paddock.
Le nouveau code part tout seul vers les PC restants, tout de suite ou à leur retour : un PC déjà connu est
reconnu à son identité (clé du PC), pas à son vieux code. Un PC exclu est coupé partout, il lit « Tu as été
retiré de ce Paddock », et son vieux code n'ouvre plus rien. Lui donner le nouveau code le fait revenir.
Le code ne va que dans le gestionnaire d'identifiants Windows ; `paddock.json` ne garde que le numéro du
code et les identités exclues.

**Carte d'un garage discret.** Le classement d'un garage discret donne déjà la place des voitures. Le tracé
vient de mon PC s'il connaît ce circuit ; sinon il se dessine au passage des voitures. Rien de plus n'est
demandé à l'autre.

## Lot 4 : Pour progresser

**Où.** L'onglet Entraînement gagne quatre parties : « Séries » (l'existant), « Tour idéal », « Progrès »,
« Mes données » (en mode Seul). L'onglet Setup en gagne trois : « Ma voiture » (l'existant), « Mes setups »,
« Créer un setup » (dans l'appli : les fichiers du jeu sont sur ce PC).

**Tour idéal.** Sur la séance choisie, au plus les 15 tours valides les plus rapides, avec leur télémétrie. Le meilleur
tour donne les virages (mêmes coupures que « Où va le temps » : au bout des lignes droites). Chaque morceau garde
le meilleur temps de tous les tours ; la somme est le tour idéal. Les morceaux d'un tour font exactement son
temps. Page : temps idéal, meilleur tour, écart, et les virages triés par ce qu'il reste à y gagner, avec le tour
qui a fait mieux et le bouton pour comparer les deux. Il faut deux tours valides ; sinon une phrase.

**Tout ce qui a été roulé.** `GET /api/teams/{id}/runs` : chaque sortie des stands de l'espace, avec circuit, type
de séance, date, voiture, réglages, pilote, et les temps de ses tours valides hors stands. Fermé aux visiteurs.
Progrès et bibliothèque se calculent dans la page.

**Progrès.** Par circuit et par voiture (nom sans numéro), pour un pilote : mois par mois, meilleur tour, écart avec le
meilleur d'avant, régularité (médiane de « Écart entre les tours » des séries d'au moins 5 tours propres), tours
propres. Piste sèche seulement (humidité ≤ 5 %), c'est écrit. Une courbe du meilleur tour par jour roulé.

**Mes setups.** Deux sorties avec les mêmes réglages sur le même circuit, la même voiture et la même météo (sec ou
mouillé) sont le même setup. Carburant, énergie, arrêts et gommes n'en font pas partie : ils se choisissent à
chaque sortie. Nom : celui du fichier du jeu qui a exactement ces réglages, sinon celui donné à une série, sinon
la date. Triés du plus rapide au plus lent par circuit ; meilleur tour, rythme, tours. Deux setups cochés : leurs
différences.

**Créer un setup.** Vérifié sur un vrai fichier : les crans du `.svm` sont ceux que le jeu montre (56 réglages sur
56 identiques entre un fichier chargé et la sortie qui a suivi). On part d'un fichier du jeu, on change des crans, on enregistre un
**nouveau** fichier dans le dossier du circuit choisi : jamais un fichier remplacé. Les bornes de chaque réglage
viennent d'une sortie avec la même voiture ; sans elle, on ne modifie rien et on le dit. Le jeu ne nomme jamais le
modèle d'une voiture : une sortie est celle de la voiture du fichier quand au moins 10 réglages y sont au même cran,
qu'au moins 70 % d'entre eux y ont le même texte, et que tous les crans du fichier tiennent dans ses bornes. Vérifié
sur de vraies sorties : 78 à 83 % pour la bonne voiture, 37 % au plus pour les trois autres. Depuis « Mes setups », « En faire un fichier » reprend les réglages
d'une sortie dans un fichier de la même voiture. Le texte d'un cran jamais vu n'est pas inventé : « cran 12 ».
Les octets non modifiés du fichier restent tels quels.

**Essai guidé.** Dans Séries, « Essai guidé » : 1. cinq tours propres de référence ; 2. au garage, un seul réglage
change (gauche et droite d'un même essieu comptent pour un), l'appli le vérifie, et dit quoi remettre s'il y en a
plusieurs ; 3. cinq tours propres ; 4. le verdict de la comparaison existante, puis « Garder » (devient la
référence) ou « Revenir en arrière » (elle reste, on remet le réglage). Rien n'est deviné : tout se lit dans les séries.

**Mes données.** Poids du fichier, et de chaque séance. Effacer une séance (route existante). « Alléger » : la
télémétrie des séances plus vieilles que 1, 3 ou 6 mois disparaît, sauf celle du meilleur tour valide de chaque
séance ; temps, relais et réglages restent. Puis le fichier est resserré. Une confirmation dit ce qui part.
En mode Seul seulement : une course en équipe a la même base sur plusieurs PC.

**Exporter un tour.** Dans Télémétrie : CSV (une ligne par point enregistré, toutes les courbes ; points-virgules et
virgules décimales, pour l'Excel français) ou MoTeC (`.ld`,
50 Hz, courbes de l'appli). Dans l'appli, le fichier va dans Téléchargements et s'y montre ; dans un navigateur, il se
télécharge. MoTeC n'est pas installé ici : le format suit celui d'un lecteur public, relu par un test.

## Lot 5 : Après la course

**Où.** L'onglet Résumé gagne deux parties, fermées aux visiteurs : « La séance » (l'existant), « Revoir » (une course
gardée) et « Saison ».

**Ce que le serveur garde en plus** (migration 0009). Il ne gardait ni l'heure des passages, ni le résultat.
- L'heure de fin de chaque tour de chaque voiture, sur l'horloge de la séance : `field_laps.end_s`. Elle vient de
  l'heure de début de tour donnée par le jeu (`mLapStartET`), exacte ; à défaut, de l'heure où le tour a été vu.
  Additionner les temps au tour ne suffit pas : dans une vraie course, 10 à 20 % des tours sont annulés, donc sans temps.
- Les neutralisations : `cautions` (début, fin).
- Le résultat de notre voiture, à son arrivée, à son abandon ou à la fin de la séance : `results` (statut du jeu, place,
  place dans la classe, nombre de voitures, tours, voiture, et la stratégie telle qu'elle était). Récrit si la place
  change ensuite.

**Lire.** `GET /api/sessions/{id}/race` : la séance, nos tours, les tours et arrêts de toutes les voitures, les
neutralisations, le résultat, le plan scellé s'il y en a un. `GET /api/teams/{id}/season` : chaque séance avec ses
tours, son temps roulé par pilote, son meilleur tour et son résultat. Les deux fermés aux visiteurs.

**Revoir.** Un choix de course, puis le mur : le circuit avec toutes les voitures, le classement, la course en un trait,
les moments clés. En bas : lecture, vitesse (×1, ×10, ×60, ×300), curseur sur toute la course ; Espace met en pause.
Les places et les écarts sont exacts à chaque passage sur la ligne ; entre deux passages, la voiture avance à vitesse
constante, arrêts au stand retirés, et c'est écrit. Un tour sans heure entre deux tours datés se place entre eux.
Une course gardée avant cette version n'a pas d'heures : on le dit, on ne l'invente pas.

**Où la course s'est jouée.** Pour les voitures de la classe arrivées une ou deux places devant ou derrière nous : le
dernier tour où l'ordre entre nous a changé, et pourquoi : pendant notre arrêt, pendant le leur, ou en piste. Un clic y
va, 20 s avant. Avec, comme dans le résumé : nos arrêts, le meilleur tour, les neutralisations. Le trait : l'écart avec
chacune de ces voitures, tour après tour.

**L'image.** 1200 × 675, dessinée dans la page : circuit, date, classe, place, tours, arrêts, meilleur tour et son
pilote, puis deux lignes de relais, « Prévu » et « Fait », une couleur par pilote. Prévu : le plan scellé, sinon le plan
gardé au début de chaque relais ; sans plan, une seule ligne. « Copier l'image » (à coller dans Discord) ou
« Enregistrer ». Rien ne part tout seul.

**Saison.** Par année : heures roulées (par pilote s'il y en a plusieurs), courses finies sur courses commencées,
podiums de classe, victoires. La liste des courses, avec « Revoir » et « Image ». Dans l'appli, avec un Paddock : les
points entre amis, un point par ami battu à chaque défi. Une course d'avant cette version compte dans les heures ;
son résultat n'est pas connu, et c'est écrit.
