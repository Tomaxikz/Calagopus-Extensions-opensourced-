mod engines;
mod mutation;
mod schema;

use engines::{clickhouse, document, key_value, qdrant, relational};

pub use schema::SchemaMutationInput;

use crate::{
    dbev::DbevClient,
    domain::DatabaseProtocol,
    persistence::{DatabaseRecord, NodeRecord},
    settings::{ExtensionSettingsData, MAX_CONSOLE_ROWS, MAX_QUERY_TIMEOUT_SECONDS},
};
use serde::{Deserialize, Serialize};
use shared::{State, response::DisplayError};
use std::time::{Duration, Instant};
use utoipa::ToSchema;

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct DataObject {
    pub name: String,
    pub namespace: Option<String>,
    pub kind: String,
    pub metadata: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct DataColumn {
    pub name: String,
    pub data_type: String,
    pub nullable: bool,
    pub primary_key: bool,
    pub default_value: Option<String>,
    pub extra: Option<String>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ExplorerOverview {
    pub protocol: DatabaseProtocol,
    pub objects: Vec<DataObject>,
    pub selective_export_supported: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct QueryOutput {
    pub columns: Vec<String>,
    pub rows: Vec<serde_json::Value>,
    pub affected_rows: Option<u64>,
    pub elapsed_ms: u128,
    pub truncated: bool,
}

fn validate_object_name(name: &str) -> Result<(), anyhow::Error> {
    if name.is_empty() || name.len() > 255 || name.chars().any(char::is_control) {
        return Err(DisplayError::new("invalid database object name").into());
    }
    Ok(())
}

fn json_integer(value: serde_json::Number) -> serde_json::Value {
    const MAX_SAFE_JS_INTEGER: u64 = 9_007_199_254_740_991;
    if value
        .as_u64()
        .is_some_and(|value| value > MAX_SAFE_JS_INTEGER)
        || value
            .as_i64()
            .is_some_and(|value| value.unsigned_abs() > MAX_SAFE_JS_INTEGER)
    {
        return serde_json::Value::String(value.to_string());
    }
    serde_json::Value::Number(value)
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum DataMutationOperation {
    Insert,
    Update,
    Delete,
}

#[derive(Debug, Clone, Deserialize, ToSchema)]
pub struct DataMutationInput {
    pub operation: DataMutationOperation,
    pub namespace: Option<String>,
    pub object: String,
    #[schema(value_type = Option<serde_json::Value>)]
    pub original: Option<serde_json::Value>,
    #[schema(value_type = Option<serde_json::Value>)]
    pub value: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Deserialize, ToSchema)]
pub struct BatchDataMutationInput {
    pub operation: DataMutationOperation,
    pub namespace: Option<String>,
    pub object: String,
    #[schema(value_type = Vec<serde_json::Value>)]
    pub originals: Vec<serde_json::Value>,
}

pub async fn overview(
    state: &State,
    database: &DatabaseRecord,
) -> Result<ExplorerOverview, anyhow::Error> {
    ensure_running(state, database).await?;
    let objects = match database.protocol {
        DatabaseProtocol::Postgres | DatabaseProtocol::Mysql | DatabaseProtocol::Mariadb => {
            relational::overview(state, database).await?
        }
        DatabaseProtocol::Mongodb => document::overview(state, database).await?,
        DatabaseProtocol::Redis | DatabaseProtocol::Valkey => {
            key_value::overview(state, database).await?
        }
        DatabaseProtocol::Clickhouse => clickhouse::overview(state, database).await?,
        DatabaseProtocol::Qdrant => qdrant::overview(state, database).await?,
    };
    Ok(ExplorerOverview {
        protocol: database.protocol,
        objects,
        selective_export_supported: database.protocol.supports_selective_export(),
    })
}

pub async fn browse(
    state: &State,
    database: &DatabaseRecord,
    namespace: Option<&str>,
    object: &str,
    offset: u64,
    limit: u32,
) -> Result<QueryOutput, anyhow::Error> {
    ensure_running(state, database).await?;
    let limit = limit.clamp(1, QueryLimits::load(state).await?.max_rows);
    match database.protocol {
        DatabaseProtocol::Postgres | DatabaseProtocol::Mysql | DatabaseProtocol::Mariadb => {
            relational::browse(state, database, namespace, object, offset, limit).await
        }
        DatabaseProtocol::Mongodb => document::browse(state, database, object, offset, limit).await,
        DatabaseProtocol::Redis | DatabaseProtocol::Valkey => {
            key_value::browse(state, database, object).await
        }
        DatabaseProtocol::Clickhouse => {
            clickhouse::browse(state, database, namespace, object, offset, limit).await
        }
        DatabaseProtocol::Qdrant => qdrant::browse(state, database, object, offset, limit).await,
    }
}

pub async fn describe(
    state: &State,
    database: &DatabaseRecord,
    namespace: Option<&str>,
    object: &str,
) -> Result<Vec<DataColumn>, anyhow::Error> {
    ensure_running(state, database).await?;
    match database.protocol {
        DatabaseProtocol::Postgres | DatabaseProtocol::Mysql | DatabaseProtocol::Mariadb => {
            relational::describe(state, database, namespace, object).await
        }
        DatabaseProtocol::Clickhouse => {
            clickhouse::describe(state, database, namespace, object).await
        }
        _ => Ok(Vec::new()),
    }
}

pub async fn execute(
    state: &State,
    database: &DatabaseRecord,
    command: &str,
) -> Result<QueryOutput, anyhow::Error> {
    ensure_writable(state, database).await?;
    let limits = QueryLimits::load(state).await?;
    if !limits.raw_console_enabled {
        return Err(DisplayError::new("the database console is disabled").into());
    }

    let max_rows = limits.max_rows;
    let future = async {
        match database.protocol {
            DatabaseProtocol::Postgres | DatabaseProtocol::Mysql | DatabaseProtocol::Mariadb => {
                relational::execute(state, database, command, max_rows).await
            }
            DatabaseProtocol::Mongodb => document::execute(state, database, command).await,
            DatabaseProtocol::Redis | DatabaseProtocol::Valkey => {
                key_value::execute(state, database, command).await
            }
            DatabaseProtocol::Clickhouse => {
                clickhouse::execute(state, database, command, max_rows).await
            }
            DatabaseProtocol::Qdrant => qdrant::execute(state, database, command, max_rows).await,
        }
    };
    tokio::time::timeout(limits.timeout, future)
        .await
        .map_err(|_| DisplayError::new("database query timed out"))?
}

pub async fn mutate(
    state: &State,
    database: &DatabaseRecord,
    input: &DataMutationInput,
) -> Result<QueryOutput, anyhow::Error> {
    ensure_writable(state, database).await?;
    let timeout = QueryLimits::load(state).await?.timeout;

    let future = dispatch_mutation(state, database, input);
    tokio::time::timeout(timeout, future)
        .await
        .map_err(|_| DisplayError::new("database mutation timed out"))?
}

pub async fn mutate_batch(
    state: &State,
    database: &DatabaseRecord,
    input: &BatchDataMutationInput,
) -> Result<QueryOutput, anyhow::Error> {
    ensure_writable(state, database).await?;
    if !matches!(input.operation, DataMutationOperation::Delete) {
        return Err(DisplayError::new("batch mutations currently support deletion only").into());
    }
    if input.originals.is_empty() || input.originals.len() > 100 {
        return Err(
            DisplayError::new("batch deletion requires between 1 and 100 selected rows").into(),
        );
    }

    let timeout = QueryLimits::load(state).await?.timeout;

    let started = Instant::now();
    let future = async {
        let mut affected = Some(0_u64);
        for original in &input.originals {
            let output = dispatch_mutation(
                state,
                database,
                &DataMutationInput {
                    operation: DataMutationOperation::Delete,
                    namespace: input.namespace.clone(),
                    object: input.object.clone(),
                    original: Some(original.clone()),
                    value: None,
                },
            )
            .await?;
            affected = match (affected, output.affected_rows) {
                (Some(total), Some(current)) => Some(total.saturating_add(current)),
                _ => None,
            };
        }
        Ok::<_, anyhow::Error>(mutation::mutation_output(started, affected))
    };

    tokio::time::timeout(timeout, future)
        .await
        .map_err(|_| DisplayError::new("database batch mutation timed out"))?
}

async fn dispatch_mutation(
    state: &State,
    database: &DatabaseRecord,
    input: &DataMutationInput,
) -> Result<QueryOutput, anyhow::Error> {
    match database.protocol {
        DatabaseProtocol::Postgres | DatabaseProtocol::Mysql | DatabaseProtocol::Mariadb => {
            mutation::relational::mutate(state, database, input).await
        }
        DatabaseProtocol::Mongodb => mutation::document::mutate(state, database, input).await,
        DatabaseProtocol::Redis | DatabaseProtocol::Valkey => {
            mutation::key_value::mutate(state, database, input).await
        }
        DatabaseProtocol::Clickhouse => mutation::clickhouse::mutate(state, database, input).await,
        DatabaseProtocol::Qdrant => mutation::qdrant::mutate(state, database, input).await,
    }
}

pub async fn mutate_schema(
    state: &State,
    database: &DatabaseRecord,
    input: &SchemaMutationInput,
) -> Result<(), anyhow::Error> {
    ensure_writable(state, database).await?;
    let timeout = QueryLimits::load(state).await?.timeout;
    tokio::time::timeout(timeout, schema::mutate(state, database, input))
        .await
        .map_err(|_| DisplayError::new("database schema operation timed out"))?
}

struct QueryLimits {
    raw_console_enabled: bool,
    max_rows: u32,
    timeout: Duration,
}

impl QueryLimits {
    async fn load(state: &State) -> Result<Self, anyhow::Error> {
        let settings = state.settings.get().await?;
        let extension = ExtensionSettingsData::from_panel(&settings)?;
        Ok(Self {
            raw_console_enabled: extension.raw_console_enabled,
            max_rows: extension.max_console_rows.clamp(1, MAX_CONSOLE_ROWS),
            timeout: Duration::from_secs(
                extension
                    .query_timeout_seconds
                    .clamp(1, MAX_QUERY_TIMEOUT_SECONDS),
            ),
        })
    }
}

async fn ensure_writable(state: &State, database: &DatabaseRecord) -> Result<(), anyhow::Error> {
    ensure_running(state, database).await?;
    let node = NodeRecord::require(state, database.dbev_node_uuid).await?;
    DbevClient::for_mutation(state, &node).await?;
    Ok(())
}

async fn ensure_running(state: &State, database: &DatabaseRecord) -> Result<(), anyhow::Error> {
    if database.status == "running" {
        return Ok(());
    }

    // Refresh only transitional Panel state before opening a data connection.
    let node = NodeRecord::require(state, database.dbev_node_uuid).await?;
    let client = DbevClient::for_node(state, &node).await?;
    let remote = client
        .get::<serde_json::Value>(&database.status_url())
        .await?;
    database.update_remote_state(state, &remote).await?;

    let status = remote
        .pointer("/instance/status")
        .or_else(|| remote.get("status"))
        .and_then(serde_json::Value::as_str)
        .unwrap_or(&database.status);
    if status == "running" {
        return Ok(());
    }

    Err(
        DisplayError::new("the database must be running before using the data explorer")
            .with_status(axum::http::StatusCode::CONFLICT)
            .into(),
    )
}
