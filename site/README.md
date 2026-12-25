# Site

Le site de l'équipe : stratégie, télémétrie, live timing, race control et carte du circuit.
Il lit tout ce qu'il affiche dans le serveur (`bridge-rs/server`), qui reçoit les données du bridge.

## Développement

```sh
npm install
cp .env.example .env    # puis régler VITE_SERVER_URL si le serveur n'est pas en local
npm run dev             # http://localhost:5173
```

Sans serveur ni jeu, le bouton **Lancer la démo** de l'accueil (ou `/demo`) rejoue une course
simulée de 6 h dans le navigateur. Rien n'est envoyé au serveur.

Pour un serveur local, lancer celui-ci avec `SITE_ORIGIN=http://localhost:5173`.

Vérifications avant de pousser :

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

## Variables

| Variable | Rôle |
|----------|------|
| `VITE_SERVER_URL` | Adresse du serveur, par exemple `https://api.mon-equipe.fr`. Lue au build : la changer impose de reconstruire. Sans elle, le site vise `http://127.0.0.1:8080`. |

Le build écrit aussi l'adresse du serveur dans la politique de sécurité (`dist/_headers`,
directive `connect-src`, en `https` et `wss`). Le site ne peut joindre aucune autre adresse.

## Dans l'appli

L'appli de bureau embarque sa propre copie du site, construite par `npm run build:app` dans `dist-app/` :
elle parle au serveur qui la sert, sans `VITE_SERVER_URL`. En mode Seul, l'appli pose `nmfs.solo` dans le
stockage local, et le site cache les liens vers les équipes et les membres. La valeur `ami` (session d'un
ami, partagée de PC à PC) met en plus le site en lecture seule, sans l'onglet Stratégie.

## Déploiement (Cloudflare Pages)

1. Créer un projet Pages relié au dépôt GitHub.
2. Réglages du build :
   - dossier racine : `site`
   - commande : `npm run build`
   - dossier de sortie : `dist`
   - variable d'environnement : `VITE_SERVER_URL` = l'adresse publique du serveur, en `https`
3. Côté serveur, régler `SITE_ORIGIN` sur l'adresse du site, sans barre finale
   (par exemple `https://mon-equipe.pages.dev`), puis redémarrer le serveur.
   Sinon le navigateur bloque les appels (CORS) et le serveur refuse la connexion `/ws/site`.

`public/_redirects` renvoie toutes les adresses vers l'application, pour qu'un rechargement
sur `/equipe/...` fonctionne.

## Premier test avec le jeu

À faire une fois, sur une vraie session LMU, avec deux navigateurs connectés à la même équipe :

- [ ] Le bridge est connecté : l'indicateur passe de « Connecté · aucun bridge » à « Bridge connecté · en attente de données », puis à « En direct » une fois en piste.
- [ ] Jeu en pause ou fermé : l'indicateur affiche « Bridge silencieux depuis … », puis revient à « En direct ».
- [ ] Chaque tour bouclé apparaît dans le site avec le bon chrono.
- [ ] Les relais se découpent aux arrêts aux stands.
- [ ] Les moyennes (consommation d'essence, d'énergie virtuelle, chrono) sont plausibles.
- [ ] Le pilote actif est le bon, et change au changement de pilote.
- [ ] Une modification de la stratégie sur un écran apparaît sur l'autre en moins d'une seconde.
- [ ] Deux modifications presque simultanées : l'une est gardée, l'autre écran affiche un avertissement.
