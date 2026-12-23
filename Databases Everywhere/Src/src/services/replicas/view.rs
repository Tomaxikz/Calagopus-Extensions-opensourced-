use super::{NodeSummaries, backend};
use crate::{
    domain::DatabaseProtocol,
    persistence::{DatabaseRecord, ProxyMemberRecord, ProxyRecord},
    settings::ExtensionSettingsData,
};
use serde::Serialize;
use shared::State;
use std::collections::BTreeSet;
use utoipa::ToSchema;

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ReplicaSettingsView {
    pub enabled: bool,
    pub max_proxies_per_server: u32,
    pub max_members_per_proxy: u32,
    pub allow_wipe_on_add: bool,
    pub allow_cross_node_members: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct MemberView {
    pub database_uuid: uuid::Uuid,
    pub display_name: String,
    pub database_name: String,
    pub node_uuid: uuid::Uuid,
    pub node_name: String,
    pub role: String,
    pub state: String,
    /// The daemon's explanation of the state, when it gives one.
    pub state_message: Option<String>,
    pub database_status: String,
    pub added_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ProxyView {
    pub uuid: uuid::Uuid,
    pub name: String,
    pub engine: DatabaseProtocol,
    pub node_uuid: uuid::Uuid,
    pub node_name: String,
    pub host: String,
    pub port: i32,
    pub username: String,
    pub password: Option<String>,
    pub state: String,
    pub backend: String,
    /// Whether the proxy's node reported `replica_proxies` in its last health check.
    pub node_supports_proxies: Option<bool>,
    pub created: chrono::DateTime<chrono::Utc>,
    pub members: Vec<MemberView>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ReplicaOverview {
    pub settings: ReplicaSettingsView,
    pub engines: Vec<DatabaseProtocol>,
    pub proxies: Vec<ProxyView>,
}

fn settings_view(settings: &ExtensionSettingsData) -> ReplicaSettingsView {
    ReplicaSettingsView {
        enabled: settings.replicas_enabled,
        max_proxies_per_server: settings.max_proxies_per_server,
        max_members_per_proxy: settings.max_members_per_proxy,
        allow_wipe_on_add: settings.allow_wipe_on_add,
        allow_cross_node_members: settings.allow_cross_node_members,
    }
}

async fn proxy_view(
    state: &State,
    proxy: ProxyRecord,
    include_password: bool,
    nodes: &mut NodeSummaries,
) -> Result<ProxyView, anyhow::Error> {
    // Preview members exist only in Panel. Live member health comes from the daemon.
    let preview = proxy.is_preview();
    let records = ProxyMemberRecord::list_for_proxy(state, proxy.uuid).await?;
    let live = if preview || records.is_empty() {
        None
    } else {
        Some(
            backend::observe_members(state, &proxy)
                .await
                .map_err(|error| error.to_string()),
        )
    };

    let mut members = Vec::with_capacity(records.len());
    for member in records {
        let Some(database) =
            DatabaseRecord::by_server_uuid(state, proxy.server_uuid, member.database_uuid).await?
        else {
            continue;
        };
        let (member_state, state_message) = match &live {
            None => (member.state, None),
            Some(result) => backend::observed_member_state(result, database.uuid),
        };
        members.push(MemberView {
            database_uuid: database.uuid,
            node_name: nodes.get(state, database.dbev_node_uuid).await?.name,
            node_uuid: database.dbev_node_uuid,
            display_name: database.display_name,
            database_name: database.database_name,
            role: member.role,
            state: member_state,
            state_message,
            database_status: database.status,
            added_at: member.added_at,
        });
    }

    let node = nodes.get(state, proxy.dbev_node_uuid).await?;
    Ok(ProxyView {
        node_supports_proxies: node.supports_proxies,
        // A preview proxy's credentials open nothing, so they are never handed out.
        password: if include_password && !preview && proxy.state == "ready" {
            Some(proxy.decrypted_password(state).await?)
        } else {
            None
        },
        node_name: node.name,
        uuid: proxy.uuid,
        name: proxy.name,
        engine: proxy.protocol,
        node_uuid: proxy.dbev_node_uuid,
        host: proxy.public_host,
        port: proxy.public_port,
        username: proxy.username,
        state: proxy.state,
        backend: proxy.backend,
        created: proxy.created,
        members,
    })
}

pub async fn single_proxy_view(
    state: &State,
    proxy: ProxyRecord,
    include_password: bool,
) -> Result<ProxyView, anyhow::Error> {
    proxy_view(
        state,
        proxy,
        include_password,
        &mut NodeSummaries::default(),
    )
    .await
}

fn engines(databases: &[DatabaseRecord]) -> Vec<DatabaseProtocol> {
    databases
        .iter()
        .map(|database| database.protocol)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}

pub async fn overview(
    state: &State,
    server_uuid: uuid::Uuid,
    include_password: bool,
) -> Result<ReplicaOverview, anyhow::Error> {
    let settings = settings_view(&ExtensionSettingsData::load(state).await?);
    if !settings.enabled {
        return Ok(ReplicaOverview {
            settings,
            engines: Vec::new(),
            proxies: Vec::new(),
        });
    }

    let databases = DatabaseRecord::all_for_server(state, server_uuid).await?;
    let mut nodes = NodeSummaries::default();
    let mut proxies = Vec::new();
    for proxy in ProxyRecord::list_for_server(state, server_uuid).await? {
        proxies.push(proxy_view(state, proxy, include_password, &mut nodes).await?);
    }

    Ok(ReplicaOverview {
        settings,
        engines: engines(&databases),
        proxies,
    })
}
