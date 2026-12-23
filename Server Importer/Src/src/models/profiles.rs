use crate::services::connection::Resolved;
use serde::Serialize;
use shared::State;
use utoipa::ToSchema;
use uuid::Uuid;

pub const MAX_PROFILES: i64 = 50;

#[derive(sqlx::FromRow)]
pub struct ProfileRow {
    pub uuid: Uuid,
    pub name: String,
    pub protocol: String,
    pub auth_method: String,
    pub host: String,
    pub port: i32,
    pub username: String,
    pub password: Option<String>,
    pub ssh_key: Option<String>,
    pub ssh_key_passphrase: Option<String>,
    pub host_key_fingerprint: Option<String>,
    pub source_path: String,
    pub destination_path: String,
    pub created: chrono::NaiveDateTime,
    pub updated: chrono::NaiveDateTime,
}

#[derive(Serialize, ToSchema)]
pub struct Profile {
    pub uuid: Uuid,
    pub name: String,
    pub protocol: String,
    pub auth_method: String,
    pub host: String,
    pub port: i32,
    pub username: String,
    pub has_password: bool,
    pub has_ssh_key: bool,
    pub has_ssh_key_passphrase: bool,
    pub host_key_fingerprint: Option<String>,
    pub source_path: String,
    pub destination_path: String,
    pub created: chrono::NaiveDateTime,
    pub updated: chrono::NaiveDateTime,
}

impl From<ProfileRow> for Profile {
    fn from(row: ProfileRow) -> Self {
        Self {
            uuid: row.uuid,
            name: row.name,
            protocol: row.protocol,
            auth_method: row.auth_method,
            host: row.host,
            port: row.port,
            username: row.username,
            has_password: row.password.is_some(),
            has_ssh_key: row.ssh_key.is_some(),
            has_ssh_key_passphrase: row.ssh_key_passphrase.is_some(),
            host_key_fingerprint: row.host_key_fingerprint,
            source_path: row.source_path,
            destination_path: row.destination_path,
            created: row.created,
            updated: row.updated,
        }
    }
}

pub async fn seal(state: &State, value: Option<&str>) -> anyhow::Result<Option<String>> {
    match value.filter(|value| !value.is_empty()) {
        Some(value) => Ok(Some(
            state
                .database
                .encrypt_base64(value.to_owned())
                .await?
                .to_string(),
        )),
        None => Ok(None),
    }
}

pub async fn open(state: &State, value: Option<&str>) -> anyhow::Result<Option<String>> {
    match value {
        Some(value) => Ok(Some(
            state.database.decrypt_base64(value).await?.to_string(),
        )),
        None => Ok(None),
    }
}

pub async fn list(state: &State, server: Uuid, user: Uuid) -> anyhow::Result<Vec<ProfileRow>> {
    Ok(sqlx::query_as("SELECT * FROM server_importer_profiles WHERE server_uuid = $1 AND user_uuid = $2 ORDER BY name, created")
        .bind(server)
        .bind(user)
        .fetch_all(state.database.read())
        .await?)
}

pub async fn get(
    state: &State,
    id: Uuid,
    server: Uuid,
    user: Uuid,
) -> anyhow::Result<Option<ProfileRow>> {
    Ok(sqlx::query_as("SELECT * FROM server_importer_profiles WHERE uuid = $1 AND server_uuid = $2 AND user_uuid = $3")
        .bind(id)
        .bind(server)
        .bind(user)
        .fetch_optional(state.database.read())
        .await?)
}

pub async fn count(state: &State, server: Uuid, user: Uuid) -> anyhow::Result<i64> {
    Ok(sqlx::query_scalar(
        "SELECT COUNT(*) FROM server_importer_profiles WHERE server_uuid = $1 AND user_uuid = $2",
    )
    .bind(server)
    .bind(user)
    .fetch_one(state.database.read())
    .await?)
}

pub struct ProfileWrite {
    pub name: String,
    pub connection: Resolved,
    pub source_path: String,
    pub destination_path: String,
}

pub async fn save(
    state: &State,
    server: Uuid,
    user: Uuid,
    id: Option<Uuid>,
    profile: &ProfileWrite,
) -> anyhow::Result<Option<ProfileRow>> {
    let conn = &profile.connection;
    let password = seal(state, conn.password.as_deref()).await?;
    let ssh_key = seal(state, conn.ssh_key.as_deref()).await?;
    let passphrase = seal(state, conn.passphrase.as_deref()).await?;

    let statement = if id.is_some() {
        "UPDATE server_importer_profiles
         SET name = $4, protocol = $5, auth_method = $6, host = $7, port = $8, username = $9,
             password = $10, ssh_key = $11, ssh_key_passphrase = $12, host_key_fingerprint = $13,
             source_path = $14, destination_path = $15, updated = $16
         WHERE uuid = $1 AND server_uuid = $2 AND user_uuid = $3
         RETURNING *"
    } else {
        "INSERT INTO server_importer_profiles (
             uuid, server_uuid, user_uuid, name, protocol, auth_method, host, port, username,
             password, ssh_key, ssh_key_passphrase, host_key_fingerprint,
             source_path, destination_path, created, updated
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$16)
         RETURNING *"
    };
    let query = sqlx::query_as(statement)
        .bind(id.unwrap_or_else(Uuid::new_v4))
        .bind(server)
        .bind(user)
        .bind(&profile.name)
        .bind(conn.protocol.as_str())
        .bind(conn.auth.as_str())
        .bind(&conn.host)
        .bind(i32::from(conn.port))
        .bind(&conn.username)
        .bind(password)
        .bind(ssh_key)
        .bind(passphrase)
        .bind(&conn.fingerprint)
        .bind(&profile.source_path)
        .bind(&profile.destination_path)
        .bind(chrono::Utc::now().naive_utc());

    if id.is_some() {
        return Ok(query.fetch_optional(state.database.write()).await?);
    }

    Ok(Some(query.fetch_one(state.database.write()).await?))
}

pub async fn delete(state: &State, id: Uuid, server: Uuid, user: Uuid) -> anyhow::Result<bool> {
    Ok(sqlx::query("DELETE FROM server_importer_profiles WHERE uuid = $1 AND server_uuid = $2 AND user_uuid = $3")
        .bind(id)
        .bind(server)
        .bind(user)
        .execute(state.database.write())
        .await?
        .rows_affected()
        > 0)
}
