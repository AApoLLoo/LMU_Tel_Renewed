# Une session par équipe, quel que soit le pilote

Approuvé le 2026-12-12 (approche A).

## Intention

Chaque bridge fabrique son id de session (`<équipe>_<TYPE>_<heure du PC>`). Au changement de pilote, le serveur voyait une nouvelle session : le direct repartait de zéro (relais, moyennes). Une course à plusieurs pilotes doit rester une seule session.

## Approches

- **A. Le serveur reconnaît la même session (retenue).** Le bridge annonce aussi depuis combien de temps la session du jeu tourne ; le serveur en déduit l'heure de départ de la session du jeu. Même type, même circuit, départs à moins de 30 secondes : c'est la session en cours, les tours de l'autre bridge y sont rangés. Un redémarrage remet le temps écoulé à zéro, donc nouvelle session.
- B. Les bridges calculent le même id (circuit, type, départ arrondi à la minute) : les horloges des PC diffèrent, un arrondi peut couper une course en deux.
- C. Garder la session du premier pilote tant que type et circuit ne changent pas : un redémarrage sur le même circuit fusionnerait deux courses.

## Conception

- `SessionStarted.elapsed_s: Option<f64>` (temps écoulé dans la session du jeu, `mCurrentET`), rempli par le bridge.
- Serveur, à l'annonce : départ du jeu = maintenant − `elapsed_s`. Gardé avec l'annonce (`announced`).
- À l'application d'une annonce (pilote actif) : même id → rien ; même type et circuit que la session en cours, et départs à 30 s près (deux heures du serveur ; un redémarrage plus tardif est une nouvelle session) → l'id annoncé devient un alias de la session en cours, pas de changement ; sinon nouvelle session (alias vidés).
- Session rechargée après un redémarrage du serveur : départ inconnu → même type et circuit, et la session annoncée a démarré au plus tard 2 minutes après le moment où la session rechargée a été vue (`started_at_ms`) ; une course plus tardive sur le même circuit reste une nouvelle session.
- Annonce sans `elapsed_s` : nouvelle session (comportement d'avant).
- Un tour dont l'id est un alias est accepté et rangé sous l'id de la session en cours.

## Hors champ

- Les traces d'analyse (`POST /api/laps`, enregistrement des tours désactivé par défaut) gardent l'id du bridge.
