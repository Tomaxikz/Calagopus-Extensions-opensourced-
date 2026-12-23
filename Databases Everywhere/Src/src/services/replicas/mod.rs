mod backend;
pub mod rules;
mod view;

pub use view::{ProxyView, ReplicaOverview, overview, single_proxy_view};

use self::rules::{
    CandidateFacts, Contents, MemberRole, ProxyFacts, ReplicaRuleError, check_candidate,
    check_create_proxy, check_remove_member, plan_add_member,
};
use crate::{
    dbev::DbevCapabilities,
    domain::DatabaseProtocol,
    persistence::{DatabaseRecord, NewProxy, NodeRecord, ProxyMemberRecord, ProxyRecord},
    services::lifecycle::mutation_outcome_is_ambiguous,
    settings::ExtensionSettingsData,
};
use rand::distr::SampleString;
use serde::{Deserialize, Serialize};
use shared::{State, response::DisplayError};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use utoipa::ToSchema;

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum CandidateContents {
    Empty,
    HasData,
    Unknown,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct CandidateView {
    pub database_uuid: uuid::Uuid,
    pub display_name: String,
    pub database_name: String,
    pub node_uuid: uuid::Uuid,
    pub node_name: String,
    pub contents: CandidateContents,
    pub contents_error: Option<String>,
    pub joins_as: String,
    pub blocked_reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateProxyInput {
    pub name: String,
    pub engine: DatabaseProtocol,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct AddMemberOutcome {
    pub role: String,
    pub wiped: bool,
    /// The proxy only exists in the panel, so nothing was copied on the node.
    pub preview: bool,
}

fn rule_error(error: ReplicaRuleError) -> anyhow::Error {
    let status = error.status();
    DisplayError::new(error.to_string())
        .with_status(status)
        .into()
}

async fn require_enabled(state: &State) -> Result<ExtensionSettingsData, anyhow::Error> {
    let settings = ExtensionSettingsData::load(state).await?;
    if !settings.replicas_enabled {
        return Err(rule_error(ReplicaRuleError::Disabled));
    }
    Ok(settings)
}

#[derive(Clone)]
struct NodeSummary {
    name: String,
    supports_proxies: Option<bool>,
}

// Reuse the same health snapshot and name for each node within this response.
#[derive(Default)]
struct NodeSummaries(HashMap<uuid::Uuid, NodeSummary>);

impl NodeSummaries {
    async fn get(&mut self, state: &State, uuid: uuid::Uuid) -> Result<NodeSummary, anyhow::Error> {
        if let Some(summary) = self.0.get(&uuid) {
            return Ok(summary.clone());
        }

        let node = NodeRecord::by_uuid(state, uuid).await?;
        let supports_proxies = node
            .as_ref()
            .filter(|node| node.enabled && node.last_error.is_none())
            .and_then(|node| node.cached_system.as_ref())
            .and_then(DbevCapabilities::replica_proxy_support);
        let summary = NodeSummary {
            name: node.map_or_else(|| uuid.to_string(), |node| node.name),
            supports_proxies,
        };
        self.0.insert(uuid, summary.clone());
        Ok(summary)
    }
}

/// The node holding most of the server's databases of this engine, the oldest one on a tie, so the
/// proxy sits next to the databases it is most likely to front.
fn proxy_node(databases: &[DatabaseRecord], protocol: DatabaseProtocol) -> Option<uuid::Uuid> {
    let mut counts: BTreeMap<uuid::Uuid, (usize, usize)> = BTreeMap::new();
    for (position, database) in databases
        .iter()
        .filter(|database| database.protocol == protocol)
        .enumerate()
    {
        let entry = counts
            .entry(database.dbev_node_uuid)
            .or_insert((0, position));
        entry.0 += 1;
    }
    counts
        .into_iter()
        .max_by(
            |(_, (left_count, left_first)), (_, (right_count, right_first))| {
                left_count
                    .cmp(right_count)
                    .then_with(|| right_first.cmp(left_first))
            },
        )
        .map(|(node, _)| node)
}

fn validate_name(name: &str) -> Result<&str, anyhow::Error> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 64 || name.chars().any(char::is_control) {
        return Err(DisplayError::new("proxy name must contain 1 to 64 characters").into());
    }
    Ok(name)
}

fn generate_password() -> String {
    rand::distr::Alphanumeric.sample_string(&mut rand::rng(), 40)
}

pub async fn create_proxy(
    state: &State,
    server_uuid: uuid::Uuid,
    input: CreateProxyInput,
) -> Result<ProxyRecord, anyhow::Error> {
    let settings = ExtensionSettingsData::load(state).await?;
    let name = validate_name(&input.name)?;
    let databases = DatabaseRecord::all_for_server(state, server_uuid).await?;
    let existing = ProxyRecord::list_for_server(state, server_uuid)
        .await?
        .len();
    check_create_proxy(
        settings.replicas_enabled,
        &settings.replica_limits(),
        existing,
        databases
            .iter()
            .any(|database| database.protocol == input.engine),
    )
    .map_err(rule_error)?;
    let node_uuid = proxy_node(&databases, input.engine)
        .ok_or_else(|| rule_error(ReplicaRuleError::NoDatabasesForEngine))?;
    let node = NodeRecord::require(state, node_uuid).await?;
    let client = backend::discover(state, &node, input.engine).await?;

    let uuid = uuid::Uuid::new_v4();
    let username = format!("px_{}", &uuid.simple().to_string()[..20]);
    let password = generate_password();
    let record = ProxyRecord::insert_creating(
        state,
        NewProxy {
            uuid,
            server_uuid,
            node_uuid,
            name,
            protocol: input.engine,
            username: &username,
            password: &password,
            public_host: &node.public_host,
            public_port: i32::from(node.gateway_port(input.engine)),
            backend: if client.is_some() { "dbev" } else { "stub" },
        },
        settings.max_proxies_per_server,
    )
    .await?;

    let Some(client) = client else {
        return record
            .mark_ready(state, None, &record.public_host, record.public_port)
            .await;
    };
    let endpoint = match client.create_proxy(&record, &password).await {
        Ok(endpoint) => endpoint,
        Err(error) => {
            let cleanup = if mutation_outcome_is_ambiguous(&error) {
                record.mark_creation_uncertain(state).await
            } else {
                record.delete(state).await
            };
            if let Err(cleanup) = cleanup {
                tracing::error!(proxy = %uuid, error = ?cleanup, "failed to record the outcome of proxy creation");
            }
            return Err(error);
        }
    };
    record
        .mark_ready(
            state,
            Some(&endpoint.proxy_id.to_string()),
            &endpoint.public_host,
            i32::from(endpoint.public_port.get()),
        )
        .await
}

pub async fn delete_proxy(
    state: &State,
    server_uuid: uuid::Uuid,
    proxy_uuid: uuid::Uuid,
) -> Result<ProxyRecord, anyhow::Error> {
    require_enabled(state).await?;
    let proxy = ProxyRecord::require_for_server(state, server_uuid, proxy_uuid).await?;
    if let Some(client) = proxy.mutation_client(state).await? {
        client.delete_proxy(&proxy).await?;
    }
    proxy.delete(state).await?;
    Ok(proxy)
}

pub async fn rotate_password(
    state: &State,
    server_uuid: uuid::Uuid,
    proxy_uuid: uuid::Uuid,
) -> Result<ProxyRecord, anyhow::Error> {
    require_enabled(state).await?;
    let proxy = ProxyRecord::require_for_server(state, server_uuid, proxy_uuid).await?;
    let password = generate_password();
    if let Some(client) = proxy.mutation_client(state).await? {
        client.set_password(&proxy, &password).await?;
    }
    proxy.update_password(state, &password).await?;
    ProxyRecord::require_for_server(state, server_uuid, proxy_uuid).await
}

fn proxy_facts(proxy: &ProxyRecord, members: &[ProxyMemberRecord]) -> ProxyFacts {
    ProxyFacts {
        server_uuid: proxy.server_uuid,
        node_uuid: proxy.dbev_node_uuid,
        protocol: proxy.protocol,
        member_count: members.len(),
        has_primary: members.iter().any(ProxyMemberRecord::is_primary),
        preview: proxy.is_preview(),
    }
}

/// Whether an applied link lets the proxy's node reach `database`'s node for its engine.
async fn linked(
    state: &State,
    proxy: &ProxyRecord,
    database: &DatabaseRecord,
) -> Result<bool, anyhow::Error> {
    if database.dbev_node_uuid == proxy.dbev_node_uuid {
        return Ok(true);
    }
    crate::services::tether::confirmed_link(
        state,
        proxy.dbev_node_uuid,
        database.dbev_node_uuid,
        &crate::services::tether::engine_protocols(proxy.protocol),
    )
    .await
}

fn live_member_block(proxy: &ProxyRecord, database: &DatabaseRecord) -> Option<&'static str> {
    backend::live_member_requirement(
        proxy.dbev_node_uuid,
        database.dbev_node_uuid,
        database.deployment_mode,
    )
}

fn require_live_member(
    proxy: &ProxyRecord,
    database: &DatabaseRecord,
) -> Result<(), anyhow::Error> {
    if let Some(reason) = live_member_block(proxy, database) {
        return Err(DisplayError::new(reason)
            .with_status(axum::http::StatusCode::UNPROCESSABLE_ENTITY)
            .into());
    }
    Ok(())
}

async fn inspect_contents(
    state: &State,
    database: &DatabaseRecord,
) -> Result<Contents, anyhow::Error> {
    let overview = crate::services::data::overview(state, database).await?;
    Ok(if overview.objects.is_empty() {
        Contents::Empty
    } else {
        Contents::HasData
    })
}

pub async fn candidates(
    state: &State,
    server_uuid: uuid::Uuid,
    proxy_uuid: uuid::Uuid,
) -> Result<Vec<CandidateView>, anyhow::Error> {
    let settings = require_enabled(state).await?;
    let limits = settings.replica_limits();
    let proxy = ProxyRecord::require_for_server(state, server_uuid, proxy_uuid).await?;
    let members = ProxyMemberRecord::list_for_proxy(state, proxy.uuid).await?;
    let facts = proxy_facts(&proxy, &members);
    let taken: BTreeSet<uuid::Uuid> =
        ProxyMemberRecord::member_databases_for_server(state, server_uuid)
            .await?
            .into_iter()
            .collect();
    let mut nodes = NodeSummaries::default();
    let mut views = Vec::new();
    for database in DatabaseRecord::all_for_server(state, server_uuid).await? {
        if database.protocol != proxy.protocol || taken.contains(&database.uuid) {
            continue;
        }
        let candidate = CandidateFacts {
            server_uuid: database.server_uuid,
            node_uuid: database.dbev_node_uuid,
            protocol: database.protocol,
            already_member: false,
            linked: linked(state, &proxy, &database).await?,
        };
        let mut blocked_reason = check_candidate(&limits, &facts, &candidate)
            .err()
            .map(|error| error.to_string());
        if !facts.preview && blocked_reason.is_none() {
            blocked_reason = live_member_block(&proxy, &database).map(str::to_owned);
        }
        let (contents, contents_error) = if blocked_reason.is_some() {
            (CandidateContents::Unknown, None)
        } else {
            match inspect_contents(state, &database).await {
                Ok(Contents::Empty) => (CandidateContents::Empty, None),
                Ok(Contents::HasData) => (CandidateContents::HasData, None),
                Err(error) => (CandidateContents::Unknown, Some(error.to_string())),
            }
        };
        if facts.preview && facts.has_primary && matches!(contents, CandidateContents::HasData) {
            blocked_reason = Some(ReplicaRuleError::PreviewNeedsEmpty.to_string());
        }
        views.push(CandidateView {
            node_name: nodes.get(state, database.dbev_node_uuid).await?.name,
            database_uuid: database.uuid,
            display_name: database.display_name,
            database_name: database.database_name,
            node_uuid: database.dbev_node_uuid,
            contents,
            contents_error,
            joins_as: if facts.has_primary {
                MemberRole::Replica
            } else {
                MemberRole::Primary
            }
            .as_str()
            .to_owned(),
            blocked_reason,
        });
    }
    Ok(views)
}

async fn require_server_database(
    state: &State,
    server_uuid: uuid::Uuid,
    database_uuid: uuid::Uuid,
) -> Result<DatabaseRecord, anyhow::Error> {
    DatabaseRecord::by_server_uuid(state, server_uuid, database_uuid)
        .await?
        .ok_or_else(|| rule_error(ReplicaRuleError::DatabaseOfAnotherServer))
}

pub async fn add_member(
    state: &State,
    server_uuid: uuid::Uuid,
    proxy_uuid: uuid::Uuid,
    database_uuid: uuid::Uuid,
    wipe_requested: bool,
) -> Result<AddMemberOutcome, anyhow::Error> {
    let settings = require_enabled(state).await?;
    let limits = settings.replica_limits();
    let proxy = ProxyRecord::require_for_server(state, server_uuid, proxy_uuid).await?;
    let database = require_server_database(state, server_uuid, database_uuid).await?;
    let members = ProxyMemberRecord::list_for_proxy(state, proxy.uuid).await?;
    let facts = proxy_facts(&proxy, &members);
    let candidate = CandidateFacts {
        server_uuid: database.server_uuid,
        node_uuid: database.dbev_node_uuid,
        protocol: database.protocol,
        already_member: ProxyMemberRecord::is_member_anywhere(state, database.uuid).await?,
        linked: linked(state, &proxy, &database).await?,
    };
    check_candidate(&limits, &facts, &candidate).map_err(rule_error)?;
    if !facts.preview {
        require_live_member(&proxy, &database)?;
    }
    // Recheck the contents immediately before deciding whether a wipe is permitted.
    let contents = inspect_contents(state, &database).await.map_err(|error| {
        DisplayError::new(format!(
            "the database contents could not be checked, so it was not added: {error}"
        ))
        .with_status(axum::http::StatusCode::CONFLICT)
    })?;
    let plan = plan_add_member(
        settings.replicas_enabled,
        &limits,
        &facts,
        &candidate,
        contents,
        wipe_requested,
    )
    .map_err(rule_error)?;

    // Discovery can fail before the node sees any request. Do it before reserving membership.
    let client = proxy.mutation_client(state).await?;
    let member = ProxyMemberRecord::insert(
        state,
        proxy.uuid,
        database.uuid,
        plan.role.as_str(),
        if facts.preview {
            "not_running"
        } else {
            "syncing"
        },
        limits.max_members_per_proxy,
    )
    .await?;
    if let Some(client) = client
        && let Err(error) = client
            .add_member(&proxy, &database, plan.role, plan.wipe)
            .await
    {
        // A timeout can follow successful enrollment. Keep the reservation until it is reconciled.
        if !mutation_outcome_is_ambiguous(&error)
            && let Err(cleanup) = member.delete(state).await
        {
            tracing::error!(proxy = %proxy.uuid, database = %database.uuid, error = ?cleanup, "failed to remove a member the daemon rejected");
        }
        return Err(error);
    }
    // The daemon reports progress from here on; the panel never marks a member ready itself.
    Ok(AddMemberOutcome {
        role: plan.role.as_str().to_owned(),
        wiped: plan.wipe && !facts.preview,
        preview: facts.preview,
    })
}

/// Re-provisions a preview proxy on its node once the node can run proxies. New credentials
/// are issued and every member is added again; replicas that hold data must be removed first,
/// because nothing was ever wiped for them.
pub async fn activate(
    state: &State,
    server_uuid: uuid::Uuid,
    proxy_uuid: uuid::Uuid,
) -> Result<ProxyRecord, anyhow::Error> {
    require_enabled(state).await?;
    let proxy = ProxyRecord::require_for_server(state, server_uuid, proxy_uuid).await?;
    if !proxy.is_preview() {
        return Err(DisplayError::new("this proxy already runs on its node")
            .with_status(axum::http::StatusCode::CONFLICT)
            .into());
    }
    let node = NodeRecord::require(state, proxy.dbev_node_uuid).await?;
    let client = backend::discover(state, &node, proxy.protocol)
        .await?
        .ok_or_else(|| {
            DisplayError::new("this node does not report that replica proxies are available")
                .with_status(axum::http::StatusCode::CONFLICT)
        })?;

    let members = ProxyMemberRecord::list_for_proxy(state, proxy.uuid).await?;
    let mut databases = Vec::new();
    let mut not_empty = Vec::new();
    for member in &members {
        let database = require_server_database(state, server_uuid, member.database_uuid).await?;
        require_live_member(&proxy, &database)?;
        if !member.is_primary() {
            match inspect_contents(state, &database).await {
                Ok(Contents::Empty) => {}
                Ok(Contents::HasData) => not_empty.push(database.display_name.clone()),
                Err(error) => {
                    return Err(DisplayError::new(format!(
                        "{} could not be checked, so the proxy was not activated: {error}",
                        database.display_name
                    ))
                    .with_status(axum::http::StatusCode::CONFLICT)
                    .into());
                }
            }
        }
        databases.push((member.clone(), database));
    }
    if !not_empty.is_empty() {
        return Err(DisplayError::new(format!(
            "these replicas contain data and were never wiped; remove them from the proxy first: {}",
            not_empty.join(", ")
        ))
        .with_status(axum::http::StatusCode::CONFLICT)
        .into());
    }

    let password = generate_password();
    let endpoint = client.create_proxy(&proxy, &password).await?;
    let activated = proxy
        .activate(
            state,
            Some(&endpoint.proxy_id.to_string()),
            &endpoint.public_host,
            i32::from(endpoint.public_port.get()),
            &password,
        )
        .await?;
    for (member, database) in &databases {
        let role = if member.is_primary() {
            MemberRole::Primary
        } else {
            MemberRole::Replica
        };
        if let Err(error) = client.add_member(&activated, database, role, false).await {
            member.set_state(state, "failed").await?;
            return Err(error);
        }
        member.set_state(state, "syncing").await?;
    }
    Ok(activated)
}

/// Refuses to delete a database that a proxy still uses, so no membership is left behind.
pub async fn ensure_not_a_member(
    state: &State,
    database: &DatabaseRecord,
) -> Result<(), anyhow::Error> {
    if let Some(proxy) = ProxyMemberRecord::proxy_name_for_database(state, database.uuid).await? {
        return Err(DisplayError::new(format!(
            "this database is a member of the proxy {proxy}; remove it from the proxy before deleting it"
        ))
        .with_status(axum::http::StatusCode::CONFLICT)
        .into());
    }
    Ok(())
}

async fn require_member(
    state: &State,
    proxy: &ProxyRecord,
    database_uuid: uuid::Uuid,
) -> Result<(ProxyMemberRecord, Vec<ProxyMemberRecord>), anyhow::Error> {
    let members = ProxyMemberRecord::list_for_proxy(state, proxy.uuid).await?;
    let member = members
        .iter()
        .find(|member| member.database_uuid == database_uuid)
        .cloned()
        .ok_or_else(|| rule_error(ReplicaRuleError::NotAMember))?;
    Ok((member, members))
}

pub async fn remove_member(
    state: &State,
    server_uuid: uuid::Uuid,
    proxy_uuid: uuid::Uuid,
    database_uuid: uuid::Uuid,
) -> Result<(), anyhow::Error> {
    require_enabled(state).await?;
    let proxy = ProxyRecord::require_for_server(state, server_uuid, proxy_uuid).await?;
    let (member, members) = require_member(state, &proxy, database_uuid).await?;
    let role = if member.is_primary() {
        MemberRole::Primary
    } else {
        MemberRole::Replica
    };
    check_remove_member(role, members.len()).map_err(rule_error)?;
    let database = require_server_database(state, server_uuid, database_uuid).await?;
    if let Some(client) = proxy.mutation_client(state).await? {
        client.remove_member(&proxy, &database).await?;
    }
    member.delete(state).await
}

pub async fn set_primary(
    state: &State,
    server_uuid: uuid::Uuid,
    proxy_uuid: uuid::Uuid,
    database_uuid: uuid::Uuid,
) -> Result<(), anyhow::Error> {
    require_enabled(state).await?;
    let proxy = ProxyRecord::require_for_server(state, server_uuid, proxy_uuid).await?;
    let (member, _) = require_member(state, &proxy, database_uuid).await?;
    if member.is_primary() {
        return Ok(());
    }
    let database = require_server_database(state, server_uuid, database_uuid).await?;
    if let Some(client) = proxy.mutation_client(state).await? {
        client.set_primary(&proxy, &database).await?;
    }
    member.promote(state).await
}

#[cfg(test)]
mod tests {
    use super::proxy_node;

    #[test]
    fn names_are_trimmed_and_bounded() {
        assert_eq!(super::validate_name("  Main  ").unwrap(), "Main");
        assert!(super::validate_name("   ").is_err());
        assert!(super::validate_name(&"x".repeat(65)).is_err());
        assert!(super::validate_name("bad\nname").is_err());
    }

    #[test]
    fn no_node_is_chosen_without_databases_of_the_engine() {
        assert_eq!(
            proxy_node(&[], crate::domain::DatabaseProtocol::Postgres),
            None
        );
    }
}
