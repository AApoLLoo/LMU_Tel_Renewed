use clap::{Parser, Subcommand};
use nmfs_server::config::Config;

#[derive(Parser)]
#[command(name = "nmfs-server", version, about = "Serveur d'équipe NMFS")]
struct Cli {
    #[command(subcommand)]
    command: Option<Command>,
}

#[derive(Subcommand)]
enum Command {
    /// Lance le serveur (par défaut).
    Serve,
    /// Remplit une base vide avec l'export d'un serveur PostgreSQL.
    Import { fichier: std::path::PathBuf },
    /// Administration des comptes.
    Admin {
        #[command(subcommand)]
        action: Admin,
    },
}

#[derive(Subcommand)]
enum Admin {
    /// Donne le rôle d'admin global à un compte.
    Grant { username: String },
    /// Retire le rôle d'admin global.
    Revoke { username: String },
    /// Remplace le mot de passe d'un compte par un mot de passe temporaire, affiché.
    ResetPassword { username: String },
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .compact()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let cli = Cli::parse();
    let config = Config::from_env()?;
    let action = match cli.command {
        None | Some(Command::Serve) => return nmfs_server::serve(config).await,
        Some(Command::Import { fichier }) => {
            let db = nmfs_server::db::connect(&config.db_path).await?;
            let rows = nmfs_server::import::import(&db, &fichier).await?;
            println!("{rows} lignes reprises");
            return Ok(());
        }
        Some(Command::Admin { action }) => action,
    };
    let db = nmfs_server::db::connect(&config.db_path).await?;
    let result = match action {
        Admin::Grant { username } => nmfs_server::cli::grant(&db, &username).await.map(|_| format!("{username} est maintenant admin")),
        Admin::Revoke { username } => nmfs_server::cli::revoke(&db, &username).await.map(|_| format!("{username} n'est plus admin")),
        Admin::ResetPassword { username } => nmfs_server::cli::reset_password(&db, &username).await.map(|p| format!("Mot de passe temporaire de {username} : {p}")),
    };
    match result {
        Ok(msg) => {
            println!("{msg}");
            Ok(())
        }
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    }
}
