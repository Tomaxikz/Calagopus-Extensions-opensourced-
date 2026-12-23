use crate::{
    domain::DatabaseProtocol,
    persistence::{PROXIES_TABLE, PROXY_MEMBERS_TABLE},
};
use shared::{State, response::DisplayError};
use sqlx::{Row, postgres::PgRow};

#[derive(Debug, Clone)]
pub struct ProxyRecord {
    pub uuid: uuid::Uuid,
    pub server_uuid: uuid::Uuid,
    pub dbev_node_uuid: uuid::Uuid,
    pub name: String,
    pub protocol: DatabaseProtocol,
    pub username: String,
    pub password: Vec<u8>,
    pub public_host: String,
    pub public_port: i32,
    pub backend: String,
    pub remote_id: Option<String>,
    pub state: String,
    pub created: chrono::DateTime<chrono::Utc>,
}

pub struct NewProxy<'a> {
    pub uuid: uuid::Uuid,
    pub server_uuid: uuid::Uuid,
    pub node_uuid: uuid::Uuid,
    pub name: &'a str,
    pub protocol: DatabaseProtocol,
    pub username: &'a str,
    pub password: &'a str,
    pub public_host: &'a str,
    pub public_port: i32,
    pub backend: &'a str,
}

impl ProxyRecord {
    fn map(row: &PgRow) -> Result<Self, anyhow::Error> {
        Ok(Self {
            uuid: row.try_get("uuid")?,
            server_uuid: row.try_get("server_uuid")?,
            dbev_node_uuid: row.try_get("dbev_node_uuid")?,
            name: row.try_get("name")?,
            protocol: row.try_get::<String, _>("protocol")?.parse()?,
            username: row.try_get("username")?,
            password: row.try_get("password")?,
            public_host: row.try_get("public_host")?,
            public_port: row.try_get("public_port")?,
            backend: row.try_get("backend")?,
            remote_id: row.try_get("remote_id")?,
            state: row.try_get("state")?,
            created: row.try_get("created")?,
        })
    }

    pub async fn decrypted_password(&self, state: &State) -> Result<String, anyhow::Error> {
        Ok(state
            .database
            .decrypt(self.password.clone())
            .await?
            .to_string())
    }

    pub async fn list_for_server(
        state: &State,
        server_uuid: uuid::Uuid,
    ) -> Result<Vec<Self>, anyhow::Error> {
        safe_query!(("SELECT * FROM {PROXIES_TABLE} WHERE server_uuid = $1 ORDER BY created"))
            .bind(server_uuid)
            .fetch_all(state.database.read())
            .await?
            .iter()
            .map(Self::map)
            .collect()
    }

    pub async fn require_for_server(
        state: &State,
        server_uuid: uuid::Uuid,
        uuid: uuid::Uuid,
    ) -> Result<Self, anyhow::Error> {
        let row =
            safe_query!(("SELECT * FROM {PROXIES_TABLE} WHERE server_uuid = $1 AND uuid = $2"))
                .bind(server_uuid)
                .bind(uuid)
                .fetch_optional(state.database.read())
                .await?;
        match row {
            Some(row) => Self::map(&row),
            None => Err(DisplayError::new("proxy not found")
                .with_status(axum::http::StatusCode::NOT_FOUND)
                .into()),
        }
    }

