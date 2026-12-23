use crate::persistence::{
    TETHER_AUTHORITY_TABLE, TETHER_FORWARDS_TABLE, TETHER_LINKS_TABLE, TETHER_NODES_TABLE,
};
use shared::{State, response::DisplayError};
use sqlx::{PgConnection, Row, postgres::PgRow};

fn conflict(message: impl Into<String>) -> anyhow::Error {
    DisplayError::new(message.into())
        .with_status(axum::http::StatusCode::CONFLICT)
        .into()
}

fn node_not_found(error: sqlx::Error) -> anyhow::Error {
    match &error {
        sqlx::Error::Database(database) if database.is_foreign_key_violation() => {
            DisplayError::new("node not found")
                .with_status(axum::http::StatusCode::NOT_FOUND)
                .into()
        }
        _ => error.into(),
    }
}

pub struct TetherAuthority {
    pub cert_pem: String,
    pub created: chrono::DateTime<chrono::Utc>,
}

impl TetherAuthority {
    pub async fn get(state: &State) -> Result<Option<Self>, anyhow::Error> {
        let row = safe_query!(("SELECT cert_pem, created FROM {TETHER_AUTHORITY_TABLE}"))
            .fetch_optional(state.database.read())
            .await?;
        row.map(|row| {
            Ok(Self {
                cert_pem: row.try_get("cert_pem")?,
                created: row.try_get("created")?,
            })
        })
        .transpose()
    }

    /// The certificate and the decrypted signing key. The key never leaves the panel.
    pub async fn signing_material(state: &State) -> Result<(String, String), anyhow::Error> {
        let row = safe_query!(("SELECT cert_pem, key_pem FROM {TETHER_AUTHORITY_TABLE}"))
            .fetch_optional(state.database.read())
            .await?
            .ok_or_else(|| {
                DisplayError::new("create the cluster authority first")
                    .with_status(axum::http::StatusCode::CONFLICT)
            })?;
        let key: Vec<u8> = row.try_get("key_pem")?;
        Ok((
            row.try_get("cert_pem")?,
            state.database.decrypt(key).await?.to_string(),
        ))
    }

    pub async fn create(
        state: &State,
        cert_pem: &str,
        key_pem: &str,
    ) -> Result<Self, anyhow::Error> {
        let encrypted_key = state.database.encrypt(key_pem.to_owned()).await?;
        let mut transaction = state.database.write().begin().await?;
        let row = safe_query!((
            "INSERT INTO {TETHER_AUTHORITY_TABLE} (cert_pem, key_pem) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING cert_pem, created"
        ))
        .bind(cert_pem)
        .bind(encrypted_key)
        .fetch_optional(&mut *transaction)
        .await?
        .ok_or_else(|| conflict("the cluster authority already exists"))?;
        // Every node needs a certificate signed by the authority before its links work.
        TetherNodeRecord::mark_pending(&mut transaction, None).await?;
        transaction.commit().await?;
        Ok(Self {
            cert_pem: row.try_get("cert_pem")?,
            created: row.try_get("created")?,
        })
    }
}

#[derive(Debug, Clone)]
pub struct TetherNodeRecord {
    pub dbev_node_uuid: uuid::Uuid,
    pub node_id: String,
    pub address: String,
    pub bind: String,
    pub pending_apply: bool,
    pub applied_at: Option<chrono::DateTime<chrono::Utc>>,
    pub bundle_issued_at: Option<chrono::DateTime<chrono::Utc>>,
}

impl TetherNodeRecord {
    fn map(row: &PgRow) -> Result<Self, anyhow::Error> {
        Ok(Self {
            dbev_node_uuid: row.try_get("dbev_node_uuid")?,
            node_id: row.try_get("node_id")?,
            address: row.try_get("address")?,
            bind: row.try_get("bind")?,
            pending_apply: row.try_get("pending_apply")?,
            applied_at: row.try_get("applied_at")?,
            bundle_issued_at: row.try_get("bundle_issued_at")?,
        })
    }

