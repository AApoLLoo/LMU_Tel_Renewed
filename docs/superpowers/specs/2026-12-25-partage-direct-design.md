# Partager sa session de PC à PC

Rédigé le 2026-12-25. Antoine a demandé la fonction et a dit de tout exécuter sans attendre son accord : les points marqués **(choix de Claude)** n'ont donc pas été relus.

Complète [les trois modes](2026-12-25-trois-modes-design.md) : ce n'est pas un quatrième mode, mais une option du mode *Seul*.

## Intention

Rouler seul, ou faire une course sans relais, et montrer sa session à des amis : télémétrie, tours, et si on le veut les setups. Personne n'héberge de serveur.

## Ce qu'Antoine a demandé

- Rejoindre une session même en essais seul ou en course sans relais.
- Partager ses télémétries et, si possible, des setups.
- Ne pas passer par un serveur entre les PC.

## Buts

1. Un pilote clique « Partager ma session » et envoie un code. Ses amis le collent et cliquent « Rejoindre ».
2. Chacun voit le tableau de bord des autres en direct, et compare ses tours aux leurs.
3. Chacun choisit s'il montre son setup, et quels fichiers de setup il propose.
4. Si celui qui a ouvert le partage s'en va, les autres restent reliés entre eux.

## Non-buts

- Remplacer la « Course en équipe » : pas de stratégie commune, de chat ni de relais.
- Garder une copie des séances des autres.
- Marcher quand aucune liaison directe n'est possible.

## Anti-buts

- Mes anciennes séances, ma stratégie ou mon chat visibles par un ami.
- Un ami qui modifie quelque chose chez moi.
- Un setup existant écrasé.
- De la télémétrie qui passe par un serveur sans qu'on le sache.

## Approches

- **A. iroh (QUIC chiffré, perçage de box). Retenue.** Deux PC derrière des box se relient directement. Il faut un point de rendez-vous public pour qu'ils se trouvent ; il ne reçoit aucune télémétrie. Bibliothèque lourde, mais c'est exactement son métier. Essayé sur ce PC : relié en 0,6 s, direct en 1 s.
- **B. Ouvrir un port sur la box (UPnP).** Aucun rendez-vous, mais ne marche pas sur beaucoup de box et de connexions mobiles, et tout le chiffrement serait à écrire.
- **C. Tunnel Cloudflare, comme la « Course en équipe ».** Marche partout, mais toutes les données passent par un serveur. Contraire à la demande.

## Conception

### La liaison

- Chaque partage crée une identité neuve et un secret de 16 octets. Le code contient l'identité, le secret et l'adresse du rendez-vous. Quitter le partage rend le code mort.
- **Le rendez-vous.** Les relais publics d'iroh mettent les PC en relation : ils voient les adresses IP des PC et des échanges chiffrés, jamais leur contenu.
- **Direct ou rien.** L'appli n'envoie rien tant que la liaison n'est pas directe. Après 20 s sans liaison directe, elle abandonne et le dit. Si une liaison directe est perdue plus de 5 s, elle est coupée puis retentée. **(choix de Claude)** : un relais chiffré aiderait les box les plus fermées, mais ce serait passer par un serveur.
- Tous les PC se relient deux à deux. Celui qui accueille un nouveau lui donne la liste des autres. N'importe quel participant peut donner son propre code. 8 participants au plus **(choix de Claude)**.

### Ce qu'un ami voit

Le serveur de l'appli répond aux amis par une seconde porte, en **lecture seule**, qui n'est ouverte sur aucun port : elle n'existe que dans la liaison chiffrée.

| Donnée | Visible |
|---|---|
| Voiture en direct, plateau, tours, relais, météo, circuit | oui |
| Traces des tours de la dernière séance et des suivantes | oui |
| Séances plus anciennes | non |
| Stratégie, chat | non |
| Valeurs du setup de la voiture | seulement si « Montrer mon setup » est coché (décoché par défaut) |
| Fichiers de setup | seulement ceux que l'on coche |

Toute écriture est refusée par le serveur, pas seulement cachée à l'écran.

### Voir un ami

« Voir » ouvre le tableau de bord de l'ami à la place du mien, avec le site de **mon** appli : aucun code ne vient de chez lui. Dans « Télémétrie », mes séances s'ajoutent aux siennes, marquées « Moi » : on compare son tour au mien. « Revenir à ma session » remet tout en place. Mes propres tours continuent de s'enregistrer chez moi.

### Setups

- L'appli lit les fichiers `.svm` de `UserData\player\Settings\<circuit>` du jeu. Le dossier du jeu se trouve par Steam.
- « Enregistrer » chez l'ami crée toujours un **nouveau** fichier dans le dossier du même circuit, avec le nom du pilote. Si le nom est pris, un numéro s'ajoute.
- Un nom qui sort du dossier, un nom réservé de Windows ou un fichier de plus de 256 Ko est refusé.

### L'écran

```
┌ Partage ──────────────────────────────┐
│ Ton nom  [Antoine        ]            │
│ [Partager ma session]                 │
│ ou colle un code [..........] [Rejoindre]
└───────────────────────────────────────┘
┌ Partage ouvert ───────────────────────┐
│ Code NMFS…            [Copier]        │
│ ● Paul   direct, 18 ms       [Voir]   │
│    Monza_quali.svm   [Enregistrer]    │
│ ○ Léa    connexion…                   │
│ ☐ Montrer mon setup                   │
│ Mes fichiers : ☐ Monza course.svm     │
│ [Quitter le partage]                  │
└───────────────────────────────────────┘
```

Le partage s'arrête quand on quitte l'appli ou le mode *Seul*. Le code n'est ni enregistré ni écrit dans le journal.

## Comment on saura que ça marche

- Deux applis sur ce PC, chacune avec ses données : chacune voit les tours de l'autre, et aucune ancienne séance.
- Deux PC sur deux connexions différentes : à essayer avec un ami.
