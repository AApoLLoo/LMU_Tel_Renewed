//! Team membership rules, shared by the HTTP routes and both WebSockets.

use crate::auth::AuthUser;
use protocol::TeamRole;
use sqlx::SqlitePool;

pub fn role_str(r: TeamRole) -> &'static str {
    match r {
        TeamRole::Leader => "leader",
        TeamRole::Member => "member",
    }
}

pub fn parse_role(s: &str) -> Option<TeamRole> {
    match s {
        "leader" => Some(TeamRole::Leader),
        "member" => Some(TeamRole::Member),
        _ => None,
    }
}

pub async fn membership(db: &SqlitePool, team_id: &str, user_id: i64) -> sqlx::Result<Option<TeamRole>> {
    let row: Option<(String,)> = sqlx::query_as("SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2")
        .bind(team_id)
        .bind(user_id)
        .fetch_optional(db)
        .await?;
    Ok(row.and_then(|(r,)| parse_role(&r)))
}

/// The leader who came first: who created the team, or opened the race.
pub(crate) async fn first_leader(db: &SqlitePool, team_id: &str) -> sqlx::Result<Option<(i64, String)>> {
    sqlx::query_as("SELECT u.id, u.username FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.team_id = $1 AND m.role = 'leader' ORDER BY u.id LIMIT 1").bind(team_id).fetch_optional(db).await
}

/// Leader of the team, or global admin.
pub fn can_manage(user: &AuthUser, role: Option<TeamRole>) -> bool {
    user.is_admin || role == Some(TeamRole::Leader)
}

/// Member of the team, or global admin.
pub fn can_read(user: &AuthUser, role: Option<TeamRole>) -> bool {
    user.is_admin || role.is_some()
}

/// 2–40 characters among letters, digits, `-` and `_`.
pub fn valid_team_id(id: &str) -> bool {
    (2..=40).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn team_ids() {
        assert!(valid_team_id("nmfs-24h"));
        assert!(valid_team_id("nmfs_24h"));
        assert!(!valid_team_id("a"));
        assert!(!valid_team_id("avec espace"));
        assert!(!valid_team_id("équipe"));
    }
}
