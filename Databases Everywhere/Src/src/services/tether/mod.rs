pub mod certs;
pub mod model;

use self::model::{
    CA_PATH, CERT_PATH, DEFAULT_BIND, ForwardSpec, KEY_PATH, TETHER_PROTOCOLS, TopologyLink,
    TopologyNode, build_section, default_address, derive_node_id, protocol_engine, render_section,
    validate_bind, validate_forwards, validate_node_id, validate_peer_address,
};
use crate::{
    dbev::DbevCapabilities,
    domain::DatabaseProtocol,
    persistence::{NodeRecord, TetherAuthority, TetherLinks, TetherNodeRecord},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use shared::{State, response::DisplayError};
use sqlx::PgConnection;
use std::{
    collections::{BTreeMap, HashSet},
    net::IpAddr,
};
use utoipa::ToSchema;

fn bad_request(message: impl Into<String>) -> anyhow::Error {
    DisplayError::new(message.into())
        .with_status(axum::http::StatusCode::BAD_REQUEST)
        .into()
}

fn not_found(message: &'static str) -> anyhow::Error {
    DisplayError::new(message)
        .with_status(axum::http::StatusCode::NOT_FOUND)
        .into()
}

/// Engines whose gateway is enabled in the node's configuration.
fn enabled_engines(node: &NodeRecord) -> Vec<String> {
    DatabaseProtocol::ALL
        .iter()
        .filter(|protocol| {
            node.configuration
                .pointer(&format!("/{}/enabled", protocol.as_str()))
                .and_then(serde_json::Value::as_bool)
                == Some(true)
        })
        .map(|protocol| protocol.as_str().to_owned())
        .collect()
}

fn api_bind_port(configuration: &Value, api_url: &str) -> Option<u16> {
    configuration
        .pointer("/api/port")
        .and_then(Value::as_u64)
        .and_then(|port| u16::try_from(port).ok())
        .filter(|port| *port > 0)
        .or_else(|| url::Url::parse(api_url).ok()?.port_or_known_default())
}

/// TCP ports reserved for gateways and the daemon's API bind.
fn reserved_ports(node: &NodeRecord) -> Vec<u16> {
    let mut ports: Vec<u16> = DatabaseProtocol::ALL
        .iter()
        .map(|protocol| node.gateway_port(*protocol))
        .collect();
    ports.push(node.clickhouse_http_port());
    if let Some(port) = api_bind_port(&node.configuration, &node.api_url) {
        ports.push(port);
    }
    ports.sort_unstable();
    ports.dedup();
    ports
}

fn daemon_tether_matches(system: Option<&Value>, node_id: &str) -> bool {
    let report = system.and_then(|system| system.get("tether"));
    let enabled = report
        .and_then(|report| report.get("enabled"))
        .and_then(Value::as_bool);
    let reported_id = report
        .and_then(|report| report.get("node"))
        .and_then(Value::as_str);
    enabled != Some(false) && reported_id.is_none_or(|id| id == node_id)
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct AuthorityView {
    pub cert_pem: String,
    pub created: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct TetherNodeView {
    pub uuid: uuid::Uuid,
    pub name: String,
    pub public_host: String,
    pub node_id: String,
    /// False while the id is only a suggestion that has not been saved.
    pub configured: bool,
    pub address: String,
    pub bind: String,
    pub pending_apply: bool,
    pub applied_at: Option<chrono::DateTime<chrono::Utc>>,
    pub bundle_issued_at: Option<chrono::DateTime<chrono::Utc>>,
    pub protocols: Vec<String>,
    pub reserved_ports: Vec<u16>,
    /// The node's own report, only when its daemon includes a `tether` object.
    #[schema(value_type = Option<serde_json::Value>)]
    pub live: Option<serde_json::Value>,
    pub supports_proxies: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct ForwardView {
    pub protocol: String,
    pub bind_ip: String,
    pub port: u16,
    pub public: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct LinkView {
    pub from: uuid::Uuid,
    pub to: uuid::Uuid,
    pub forwards: Vec<ForwardView>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct TetherOverview {
    pub authority: Option<AuthorityView>,
    pub nodes: Vec<TetherNodeView>,
    pub links: Vec<LinkView>,
    pub protocols: Vec<String>,
}

struct Snapshot {
    nodes: Vec<NodeRecord>,
    tether: BTreeMap<uuid::Uuid, TetherNodeRecord>,
    links: Vec<LinkView>,
}

async fn snapshot(state: &State) -> Result<Snapshot, anyhow::Error> {
    let nodes = NodeRecord::all(state).await?;
    let tether = TetherNodeRecord::list(state)
        .await?
        .into_iter()
        .map(|record| (record.dbev_node_uuid, record))
        .collect();
    let forwards = TetherLinks::forwards(state).await?;
    let links = TetherLinks::list(state)
        .await?
        .into_iter()
        .map(|(from, to)| LinkView {
            from,
            to,
            forwards: forwards
                .iter()
                .filter(|forward| forward.from_node == from && forward.to_node == to)
                .map(|forward| ForwardView {
                    protocol: forward.protocol.clone(),
                    bind_ip: forward.bind_ip.clone(),
                    port: u16::try_from(forward.bind_port).unwrap_or(0),
                    public: forward.public,
                })
                .collect(),
        })
        .collect();
    Ok(Snapshot {
        nodes,
        tether,
        links,
    })
}

impl Snapshot {
    fn node_views(&self) -> Vec<TetherNodeView> {
        let mut taken: HashSet<String> = self
            .tether
            .values()
            .map(|record| record.node_id.clone())
            .collect();
        self.nodes
            .iter()
            .map(|node| {
                let record = self.tether.get(&node.uuid);
                let enabled_engines = enabled_engines(node);
                let node_id = match record {
                    Some(record) => record.node_id.clone(),
                    None => {
                        let derived = derive_node_id(&node.name, &taken);
                        taken.insert(derived.clone());
                        derived
                    }
                };
                TetherNodeView {
                    uuid: node.uuid,
                    name: node.name.clone(),
                    public_host: node.public_host.clone(),
                    node_id,
                    configured: record.is_some(),
                    address: record
                        .map(|record| record.address.clone())
                        .unwrap_or_else(|| default_address(&node.api_url)),
                    bind: record
                        .map(|record| record.bind.clone())
                        .unwrap_or_else(|| DEFAULT_BIND.to_owned()),
                    pending_apply: record.is_none_or(|record| record.pending_apply),
                    applied_at: record.and_then(|record| record.applied_at),
                    bundle_issued_at: record.and_then(|record| record.bundle_issued_at),
                    protocols: TETHER_PROTOCOLS
                        .iter()
                        .filter(|protocol| {
                            protocol_engine(protocol).is_some_and(|engine| {
                                enabled_engines.iter().any(|enabled| enabled == engine)
                            })
                        })
                        .map(|protocol| (*protocol).to_owned())
                        .collect(),
                    reserved_ports: reserved_ports(node),
                    live: node
                        .cached_system
                        .as_ref()
                        .and_then(|system| system.get("tether"))
                        .filter(|value| value.is_object())
                        .cloned(),
                    supports_proxies: node
                        .cached_system
                        .as_ref()
                        .and_then(DbevCapabilities::replica_proxy_support)
                        == Some(true),
                }
            })
            .collect()
    }

    fn topology_node(&self, view: &TetherNodeView) -> TopologyNode {
        let record = self.nodes.iter().find(|node| node.uuid == view.uuid);
        TopologyNode {
            key: view.uuid,
            node_id: view.node_id.clone(),
            address: view.address.clone(),
            bind: view.bind.clone(),
            reserved_ports: view.reserved_ports.clone(),
            enabled_engines: record.map(enabled_engines).unwrap_or_default(),
        }
    }

    fn topology(&self) -> (Vec<TopologyNode>, Vec<TopologyLink>) {
        let nodes = self
            .node_views()
            .iter()
            .map(|view| self.topology_node(view))
            .collect();
        let links = self
            .links
            .iter()
            .map(|link| TopologyLink {
                from: link.from,
                to: link.to,
                forwards: link
                    .forwards
                    .iter()
                    .filter_map(|forward| {
                        Some(ForwardSpec {
                            protocol: forward.protocol.clone(),
                            bind_ip: forward.bind_ip.parse().ok()?,
                            port: forward.port,
                            public: forward.public,
                        })
                    })
                    .collect(),
            })
            .collect();
        (nodes, links)
    }

    fn require_view(&self, node: uuid::Uuid) -> Result<TetherNodeView, anyhow::Error> {
        self.node_views()
            .into_iter()
            .find(|view| view.uuid == node)
            .ok_or_else(|| not_found("node not found"))
    }

    fn neighbours(&self, node: uuid::Uuid) -> Vec<uuid::Uuid> {
        self.links
            .iter()
            .filter_map(|link| {
                if link.from == node {
                    Some(link.to)
                } else if link.to == node {
                    Some(link.from)
                } else {
                    None
                }
            })
            .collect()
    }

    fn applied_node(&self, node: uuid::Uuid) -> Option<&NodeRecord> {
        let identity = self.tether.get(&node)?;
        let node = self.nodes.iter().find(|candidate| candidate.uuid == node)?;
        (!identity.pending_apply
            && daemon_tether_matches(node.cached_system.as_ref(), &identity.node_id))
        .then_some(node)
    }
}

pub async fn overview(state: &State) -> Result<TetherOverview, anyhow::Error> {
    let snapshot = snapshot(state).await?;
    Ok(TetherOverview {
        authority: TetherAuthority::get(state)
            .await?
            .map(|authority| AuthorityView {
                cert_pem: authority.cert_pem,
                created: authority.created,
            }),
        nodes: snapshot.node_views(),
        links: snapshot.links.clone(),
        protocols: TETHER_PROTOCOLS
            .iter()
            .map(|value| (*value).to_owned())
            .collect(),
    })
}

pub async fn create_authority(state: &State) -> Result<AuthorityView, anyhow::Error> {
    let generated = certs::generate_authority()?;
    let authority = TetherAuthority::create(state, &generated.cert_pem, &generated.key_pem).await?;
    Ok(AuthorityView {
        cert_pem: authority.cert_pem,
        created: authority.created,
    })
}

#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct NodeIdentityInput {
    pub node_id: String,
    pub address: String,
    pub bind: String,
}

/// Saves a node's identity. Its neighbours' blocks name it, so they need re-applying too.
pub async fn update_node(
    state: &State,
    node: uuid::Uuid,
    input: NodeIdentityInput,
) -> Result<(), anyhow::Error> {
    let snapshot = snapshot(state).await?;
    snapshot.require_view(node)?;
    let node_id = input.node_id.trim();
    validate_node_id(node_id).map_err(bad_request)?;
    let address = input.address.trim();
    if !address.is_empty() {
        validate_peer_address(address).map_err(bad_request)?;
    }
    let bind = input.bind.trim();
    validate_bind(bind).map_err(bad_request)?;

    let mut affected = snapshot.neighbours(node);
    affected.push(node);
    let mut transaction = state.database.write().begin().await?;
    TetherNodeRecord::mark_pending(&mut transaction, Some(&affected)).await?;
    TetherNodeRecord::upsert(&mut transaction, node, node_id, address, bind, true).await?;
    transaction.commit().await?;
    Ok(())
}

async fn ensure_configured(
    connection: &mut PgConnection,
    node: &TetherNodeView,
) -> Result<(), anyhow::Error> {
    if node.configured {
        return Ok(());
    }
    TetherNodeRecord::upsert(
        connection,
        node.uuid,
        &node.node_id,
        &node.address,
        &node.bind,
        false,
    )
    .await
}

pub async fn add_link(
    state: &State,
    from: uuid::Uuid,
    to: uuid::Uuid,
) -> Result<(), anyhow::Error> {
    if from == to {
        return Err(bad_request("a node cannot link to itself"));
    }
    let snapshot = snapshot(state).await?;
    let mut nodes = [snapshot.require_view(from)?, snapshot.require_view(to)?];
    nodes.sort_by_key(|node| node.uuid);

    let mut transaction = state.database.write().begin().await?;
    for node in &nodes {
        ensure_configured(&mut transaction, node).await?;
    }
    TetherLinks::insert(&mut transaction, from, to).await?;
    TetherNodeRecord::mark_pending(&mut transaction, Some(&[from, to])).await?;
    transaction.commit().await?;
    Ok(())
}

pub async fn remove_link(
    state: &State,
    from: uuid::Uuid,
    to: uuid::Uuid,
) -> Result<(), anyhow::Error> {
    if !TetherLinks::delete(state, from, to).await? {
        return Err(not_found("link not found"));
    }
    Ok(())
}

#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ForwardInput {
    pub protocol: String,
    #[serde(default = "default_forward_ip")]
    pub bind_ip: String,
    pub port: u16,
    #[serde(default)]
    pub public: bool,
}

fn default_forward_ip() -> String {
    "0.0.0.0".into()
}

/// Replaces the forwards of the link `from -> to`. Only `from` serves them, so only its block
/// changes.
pub async fn set_forwards(
    state: &State,
    from: uuid::Uuid,
    to: uuid::Uuid,
    input: Vec<ForwardInput>,
) -> Result<(), anyhow::Error> {
    let snapshot = snapshot(state).await?;
    if !snapshot
        .links
        .iter()
        .any(|link| link.from == from && link.to == to)
    {
        return Err(not_found("link not found"));
    }
    let forwards = input
        .into_iter()
        .map(|forward| {
            let bind_ip: IpAddr =
                forward.bind_ip.trim().parse().map_err(|_| {
                    bad_request(format!("{:?} is not an IP address", forward.bind_ip))
                })?;
            Ok(ForwardSpec {
                protocol: forward.protocol,
                bind_ip,
                port: forward.port,
                public: forward.public,
            })
        })
        .collect::<Result<Vec<_>, anyhow::Error>>()?;
    let from_view = snapshot.require_view(from)?;
    let to_view = snapshot.require_view(to)?;
    let other_ports: Vec<u16> = snapshot
        .links
        .iter()
        .filter(|link| link.from == from && link.to != to)
        .flat_map(|link| link.forwards.iter().map(|forward| forward.port))
        .collect();
    validate_forwards(
        &snapshot.topology_node(&from_view),
        &snapshot.topology_node(&to_view),
        &forwards,
        &other_ports,
    )
    .map_err(bad_request)?;
    if !TetherLinks::replace_forwards(state, from, to, &forwards).await? {
        return Err(not_found("link not found"));
    }
    Ok(())
}

pub async fn node_yaml(state: &State, node: uuid::Uuid) -> Result<String, anyhow::Error> {
    let snapshot = snapshot(state).await?;
    snapshot.require_view(node)?;
    let (nodes, links) = snapshot.topology();
    let section = build_section(node, &nodes, &links).map_err(bad_request)?;
    render_section(&section).map_err(anyhow::Error::msg)
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct NodeBundle {
    pub node_id: String,
    pub ca_pem: String,
    pub cert_pem: String,
    pub key_pem: String,
    pub yaml: String,
    pub ca_path: String,
    pub cert_path: String,
    pub key_path: String,
}

/// Issues a new certificate and key for the node. The key is returned here and nowhere else.
pub async fn issue_bundle(state: &State, node: uuid::Uuid) -> Result<NodeBundle, anyhow::Error> {
    let snapshot = snapshot(state).await?;
    let view = snapshot.require_view(node)?;
    let (nodes, links) = snapshot.topology();
    let section = build_section(node, &nodes, &links).map_err(bad_request)?;
    let yaml = render_section(&section).map_err(anyhow::Error::msg)?;
    let (authority_cert, authority_key) = TetherAuthority::signing_material(state).await?;
    let issued = certs::issue_node(&authority_cert, &authority_key, &view.node_id)?;

    let mut transaction = state.database.write().begin().await?;
    ensure_configured(&mut transaction, &view).await?;
    TetherNodeRecord::mark_bundle_issued(
        &mut transaction,
        node,
        &view.node_id,
        &view.address,
        &view.bind,
    )
    .await?;
    transaction.commit().await?;
    Ok(NodeBundle {
        node_id: view.node_id,
        ca_pem: authority_cert,
        cert_pem: issued.cert_pem,
        key_pem: issued.key_pem,
        yaml,
        ca_path: CA_PATH.into(),
        cert_path: CERT_PATH.into(),
        key_path: KEY_PATH.into(),
    })
}

pub async fn mark_applied(state: &State, node: uuid::Uuid) -> Result<(), anyhow::Error> {
    if !TetherNodeRecord::mark_applied(state, node).await? {
        return Err(not_found("this node has no Tether identity yet"));
    }
    Ok(())
}

/// Whether `from` has an applied link to `to` that forwards one of `protocols`. Both nodes must
/// have been marked applied after their last change and report matching Tether settings when available.
pub async fn confirmed_link(
    state: &State,
    from: uuid::Uuid,
    to: uuid::Uuid,
    protocols: &[&str],
) -> Result<bool, anyhow::Error> {
    let snapshot = snapshot(state).await?;
    Ok(snapshot.applied_node(from).is_some()
        && snapshot.applied_node(to).is_some()
        && snapshot.links.iter().any(|link| {
            link.from == from
                && link.to == to
                && link
                    .forwards
                    .iter()
                    .any(|forward| protocols.contains(&forward.protocol.as_str()))
        }))
}

/// The forward protocols that reach a database engine's gateway.
pub fn engine_protocols(engine: DatabaseProtocol) -> Vec<&'static str> {
    TETHER_PROTOCOLS
        .iter()
        .copied()
        .filter(|protocol| protocol_engine(protocol) == Some(engine.as_str()))
        .collect()
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ViaRoute {
    pub entry_node: String,
    pub host: String,
    pub port: u16,
    pub protocol: String,
}

/// Public forwards that reach `node`'s gateway for `engine`, through applied links only.
pub async fn public_routes(
    state: &State,
    node: uuid::Uuid,
    engine: DatabaseProtocol,
) -> Result<Vec<ViaRoute>, anyhow::Error> {
    let snapshot = snapshot(state).await?;
    if snapshot.applied_node(node).is_none() {
        return Ok(Vec::new());
    }
    let protocols = engine_protocols(engine);
    let mut routes = Vec::new();
    for link in snapshot.links.iter().filter(|link| link.to == node) {
        let Some(entry) = snapshot.applied_node(link.from) else {
            continue;
        };
        for forward in link
            .forwards
            .iter()
            .filter(|forward| forward.public && protocols.contains(&forward.protocol.as_str()))
        {
            routes.push(ViaRoute {
                entry_node: entry.name.clone(),
                host: entry.public_host.clone(),
                port: forward.port,
                protocol: forward.protocol.clone(),
            });
        }
    }
    Ok(routes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reserves_the_daemon_api_bind_instead_of_the_public_origin() {
        let api_url = "https://node.example.org:443";
        assert_eq!(
            api_bind_port(&json!({"api": {"port": 8090}}), api_url),
            Some(8090)
        );
        assert_eq!(api_bind_port(&json!({}), api_url), Some(443));
        assert_eq!(
            api_bind_port(&json!({"api": {"port": 0}}), api_url),
            Some(443)
        );
    }

    #[test]
    fn daemon_reports_can_rule_out_an_applied_link() {
        for system in [
            None,
            Some(json!({})),
            Some(json!({"tether": {"enabled": true}})),
            Some(json!({"tether": {"enabled": true, "node": "node-a"}})),
        ] {
            assert!(daemon_tether_matches(system.as_ref(), "node-a"));
        }

        for system in [
            json!({"tether": {"enabled": false}}),
            json!({"tether": {"enabled": true, "node": "node-b"}}),
        ] {
            assert!(!daemon_tether_matches(Some(&system), "node-a"));
        }
    }
}
