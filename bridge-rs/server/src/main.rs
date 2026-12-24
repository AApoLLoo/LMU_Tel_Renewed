use clap::{Parser, Subcommand};
use fbt_server::config::Config;

#[derive(Parser)]
#[command(name = "fbt-server", version, about = "Serveur d'équipe FBT")]
struct Cli {
    #[command(subcommand)]
    command: Option<Command>,
}

#[derive(Subcommand)]
enum Command {
    /// Lance le serveur (par défaut).
    Serve,
    /// Écrit toute la base dans un fichier JSON Lines.
    Export { file: std::path::PathBuf },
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
        None | Some(Command::Serve) => return fbt_server::serve(config).await,
        Some(Command::Export { file }) => {
            let db = fbt_server::db::connect(&config.database_url).await?;
            println!("{} lignes écrites dans {}", fbt_server::export::export(&db, &file).await?, file.display());
            return Ok(());
        }
        Some(Command::Admin { action }) => action,
    };
    let db = fbt_server::db::connect(&config.database_url).await?;
    let result = match action {
        Admin::Grant { username } => fbt_server::cli::grant(&db, &username).await.map(|_| format!("{username} est maintenant admin")),
        Admin::Revoke { username } => fbt_server::cli::revoke(&db, &username).await.map(|_| format!("{username} n'est plus admin")),
        Admin::ResetPassword { username } => fbt_server::cli::reset_password(&db, &username).await.map(|p| format!("Mot de passe temporaire de {username} : {p}")),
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
