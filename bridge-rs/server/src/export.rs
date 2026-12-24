//! Every row of the PostgreSQL database as JSON Lines, to move to the next version of the server.

use futures_util::TryStreamExt;
use sqlx::PgPool;
use std::io::Write;
use std::path::Path;

/// (table, the query of its rows), parents before children. Dates in ms, samples in hex.
const TABLES: [(&str, &str); 11] = [
    ("users", "SELECT row_to_json(r)::text FROM (SELECT id, username, password_hash, is_admin, (extract(epoch FROM created_at) * 1000)::bigint AS created_at FROM users ORDER BY id) r"),
    ("teams", "SELECT row_to_json(r)::text FROM (SELECT id, password_hash, (extract(epoch FROM created_at) * 1000)::bigint AS created_at FROM teams ORDER BY id) r"),
    ("team_members", "SELECT row_to_json(r)::text FROM (SELECT team_id, user_id, role FROM team_members ORDER BY team_id, user_id) r"),
    ("sessions", "SELECT row_to_json(r)::text FROM (SELECT id, team_id, kind, track, (extract(epoch FROM started_at) * 1000)::bigint AS started_at FROM sessions ORDER BY started_at, id) r"),
    ("laps", "SELECT row_to_json(r)::text FROM (SELECT session_id, lap, driver, lap_time, fuel_used, ve_used, invalidated, pit_lap, (extract(epoch FROM recorded_at) * 1000)::bigint AS recorded_at, sector1, sector2, sector3, wear_fl, wear_fr, wear_rl, wear_rr, stationary_s FROM laps ORDER BY session_id, lap) r"),
    ("lap_traces", "SELECT row_to_json(r)::text FROM (SELECT session_id, lap, uploaded_by, driver_name, lap_time, invalidated, avg_speed_kmh, sample_count, encode(samples_gz, 'hex') AS samples_gz, (extract(epoch FROM received_at) * 1000)::bigint AS received_at FROM lap_traces ORDER BY session_id, lap) r"),
    ("strategies", "SELECT row_to_json(r)::text FROM (SELECT team_id, version, plan, edited_by, (extract(epoch FROM updated_at) * 1000)::bigint AS updated_at FROM strategies ORDER BY team_id) r"),
    ("chat_messages", "SELECT row_to_json(r)::text FROM (SELECT id, team_id, author, text, (extract(epoch FROM at) * 1000)::bigint AS at FROM chat_messages ORDER BY id) r"),
    ("track_outlines", "SELECT row_to_json(r)::text FROM (SELECT team_id, track, lap_time, points, (extract(epoch FROM updated_at) * 1000)::bigint AS updated_at FROM track_outlines ORDER BY team_id, track) r"),
    ("field_laps", "SELECT row_to_json(r)::text FROM (SELECT session_id, vehicle_id, vehicle, lap, driver, class, lap_time, pit FROM field_laps ORDER BY session_id, lap, vehicle_id, vehicle) r"),
    ("field_stops", "SELECT row_to_json(r)::text FROM (SELECT id, session_id, vehicle_id, vehicle, lap, pit_in_s, pit_out_s FROM field_stops ORDER BY id) r"),
];

/// Writes `{"table", "row"}` lines, then `{"end": n}`: a file without its end is incomplete. Returns n.
pub async fn export(db: &PgPool, out: &Path) -> anyhow::Result<u64> {
    let tmp = out.with_extension("tmp");
    let mut file = std::io::BufWriter::new(std::fs::File::create(&tmp)?);
    let mut tx = db.begin().await?;
    // One picture of the whole database, even with a server running.
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY").execute(&mut *tx).await?;
    let mut n = 0;
    for (table, sql) in TABLES {
        let mut rows = sqlx::query_scalar::<_, String>(sql).fetch(&mut *tx);
        while let Some(row) = rows.try_next().await? {
            writeln!(file, r#"{{"table":"{table}","row":{row}}}"#)?;
            n += 1;
        }
    }
    writeln!(file, r#"{{"end":{n}}}"#)?;
    file.into_inner()?.sync_all()?;
    std::fs::rename(&tmp, out)?;
    Ok(n)
}
