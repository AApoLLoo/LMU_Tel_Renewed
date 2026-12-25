//! Fills an empty database from the `export` file of a PostgreSQL server: one `{"table", "row"}` per
//! line, parents before children, then `{"end": <rows>}`.

use anyhow::{Context, bail};
use serde::Deserialize;
use serde_json::value::RawValue;
use sqlx::{AssertSqlSafe, SqlitePool};
use std::io::BufRead;
use std::path::Path;

/// Columns of each table; `samples_gz` comes in hex.
const TABLES: [(&str, &str); 11] = [
    ("users", "id username password_hash is_admin created_at"),
    ("teams", "id password_hash created_at"),
    ("team_members", "team_id user_id role"),
    ("sessions", "id team_id kind track started_at"),
    ("laps", "session_id lap driver lap_time fuel_used ve_used invalidated pit_lap recorded_at sector1 sector2 sector3 wear_fl wear_fr wear_rl wear_rr stationary_s"),
    ("lap_traces", "session_id lap uploaded_by driver_name lap_time invalidated avg_speed_kmh sample_count received_at samples_gz"),
    ("strategies", "team_id version plan edited_by updated_at"),
    ("chat_messages", "id team_id author text at"),
    ("track_outlines", "team_id track lap_time points updated_at"),
    ("field_laps", "session_id vehicle_id vehicle lap driver class lap_time pit"),
    ("field_stops", "id session_id vehicle_id vehicle lap pit_in_s pit_out_s"),
];

#[derive(Deserialize)]
struct Line<'a> {
    table: Option<String>,
    #[serde(borrow)]
    row: Option<&'a RawValue>,
    end: Option<u64>,
}

fn insert(table: &str) -> Option<String> {
    let (table, columns) = TABLES.iter().find(|t| t.0 == table)?;
    let value = |c: &str| if c == "samples_gz" { format!("unhex($1 ->> '{c}')") } else { format!("$1 ->> '{c}'") };
    let values: Vec<String> = columns.split(' ').map(value).collect();
    Some(format!("INSERT INTO {table} ({}) VALUES ({})", columns.replace(' ', ", "), values.join(", ")))
}

/// Everything or nothing. Returns the number of rows.
pub async fn import(db: &SqlitePool, file: &Path) -> anyhow::Result<u64> {
    let lines = std::io::BufReader::new(std::fs::File::open(file).with_context(|| format!("{}", file.display()))?).lines();
    let mut tx = db.begin_with("BEGIN IMMEDIATE").await?;
    if sqlx::query_scalar::<_, bool>("SELECT EXISTS (SELECT 1 FROM users) OR EXISTS (SELECT 1 FROM teams)").fetch_one(&mut *tx).await? {
        bail!("La base n'est pas vide : l'import ne se fait que dans une base neuve");
    }
    let mut rows = 0;
    let mut end = None;
    for (i, line) in lines.enumerate() {
        let at = || format!("ligne {} du fichier", i + 1);
        let line = line.with_context(at)?;
        match serde_json::from_str(&line).with_context(at)? {
            _ if end.is_some() => bail!("Des données suivent la fin du fichier"),
            Line { end: Some(n), .. } => end = Some(n),
            Line { table: Some(table), row: Some(row), .. } => {
                let sql = insert(&table).with_context(|| format!("Table inconnue : {table}"))?;
                sqlx::query(AssertSqlSafe(sql)).bind(row.get()).execute(&mut *tx).await.with_context(at)?;
                rows += 1;
            }
            _ => bail!("{} : ni un enregistrement ni la fin", at()),
        }
    }
    if end != Some(rows) {
        bail!("Fichier incomplet : rien n'a été repris");
    }
    tx.commit().await?;
    Ok(rows)
}
