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