    /// Inserts in the `creating` state. The server row is locked so two requests cannot both pass
    /// the per-server limit.
    pub async fn insert_creating(
        state: &State,
        proxy: NewProxy<'_>,
        max_per_server: u32,
    ) -> Result<Self, anyhow::Error> {
        let encrypted_password = state.database.encrypt(proxy.password.to_owned()).await?;
        let mut transaction = state.database.write().begin().await?;
        sqlx::query_scalar::<_, uuid::Uuid>("SELECT uuid FROM servers WHERE uuid = $1 FOR UPDATE")
            .bind(proxy.server_uuid)
            .fetch_one(&mut *transaction)
            .await?;
        let existing: i64 =
            safe_query_scalar!(("SELECT count(*) FROM {PROXIES_TABLE} WHERE server_uuid = $1"))
                .bind(proxy.server_uuid)
                .fetch_one(&mut *transaction)
                .await?;
        if existing >= i64::from(max_per_server) {
            return Err(DisplayError::new(format!(
                "this server already has the maximum of {max_per_server} proxies"
            ))
            .with_status(axum::http::StatusCode::CONFLICT)
            .into());
        }
        let row = safe_query!((r#"
            INSERT INTO {PROXIES_TABLE}
                (uuid, server_uuid, dbev_node_uuid, name, protocol, username, password,
                 public_host, public_port, backend, state)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'creating')
            RETURNING *
            "#,))
        .bind(proxy.uuid)
        .bind(proxy.server_uuid)
        .bind(proxy.node_uuid)
        .bind(proxy.name)
        .bind(proxy.protocol.as_str())
        .bind(proxy.username)
        .bind(encrypted_password)
        .bind(proxy.public_host)
        .bind(proxy.public_port)
        .bind(proxy.backend)
        .fetch_one(&mut *transaction)
        .await?;
        let record = Self::map(&row)?;
        transaction.commit().await?;
        Ok(record)
    }

    pub async fn mark_ready(
        &self,
        state: &State,
        remote_id: Option<&str>,
        public_host: &str,
        public_port: i32,
    ) -> Result<Self, anyhow::Error> {
        let row = safe_query!((r#"
            UPDATE {PROXIES_TABLE}
            SET state = 'ready', remote_id = $2, public_host = $3, public_port = $4, updated = now()
            WHERE uuid = $1
            RETURNING *
            "#,))
        .bind(self.uuid)
        .bind(remote_id)
        .bind(public_host)
        .bind(public_port)
        .fetch_one(state.database.write())
        .await?;
        Self::map(&row)
    }

    pub async fn update_password(
        &self,
        state: &State,
        password: &str,
    ) -> Result<(), anyhow::Error> {
        let encrypted_password = state.database.encrypt(password.to_owned()).await?;
        safe_query!(("UPDATE {PROXIES_TABLE} SET password = $2, updated = now() WHERE uuid = $1"))
            .bind(self.uuid)
            .bind(encrypted_password)
            .execute(state.database.write())
            .await?;
        Ok(())
    }

    // The proxy ID is chosen before submission, so a failed response can still be reconciled or deleted.
    pub async fn mark_creation_uncertain(&self, state: &State) -> Result<(), anyhow::Error> {
        safe_query!(
            ("UPDATE {PROXIES_TABLE} SET state = 'failed', remote_id = uuid::text, updated = now()
            WHERE uuid = $1 AND state = 'creating' AND backend = 'dbev'")
        )
        .bind(self.uuid)
        .execute(state.database.write())
        .await?;
        Ok(())
    }

    /// Moves a preview proxy onto its node: new endpoint and password, daemon backend.
    pub async fn activate(
        &self,
        state: &State,
        remote_id: Option<&str>,
        public_host: &str,
        public_port: i32,
        password: &str,
    ) -> Result<Self, anyhow::Error> {
        let encrypted_password = state.database.encrypt(password.to_owned()).await?;
        let row = safe_query!((r#"
            UPDATE {PROXIES_TABLE}
            SET backend = 'dbev', state = 'ready', remote_id = $2, public_host = $3,
                public_port = $4, password = $5, updated = now()
            WHERE uuid = $1 AND backend = 'stub'
            RETURNING *
            "#,))
        .bind(self.uuid)
        .bind(remote_id)
        .bind(public_host)
        .bind(public_port)
        .bind(encrypted_password)
        .fetch_one(state.database.write())
        .await?;
        Self::map(&row)
    }

    /// Removes the proxy and its membership rows. The member databases are not touched.
    pub async fn delete(&self, state: &State) -> Result<(), anyhow::Error> {
        safe_query!(("DELETE FROM {PROXIES_TABLE} WHERE uuid = $1"))
            .bind(self.uuid)
            .execute(state.database.write())
            .await?;
        Ok(())
    }
}

#[derive(Debug, Clone)]
pub struct ProxyMemberRecord {
    pub proxy_uuid: uuid::Uuid,
    pub database_uuid: uuid::Uuid,
    pub role: String,
    pub state: String,
    pub added_at: chrono::DateTime<chrono::Utc>,
}

impl ProxyMemberRecord {
    fn map(row: &PgRow) -> Result<Self, anyhow::Error> {
        Ok(Self {
            proxy_uuid: row.try_get("proxy_uuid")?,
            database_uuid: row.try_get("database_uuid")?,
            role: row.try_get("role")?,
            state: row.try_get("state")?,
            added_at: row.try_get("added_at")?,
        })
    }

    pub fn is_primary(&self) -> bool {
        self.role == "primary"
    }

    pub async fn list_for_proxy(
        state: &State,
        proxy_uuid: uuid::Uuid,
    ) -> Result<Vec<Self>, anyhow::Error> {
        safe_query!((
            "SELECT * FROM {PROXY_MEMBERS_TABLE} WHERE proxy_uuid = $1 ORDER BY role = 'primary' DESC, added_at"
        ))
        .bind(proxy_uuid)
        .fetch_all(state.database.read())
        .await?
        .iter()
        .map(Self::map)
        .collect()
    }

    /// Every database on the server that already belongs to one of its proxies.
    pub async fn member_databases_for_server(
        state: &State,
        server_uuid: uuid::Uuid,
    ) -> Result<Vec<uuid::Uuid>, anyhow::Error> {
        Ok(safe_query_scalar!((r#"
            SELECT m.database_uuid FROM {PROXY_MEMBERS_TABLE} m
            JOIN {PROXIES_TABLE} p ON p.uuid = m.proxy_uuid
            WHERE p.server_uuid = $1
            "#,))
        .bind(server_uuid)
        .fetch_all(state.database.read())
        .await?)
    }

    pub async fn is_member_anywhere(
        state: &State,
        database_uuid: uuid::Uuid,
    ) -> Result<bool, anyhow::Error> {
        let found: Option<uuid::Uuid> = safe_query_scalar!(
            ("SELECT proxy_uuid FROM {PROXY_MEMBERS_TABLE} WHERE database_uuid = $1")
        )
        .bind(database_uuid)
        .fetch_optional(state.database.read())
        .await?;
        Ok(found.is_some())
    }

    pub async fn proxy_name_for_database(
        state: &State,
        database_uuid: uuid::Uuid,
    ) -> Result<Option<String>, anyhow::Error> {
        Ok(safe_query_scalar!((r#"
            SELECT p.name FROM {PROXY_MEMBERS_TABLE} m
            JOIN {PROXIES_TABLE} p ON p.uuid = m.proxy_uuid
            WHERE m.database_uuid = $1
            "#,))
        .bind(database_uuid)
        .fetch_optional(state.database.read())
        .await?)
    }

    /// Inserts a member while holding the proxy row, so the member limit and the single primary
    /// cannot be raced past.
    pub async fn insert(
        state: &State,
        proxy_uuid: uuid::Uuid,
        database_uuid: uuid::Uuid,
        role: &str,
        initial_state: &str,
        max_members: u32,
    ) -> Result<Self, anyhow::Error> {
        let mut transaction = state.database.write().begin().await?;
        safe_query_scalar!(("SELECT uuid FROM {PROXIES_TABLE} WHERE uuid = $1 FOR UPDATE"))
            .bind(proxy_uuid)
            .fetch_one(&mut *transaction)
            .await
            .map(|_: uuid::Uuid| ())?;
        let members: i64 = safe_query_scalar!(
            ("SELECT count(*) FROM {PROXY_MEMBERS_TABLE} WHERE proxy_uuid = $1")
        )
        .bind(proxy_uuid)
        .fetch_one(&mut *transaction)
        .await?;
        if members >= i64::from(max_members) {
            return Err(DisplayError::new(format!(
                "this proxy already has the maximum of {max_members} databases"
            ))
            .with_status(axum::http::StatusCode::CONFLICT)
            .into());
        }
        let row = safe_query!((r#"
            INSERT INTO {PROXY_MEMBERS_TABLE} (proxy_uuid, database_uuid, role, state)
            VALUES ($1, $2, $3, $4)
            RETURNING *
            "#,))
        .bind(proxy_uuid)
        .bind(database_uuid)
        .bind(role)
        .bind(initial_state)
        .fetch_one(&mut *transaction)
        .await
        .map_err(map_member_conflict)?;
        let record = Self::map(&row)?;
        transaction.commit().await?;
        Ok(record)
    }

    pub async fn set_state(&self, state: &State, member_state: &str) -> Result<(), anyhow::Error> {
        safe_query!((
            "UPDATE {PROXY_MEMBERS_TABLE} SET state = $3 WHERE proxy_uuid = $1 AND database_uuid = $2"
        ))
        .bind(self.proxy_uuid)
        .bind(self.database_uuid)
        .bind(member_state)
        .execute(state.database.write())
        .await?;
        Ok(())
    }

    pub async fn delete(&self, state: &State) -> Result<(), anyhow::Error> {
        safe_query!(
            ("DELETE FROM {PROXY_MEMBERS_TABLE} WHERE proxy_uuid = $1 AND database_uuid = $2")
        )
        .bind(self.proxy_uuid)
        .bind(self.database_uuid)
        .execute(state.database.write())
        .await?;
        Ok(())
    }

    /// Demotes the current primary and promotes this member in one transaction.
    pub async fn promote(&self, state: &State) -> Result<(), anyhow::Error> {
        let mut transaction = state.database.write().begin().await?;
        safe_query!((
            "UPDATE {PROXY_MEMBERS_TABLE} SET role = 'replica' WHERE proxy_uuid = $1 AND role = 'primary'"
        ))
        .bind(self.proxy_uuid)
        .execute(&mut *transaction)
        .await?;
        safe_query!((
            "UPDATE {PROXY_MEMBERS_TABLE} SET role = 'primary' WHERE proxy_uuid = $1 AND database_uuid = $2 RETURNING database_uuid"
        ))
        .bind(self.proxy_uuid)
        .bind(self.database_uuid)
        .fetch_one(&mut *transaction)
        .await?;
        transaction.commit().await?;
        Ok(())
    }
}

fn map_member_conflict(error: sqlx::Error) -> anyhow::Error {
    if let sqlx::Error::Database(database) = &error
        && database.is_unique_violation()
    {
        let message = if database
            .constraint()
            .is_some_and(|name| name.ends_with("_primary_idx"))
        {
            "this proxy already has a primary database"
        } else {
            "this database already belongs to a proxy"
        };
        return DisplayError::new(message)
            .with_status(axum::http::StatusCode::CONFLICT)
            .into();
    }
    error.into()
}
