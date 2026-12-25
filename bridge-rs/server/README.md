# nmfs-server

Serveur d'équipe : reçoit les bridges des pilotes (`/ws/bridge`, `POST /api/laps`), tient l'état de
la course de chaque équipe et le sert au site (`/ws/site`, API REST). Un seul exécutable Linux
statique, une base SQLite dans un fichier, Cloudflare devant.

## Variables

Toutes passent par l'environnement, jamais par un fichier du dépôt. Modèle commenté :
[deploy/nmfs-server.env.example](deploy/nmfs-server.env.example).

| Variable | Obligatoire | Défaut | Rôle |
|---|---|---|---|
| `NMFS_DB` | oui | | fichier de la base SQLite, créé au premier démarrage |
| `JWT_SECRET` | oui | | signe les jetons de connexion, 32 caractères minimum |
| `SITE_ORIGIN` | oui | | origine exacte du site (CORS et contrôle de `/ws/site`) |
| `NMFS_SITE_DIR` | non | | dossier du site construit (`npm run build:app`), servi à la même adresse que l'API |
| `LISTEN_ADDR` | non | `127.0.0.1:8080` | adresse d'écoute |
| `PROXY_MODE` | non | `direct` | `direct`, `cloudflare-tunnel` ou `cloudflare-proxy` |
| `CLOUDFLARE_IP_RANGES` | non | liste intégrée | plages Cloudflare, mode `cloudflare-proxy` seulement |
| `LAP_SAMPLES_RETENTION_DAYS` | non | `30` | jours de conservation des échantillons d'analyse, `0` = toujours |
| `RUST_LOG` | non | `info` | niveau des journaux |
| `HELLO_TIMEOUT_MS` | non | `10000` | délai donné à un client WebSocket pour envoyer `hello` |

## Construire l'exécutable

Le workflow GitHub Actions `server` teste puis construit `nmfs-server` pour
`x86_64-unknown-linux-musl` et le publie en artefact (onglet *Actions* → dernier passage → *nmfs-server*).
Il tourne sur toute distribution Linux x86_64, sans dépendance.

En local, sous Linux : `sudo apt install musl-tools`, puis dans `bridge-rs/` :

```sh
rustup target add x86_64-unknown-linux-musl
cargo build -p nmfs-server --release --target x86_64-unknown-linux-musl
```

## Mise en route sur le VPS

```sh
# Utilisateur dédié, sans shell ni dossier personnel
sudo useradd --system --no-create-home --shell /usr/sbin/nologin nmfs

# Exécutable
sudo install -m 755 nmfs-server /usr/local/bin/nmfs-server

# Configuration : root seulement, elle contient le secret des jetons
sudo install -m 600 -o root -g root nmfs-server.env.example /etc/nmfs-server.env
sudo nano /etc/nmfs-server.env        # remplacer toutes les valeurs

# Service
sudo install -m 644 nmfs-server.service /etc/systemd/system/nmfs-server.service
sudo systemctl daemon-reload
sudo systemctl enable --now nmfs-server
journalctl -u nmfs-server -f          # journaux
curl -s http://127.0.0.1:8080/health # {"ok":true}
```

Au premier démarrage, le serveur crée ses tables (migrations intégrées).

## Cloudflare : deux montages possibles

### A. Tunnel Cloudflare (recommandé)

`cloudflared` tourne sur le VPS et ouvre une connexion sortante vers Cloudflare. Aucun port n'est
ouvert sur le VPS, et tout le trajet est chiffré.

```
LISTEN_ADDR="127.0.0.1:8080"
PROXY_MODE="cloudflare-tunnel"
```

Dans le tableau de bord Cloudflare (*Zero Trust* → *Networks* → *Tunnels*), créer un tunnel,
installer `cloudflared` sur le VPS avec la commande fournie, puis ajouter un *public hostname*
(par exemple `api.mon-domaine`) vers le service `http://127.0.0.1:8080`. Les WebSockets passent
sans réglage.

### B. Proxy DNS Cloudflare (nuage orange)

Cloudflare se connecte directement au port du VPS.

```
LISTEN_ADDR="0.0.0.0:8080"
PROXY_MODE="cloudflare-proxy"
```

- Pare-feu : n'ouvrir le port 8080 qu'aux plages de https://www.cloudflare.com/ips/, sinon
  n'importe qui peut contourner Cloudflare. Exemple avec `ufw` :
  `for ip in $(curl -s https://www.cloudflare.com/ips-v4) $(curl -s https://www.cloudflare.com/ips-v6); do sudo ufw allow from $ip to any port 8080 proto tcp; done`
- Le serveur ne fait pas de TLS lui-même. Dans ce montage, le trajet Cloudflare → VPS est en HTTP
  clair (mode SSL « Flexible », port 8080) : les jetons et les mots de passe y circulent en clair.
  C'est la raison de préférer le tunnel (A).
- Si les plages Cloudflare changent, mettre à jour `CLOUDFLARE_IP_RANGES` (et le pare-feu).

Dans les deux cas, `SITE_ORIGIN` est l'adresse du site, et le site appelle le serveur par le nom
public choisi.

## Reprendre les données d'un serveur PostgreSQL

Les versions d'avant SQLite gardaient tout dans PostgreSQL. La dernière à savoir le lire est celle du
commit `e284a6d` : `fbt-server export export.jsonl` écrit toutes les données dans un fichier, sans rien
modifier. Avec la version actuelle et une base neuve, serveur arrêté :

```sh
sudo install -m 600 -o nmfs -g nmfs export.jsonl /var/lib/nmfs/export.jsonl
sudo sh -c 'set -a; . /etc/nmfs-server.env; exec setpriv --reuid=nmfs --regid=nmfs --clear-groups /usr/local/bin/nmfs-server import /var/lib/nmfs/export.jsonl'
```

Tout est repris, ou rien : un fichier incomplet ou une base déjà remplie donnent une erreur. Le fichier
contient les empreintes des mots de passe : effacer ensuite les deux copies.

## Premier administrateur

Créer son compte depuis le site, puis sur le VPS :

```sh
# Sous l'utilisateur nmfs : lancé en root, il laisserait des fichiers que le service ne peut plus écrire
sudo sh -c 'set -a; . /etc/nmfs-server.env; exec setpriv --reuid=nmfs --regid=nmfs --clear-groups /usr/local/bin/nmfs-server admin grant MON_PSEUDO'
```

Même forme pour `admin revoke <pseudo>` et `admin reset-password <pseudo>` (affiche un mot de passe
temporaire à transmettre à la personne).

## Sauvegarde

La base est un fichier, mais ne pas le copier tel quel pendant que le serveur tourne : `sqlite3` en
fait une copie juste, sans l'arrêter.

```sh
sudo sqlite3 /var/lib/nmfs/nmfs.db ".backup /root/nmfs-$(date +%F).db"
```

Restauration : arrêter le service, remettre la copie à la place de `nmfs.db`, supprimer `nmfs.db-wal` et
`nmfs.db-shm`, rendre le fichier à l'utilisateur `nmfs`, redémarrer.

## Mettre à jour

```sh
sudo install -m 755 nmfs-server /usr/local/bin/nmfs-server
sudo systemctl restart nmfs-server
```

Les migrations éventuelles s'appliquent au démarrage. Les bridges et les écrans se reconnectent
seuls ; l'état de course (tours, relais, stratégie, chat) est rechargé depuis la base.

## `/health`

`GET /health` répond `200 {"ok":true}` si la base répond à une requête, `503 {"ok":false}` sinon.
Il ne dit rien des bridges ni des équipes.
