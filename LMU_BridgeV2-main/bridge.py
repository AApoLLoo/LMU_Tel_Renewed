import logging
import os
import sys

# --- CONFIGURATION DU CHEMIN ---
current_dir = os.path.dirname(os.path.abspath(__file__))
if current_dir not in sys.path:
    sys.path.insert(0, current_dir)

from update import check_and_update
from gui import BridgeApp

if __name__ == "__main__":
    try:
        check_and_update()
    except Exception:
        logging.exception("Vérification de mise à jour échouée")
    app = BridgeApp()
    app.mainloop()
