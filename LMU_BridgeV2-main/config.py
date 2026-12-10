import json
import logging
import os
import shutil

from secret_store import protect, unprotect

# PyInstaller one-file: le dossier du script est un _MEI temporaire effacé à chaque lancement,
# la config vit donc dans %APPDATA%.
CONFIG_DIR = os.path.join(os.environ.get("APPDATA") or os.path.expanduser("~"), "LMU_Bridge")
CONFIG_PATH = os.path.join(CONFIG_DIR, "config.json")
_LEGACY_CONFIG_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "config.json")


def load_config() -> dict:
    if not os.path.exists(CONFIG_PATH) and os.path.exists(_LEGACY_CONFIG_PATH):
        # Migration unique; move (pas copy): l'ancien fichier peut contenir un mot de passe en clair.
        try:
            os.makedirs(CONFIG_DIR, exist_ok=True)
            shutil.move(_LEGACY_CONFIG_PATH, CONFIG_PATH)
        except OSError:
            logging.exception("Migration de %s vers %s impossible", _LEGACY_CONFIG_PATH, CONFIG_PATH)
    try:
        with open(CONFIG_PATH, "r", encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return {}
    except (OSError, json.JSONDecodeError):
        logging.exception("Lecture de %s impossible, config ignorée", CONFIG_PATH)
        return {}


def load_saved_password(config_data: dict) -> str:
    """Mot de passe sauvegardé (chiffré DPAPI), ou ancien format en clair."""
    if config_data.get("password_enc"):
        try:
            return unprotect(config_data["password_enc"])
        except OSError:
            logging.exception("Déchiffrement du mot de passe impossible (autre compte Windows ?)")
            return ""
    return config_data.get("password", "")


def save_config(
    lineup_id: str,
    pseudo: str,
    password: str = "",
    save_password: bool = False,
    window_geometry: str = "",
) -> None:
    try:
        # Préserve les clés existantes (ex: géométrie) lors d'une sauvegarde partielle.
        config_data = load_config()
        config_data["lineup_id"] = lineup_id
        config_data["pseudo"] = pseudo

        # Jamais de mot de passe en clair sur disque: chiffré pour le compte Windows courant.
        config_data.pop("password", None)
        if save_password and password:
            config_data["password_enc"] = protect(password)
        else:
            config_data.pop("password_enc", None)

        if window_geometry:
            config_data["window_geometry"] = window_geometry

        os.makedirs(CONFIG_DIR, exist_ok=True)
        with open(CONFIG_PATH, "w", encoding="utf-8") as f:
            json.dump(config_data, f)
    except OSError:
        logging.exception("Sauvegarde de %s impossible", CONFIG_PATH)