    pub async fn list(state: &State) -> Result<Vec<Self>, anyhow::Error> {
        safe_query!(("SELECT * FROM {TETHER_NODES_TABLE} ORDER BY node_id"))
            .fetch_all(state.database.read())
            .await?
            .iter()
            .map(Self::map)
            .collect()
    }

    pub async fn upsert(
        connection: &mut PgConnection,
        node: uuid::Uuid,
        node_id: &str,
        address: &str,
        bind: &str,
        update_existing: bool,
    ) -> Result<(), anyhow::Error> {
        safe_query!((r#"
            INSERT INTO {TETHER_NODES_TABLE} (dbev_node_uuid, node_id, address, bind, pending_apply)
            VALUES ($1, $2, $3, $4, true)
            ON CONFLICT (dbev_node_uuid) DO UPDATE
            SET node_id = EXCLUDED.node_id, address = EXCLUDED.address, bind = EXCLUDED.bind,
                pending_apply = true, updated = now()
            WHERE $5
            "#,))
        .bind(node)
        .bind(node_id)
        .bind(address)
        .bind(bind)
        .bind(update_existing)
        .execute(connection)
        .await
        .map_err(|error| match &error {
            sqlx::Error::Database(database) if database.is_unique_violation() => {
                conflict("another node already uses this node id")
            }
            _ => node_not_found(error),
        })?;
        Ok(())
    }

    pub async fn mark_pending(
        connection: &mut PgConnection,
        nodes: Option<&[uuid::Uuid]>,
    ) -> Result<(), anyhow::Error> {
        // Adjacent link changes can touch the same nodes in different directions.
        safe_query!((r#"
            WITH affected AS (
                SELECT dbev_node_uuid FROM {TETHER_NODES_TABLE}
                WHERE $1::uuid[] IS NULL OR dbev_node_uuid = ANY($1)
                ORDER BY dbev_node_uuid FOR NO KEY UPDATE
            )
            UPDATE {TETHER_NODES_TABLE} AS node SET pending_apply = true, updated = now()
            FROM affected WHERE node.dbev_node_uuid = affected.dbev_node_uuid
            "#,))
        .bind(nodes)
        .execute(connection)
        .await?;
        Ok(())
    }

    pub async fn mark_applied(state: &State, node: uuid::Uuid) -> Result<bool, anyhow::Error> {
        let result = safe_query!((
            "UPDATE {TETHER_NODES_TABLE} SET pending_apply = false, applied_at = now(), updated = now() WHERE dbev_node_uuid = $1"
        ))
        .bind(node)
        .execute(state.database.write())
        .await?;
        Ok(result.rows_affected() > 0)
    }

    pub async fn mark_bundle_issued(
        connection: &mut PgConnection,
        node: uuid::Uuid,
        node_id: &str,
        address: &str,
        bind: &str,
    ) -> Result<(), anyhow::Error> {
        let result = safe_query!((
            "UPDATE {TETHER_NODES_TABLE} SET bundle_issued_at = now(), pending_apply = true, updated = now() WHERE dbev_node_uuid = $1 AND node_id = $2 AND address = $3 AND bind = $4"
        ))
        .bind(node)
        .bind(node_id)
        .bind(address)
        .bind(bind)
        .execute(connection)
        .await?;
        if result.rows_affected() == 0 {
            return Err(conflict(
                "the node identity changed; try issuing the bundle again",
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone)]
pub struct TetherForwardRecord {
    pub from_node: uuid::Uuid,
    pub to_node: uuid::Uuid,
    pub protocol: String,
    pub bind_ip: String,
    pub bind_port: i32,
    pub public: bool,
}

pub struct TetherLinks;

impl TetherLinks {
    pub async fn list(state: &State) -> Result<Vec<(uuid::Uuid, uuid::Uuid)>, anyhow::Error> {
        safe_query!(("SELECT from_node, to_node FROM {TETHER_LINKS_TABLE} ORDER BY created"))
            .fetch_all(state.database.read())
            .await?
            .iter()
            .map(|row| Ok((row.try_get("from_node")?, row.try_get("to_node")?)))
            .collect()
    }

    pub async fn forwards(state: &State) -> Result<Vec<TetherForwardRecord>, anyhow::Error> {
        safe_query!(("SELECT * FROM {TETHER_FORWARDS_TABLE} ORDER BY from_node, bind_port"))
            .fetch_all(state.database.read())
            .await?
            .iter()
            .map(|row| {
                Ok(TetherForwardRecord {
                    from_node: row.try_get("from_node")?,
                    to_node: row.try_get("to_node")?,
                    protocol: row.try_get("protocol")?,
                    bind_ip: row.try_get("bind_ip")?,
                    bind_port: row.try_get("bind_port")?,
                    public: row.try_get("public")?,
                })
            })
            .collect()
    }

    pub async fn insert(
        connection: &mut PgConnection,
        from: uuid::Uuid,
        to: uuid::Uuid,
    ) -> Result<(), anyhow::Error> {
        let result = safe_query!((
            "INSERT INTO {TETHER_LINKS_TABLE} (from_node, to_node) VALUES ($1, $2) ON CONFLICT DO NOTHING"
        ))
        .bind(from)
        .bind(to)
        .execute(connection)
        .await
        .map_err(node_not_found)?;
        if result.rows_affected() == 0 {
            return Err(conflict("this link already exists"));
        }
        Ok(())
    }

    pub async fn delete(
        state: &State,
        from: uuid::Uuid,
        to: uuid::Uuid,
    ) -> Result<bool, anyhow::Error> {
        let mut transaction = state.database.write().begin().await?;
        let result =
            safe_query!(("DELETE FROM {TETHER_LINKS_TABLE} WHERE from_node = $1 AND to_node = $2"))
                .bind(from)
                .bind(to)
                .execute(&mut *transaction)
                .await?;
        if result.rows_affected() > 0 {
            TetherNodeRecord::mark_pending(&mut transaction, Some(&[from, to])).await?;
        }
        transaction.commit().await?;
        Ok(result.rows_affected() > 0)
    }

    /// Replaces every forward of one link in a single transaction.
    pub async fn replace_forwards(
        state: &State,
        from: uuid::Uuid,
        to: uuid::Uuid,
        forwards: &[crate::services::tether::model::ForwardSpec],
    ) -> Result<bool, anyhow::Error> {
        let mut transaction = state.database.write().begin().await?;
        let link = safe_query!((
            "SELECT from_node FROM {TETHER_LINKS_TABLE} WHERE from_node = $1 AND to_node = $2 FOR UPDATE"
        ))
        .bind(from)
        .bind(to)
        .fetch_optional(&mut *transaction)
        .await?;
        if link.is_none() {
            return Ok(false);
        }
        safe_query!(("DELETE FROM {TETHER_FORWARDS_TABLE} WHERE from_node = $1 AND to_node = $2"))
            .bind(from)
            .bind(to)
            .execute(&mut *transaction)
            .await?;
        for forward in forwards {
            safe_query!((r#"
                INSERT INTO {TETHER_FORWARDS_TABLE} (from_node, to_node, protocol, bind_ip, bind_port, public)
                VALUES ($1, $2, $3, $4, $5, $6)
                "#,))
            .bind(from)
            .bind(to)
            .bind(&forward.protocol)
            .bind(forward.bind_ip.to_string())
            .bind(i32::from(forward.port))
            .bind(forward.public)
            .execute(&mut *transaction)
            .await
            .map_err(|error| match &error {
                sqlx::Error::Database(database) if database.is_unique_violation() => conflict(
                    format!("port {} is already used by another forward on this node", forward.port),
                ),
                sqlx::Error::Database(database) if database.is_foreign_key_violation() => {
                    conflict("this link does not exist")
                }
                _ => error.into(),
            })?;
        }
        TetherNodeRecord::mark_pending(&mut transaction, Some(&[from])).await?;
        transaction.commit().await?;
        Ok(true)
    }
}
