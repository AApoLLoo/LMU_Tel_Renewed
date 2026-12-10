import threading
from datetime import datetime

import customtkinter as ctk

from bridge_logic import BridgeLogic
from config import load_config, load_saved_password, save_config
from theme import COLORS
from version_manager import get_version_manager

# --- CONFIGURATION DESIGN ---
ctk.set_appearance_mode("Dark")
ctk.set_default_color_theme("dark-blue")


class BridgeApp(ctk.CTk):
    def __init__(self):
        super().__init__()
        version_mgr = get_version_manager()
        self.title(f"LMU Bridge {version_mgr.get_current_version()}")
        self.geometry("550x1000")
        self.minsize(500, 760)
        self.resizable(True, True)
        self.configure(fg_color=COLORS["bg"])

        # Restaure taille/position précédente si disponible.
        self._cfg = load_config()
        saved_geometry = self._cfg.get("window_geometry", "")
        if isinstance(saved_geometry, str) and saved_geometry:
            try:
                self.geometry(saved_geometry)
            except Exception:
                pass

        # === HEADER SECTION ===
        self.header_frame = ctk.CTkFrame(self, fg_color=COLORS["bg"], corner_radius=0)
        self.header_frame.pack(fill="x", padx=0, pady=0)
        
        # Top gradient bar
        self.gradient_bar = ctk.CTkFrame(self.header_frame, fg_color=COLORS["accent"], height=4, corner_radius=0)
        self.gradient_bar.pack(fill="x", pady=0)
        
        # Title & Subtitle
        title_container = ctk.CTkFrame(self.header_frame, fg_color=COLORS["bg"], corner_radius=0)
        title_container.pack(fill="x", padx=0, pady=(25, 5))
        
        self.lbl_title = ctk.CTkLabel(
            title_container,
            text="⚡ FBT RACING",
            font=("Segoe UI", 38, "bold"),
            text_color=COLORS["accent_light"]
        )
        self.lbl_title.pack(pady=0)
        
        self.lbl_subtitle = ctk.CTkLabel(
            title_container,
            text="Secure Telemetry Bridge",
            font=("Segoe UI", 11),
            text_color=COLORS["text_subdim"]
        )
        self.lbl_subtitle.pack(pady=(5, 20))
        
        # === SCROLLABLE MAIN CONTENT ===
        self.scroll_frame = ctk.CTkScrollableFrame(
            self,
            fg_color=COLORS["bg"],
            corner_radius=0
        )
        self.scroll_frame.pack(fill="both", expand=True, padx=0, pady=0)
        
        # === CREDENTIALS CARD ===
        self._create_section_header(self.scroll_frame, "📋 IDENTIFIANTS", 20, 15)
        
        self.ent_lineup = ctk.CTkEntry(
            self.scroll_frame,
            placeholder_text="ID LineUp (Nom Team)",
            height=45,
            border_width=1,
            border_color=COLORS["border"],
            fg_color=COLORS["card"],
            text_color=COLORS["text"]
        )
        self.ent_lineup.pack(fill="x", padx=20, pady=(10, 8))

        self.ent_pseudo = ctk.CTkEntry(
            self.scroll_frame,
            placeholder_text="Votre Pseudo (Compte)",
            height=45,
            border_width=1,
            border_color=COLORS["border"],
            fg_color=COLORS["card"],
            text_color=COLORS["text"]
        )
        self.ent_pseudo.pack(fill="x", padx=20, pady=(0, 8))

        self.ent_password = ctk.CTkEntry(
            self.scroll_frame,
            placeholder_text="Mot de passe Compte",
            height=45,
            border_width=1,
            border_color=COLORS["border"],
            fg_color=COLORS["card"],
            text_color=COLORS["text"],
            show="*"
        )
        self.ent_password.pack(fill="x", padx=20, pady=(0, 15))
        
        # === OPTIONS CARD ===
        self._create_section_header(self.scroll_frame, "⚙️ OPTIONS", 20, 15)
        
        options_card = ctk.CTkFrame(self.scroll_frame, fg_color=COLORS["card"], corner_radius=12)
        options_card.pack(fill="x", padx=20, pady=(10, 15))
        
        self.sw_save_password = ctk.CTkSwitch(
            options_card,
            text="🔐 Sauvegarder mot de passe",
            progress_color=COLORS["warning"],
            fg_color=COLORS["card_hover"]
        )
        self.sw_save_password.pack(fill="x", padx=15, pady=(12, 8))
        
        self.sw_analysis = ctk.CTkSwitch(
            options_card,
            text="📊 Enregistrer pour analyse",
            progress_color=COLORS["success"],
            fg_color=COLORS["card_hover"]
        )
        self.sw_analysis.pack(fill="x", padx=15, pady=(0, 8))
        
        self.sw_debug = ctk.CTkSwitch(
            options_card,
            text="🔧 Mode debug (logs détaillés)",
            progress_color=COLORS["debug"],
            fg_color=COLORS["card_hover"],
            command=self.toggle_debug
        )
        self.sw_debug.pack(fill="x", padx=15, pady=(0, 12))
        
        # === STATUS INDICATORS ===
        self._create_section_header(self.scroll_frame, "📡 STATUT CONNEXION", 20, 15)
        
        self.game_status_row = ctk.CTkFrame(self.scroll_frame, fg_color=COLORS["card"], corner_radius=10, height=50)
        self.game_status_row.pack(fill="x", padx=20, pady=(10, 8))
        
        self.game_dot = ctk.CTkLabel(
            self.game_status_row,
            text="●",
            width=20,
            text_color=COLORS["text_dim"],
            font=("Consolas", 16)
        )
        self.game_dot.pack(side="left", padx=(15, 10), pady=12)
        
        self.game_status_label = ctk.CTkLabel(
            self.game_status_row,
            text="JEU: EN ATTENTE",
            font=("Segoe UI", 11),
            text_color=COLORS["text_dim"],
            anchor="w"
        )
        self.game_status_label.pack(side="left", fill="x", expand=True, padx=(0, 15), pady=12)
        
        self.vps_status_row = ctk.CTkFrame(self.scroll_frame, fg_color=COLORS["card"], corner_radius=10, height=50)
        self.vps_status_row.pack(fill="x", padx=20, pady=(0, 15))
        
        self.vps_dot = ctk.CTkLabel(
            self.vps_status_row,
            text="●",
            width=20,
            text_color=COLORS["text_dim"],
            font=("Consolas", 16)
        )
        self.vps_dot.pack(side="left", padx=(15, 10), pady=12)
        
        self.vps_status_label = ctk.CTkLabel(
            self.vps_status_row,
            text="VPS: OFFLINE",
            font=("Segoe UI", 11),
            text_color=COLORS["text_dim"],
            anchor="w"
        )
        self.vps_status_label.pack(side="left", fill="x", expand=True, padx=(0, 15), pady=12)
        
        # === ACTION BUTTONS ===
        self.btn_start = ctk.CTkButton(
            self.scroll_frame,
            text="🚀 CONNEXION & START",
            height=55,
            font=("Segoe UI", 14, "bold"),
            fg_color=COLORS["accent"],
            hover_color=COLORS["accent_hover"],
            text_color=COLORS["text"],
            command=self.on_start,
            corner_radius=10
        )
        self.btn_start.pack(fill="x", padx=20, pady=(10, 8))

        self.btn_stop = ctk.CTkButton(
            self.scroll_frame,
            text="⛔ DÉCONNEXION",
            height=55,
            font=("Segoe UI", 14, "bold"),
            fg_color=COLORS["danger"],
            hover_color=COLORS["danger_hover"],
            text_color=COLORS["text"],
            command=self.on_stop,
            corner_radius=10
        )
        
        # === LOGS SECTION ===
        self._create_section_header(self.scroll_frame, "📝 JOURNAL D'ACTIVITÉ", 20, 15)
        
        self.log_header_frame = ctk.CTkFrame(self.scroll_frame, fg_color="transparent")
        self.log_header_frame.pack(fill="x", padx=20, pady=(0, 8))
        
        self.lbl_log_header = ctk.CTkLabel(
            self.log_header_frame,
            text="",
            font=("Segoe UI", 9),
            text_color=COLORS["text_dim"]
        )
        self.lbl_log_header.pack(side="left")
        
        self.btn_clear_log = ctk.CTkButton(
            self.log_header_frame,
            text="🗑 Effacer",
            width=60,
            height=28,
            font=("Segoe UI", 10),
            fg_color=COLORS["card"],
            hover_color=COLORS["danger"],
            text_color=COLORS["text_dim"],
            command=self._clear_logs,
            corner_radius=6
        )
        self.btn_clear_log.pack(side="right")

        self.log_textbox = ctk.CTkTextbox(
            self.scroll_frame,
            height=150,
            fg_color="#0F1419",
            text_color="#4ADE80",
            font=("Consolas", 9),
            border_width=1,
            border_color=COLORS["border"],
            corner_radius=8
        )
        self.log_textbox.pack(fill="both", expand=True, padx=20, pady=(0, 25))
        self.log_textbox.configure(state="disabled")

        # Initialize logic
        self.logic = BridgeLogic(
            self.log_message,
            self.set_status_text,
            lambda text, color: self.set_status_text(text, color, kind="vps")
        )

        # Load saved config
        _cfg = self._cfg
        if _cfg.get("lineup_id"):
            self.ent_lineup.insert(0, _cfg["lineup_id"])
        if _cfg.get("pseudo"):
            self.ent_pseudo.insert(0, _cfg["pseudo"])
        saved_password = load_saved_password(_cfg)
        if saved_password:
            self.ent_password.insert(0, saved_password)
            self.sw_save_password.select()
            if "password" in _cfg:  # migration de l'ancien format en clair
                save_config(_cfg.get("lineup_id", ""), _cfg.get("pseudo", ""),
                            saved_password, True, _cfg.get("window_geometry", ""))

        self.protocol("WM_DELETE_WINDOW", self._on_window_close)

    def _create_section_header(self, parent, title, padx, pady):
        """Helper to create section headers"""
        header = ctk.CTkLabel(
            parent,
            text=title,
            font=("Segoe UI", 12, "bold"),
            text_color=COLORS["accent_light"],
            anchor="w"
        )
        header.pack(fill="x", padx=padx, pady=pady)

    def toggle_debug(self):
        self.logic.set_debug(self.sw_debug.get() == 1)

    def log_message(self, msg):
        self.after(0, lambda: self._log_safe(msg))

    def _log_safe(self, msg):
        timestamp = datetime.now().strftime("%H:%M:%S")
        self.log_textbox.configure(state="normal")
        self.log_textbox.insert("end", f"[{timestamp}] {msg}\n")
        self.log_textbox.see("end")
        self.log_textbox.configure(state="disabled")

    def _clear_logs(self):
        self.log_textbox.configure(state="normal")
        self.log_textbox.delete("1.0", "end")
        self.log_textbox.configure(state="disabled")

    def set_status_text(self, text, color, kind="game"):
        def _update():
            if kind == "vps":
                self.vps_dot.configure(text_color=color)
                self.vps_status_label.configure(text=f"VPS: {text}", text_color=color)
            else:
                self.game_dot.configure(text_color=color)
                self.game_status_label.configure(text=f"JEU: {text}", text_color=color)
        self.after(0, _update)

    def _save_window_geometry(self):
        save_config(
            self.ent_lineup.get().strip(),
            self.ent_pseudo.get().strip(),
            self.ent_password.get().strip(),
            self.sw_save_password.get() == 1,
            self.geometry(),
        )

    def _on_window_close(self):
        self._save_window_geometry()
        self.destroy()

    def on_start(self):
        l = self.ent_lineup.get().strip()
        p = self.ent_pseudo.get().strip()
        pwd = self.ent_password.get().strip()

        if not l or not p or not pwd:
            self.game_status_label.configure(text="JEU: CHAMPS REQUIS !", text_color=COLORS["warning"])
            return

        save_password_enabled = self.sw_save_password.get() == 1
        save_config(l, p, pwd, save_password_enabled, self.geometry())
        self.btn_start.pack_forget()
        self.btn_stop.pack(fill="x", padx=20, pady=(10, 8))
        self.ent_lineup.configure(state="disabled")
        self.ent_pseudo.configure(state="disabled")
        self.ent_password.configure(state="disabled")

        threading.Thread(target=self._check_and_start, args=(l, p, pwd, self.sw_analysis.get() == 1)).start()

    def _check_and_start(self, l, p, pwd, ana):
        self.log_message("🔐 Authentification...")
        if self.logic.connect_vps(p, pwd):
            self.log_message("✅ IDENTIFICATION OK")
            self.logic.start_loop(l, p, pwd, ana)
        else:
            self.log_message("❌ ÉCHEC AUTHENTIFICATION")
            self.after(0, self.reset_ui)

    def on_stop(self):
        self.btn_stop.configure(text="⛔ ARRÊT EN COURS...", state="disabled")
        threading.Thread(target=self._async_stop).start()

    def _async_stop(self):
        self.logic.stop()
        self.after(0, self.reset_ui)

    def reset_ui(self):
        self.btn_stop.pack_forget()
        self.btn_stop.configure(text="⛔ DÉCONNEXION", state="normal")
        self.btn_start.pack(fill="x", padx=20, pady=(10, 8))
        self.ent_lineup.configure(state="normal")
        self.ent_pseudo.configure(state="normal")
        self.ent_password.configure(state="normal")
        self.log_message("--- SESSION TERMINÉE ---")
