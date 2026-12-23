//! Pure rules for Tether, the daemon's node-to-node links. Everything here mirrors dbev 1.1.0
//! (`src/app/config/tether.rs` and `src/app/config/validate/tether.rs`) so a block the panel
//! renders is one the daemon accepts.

use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    net::{IpAddr, SocketAddr},
};

/// Protocol names a forward may carry, exactly as the daemon lists them.
pub const TETHER_PROTOCOLS: [&str; 9] = [
    "postgres",
    "redis",
    "valkey",
    "mariadb",
    "mysql",
    "mongodb",
    "clickhouse",
    "clickhouse_http",
    "qdrant",
];

pub const DEFAULT_BIND: &str = "0.0.0.0:7100";
pub const DEFAULT_PORT: u16 = 7100;
pub const MAX_NODE_ID_LEN: usize = 63;

/// Where the daemon reads its PEM files. dbev keeps its configuration in this directory.
pub const CA_PATH: &str = "/etc/databases-everywhere/tether/ca.pem";
pub const CERT_PATH: &str = "/etc/databases-everywhere/tether/node.pem";
pub const KEY_PATH: &str = "/etc/databases-everywhere/tether/node-key.pem";

/// The gateway engine a forward protocol reaches; `clickhouse_http` is ClickHouse's HTTP port.
pub fn protocol_engine(protocol: &str) -> Option<&'static str> {
    Some(match protocol {
        "postgres" => "postgres",
        "redis" => "redis",
        "valkey" => "valkey",
        "mariadb" => "mariadb",
        "mysql" => "mysql",
        "mongodb" => "mongodb",
        "clickhouse" | "clickhouse_http" => "clickhouse",
        "qdrant" => "qdrant",
        _ => return None,
    })
}

/// Same checks as the daemon's `NodeId`: a lowercase DNS label a certificate can carry.
pub fn validate_node_id(value: &str) -> Result<(), String> {
    if value.is_empty() {
        return Err("a node id cannot be empty".into());
    }
    if value.len() > MAX_NODE_ID_LEN {
        return Err(format!(
            "a node id can have at most {MAX_NODE_ID_LEN} characters"
        ));
    }
    if value.starts_with('-')
        || value.ends_with('-')
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
    {
        return Err("a node id may only use lowercase letters, digits and inner hyphens".into());
    }
    if rustls_pki_types::DnsName::try_from(value).is_err() {
        return Err("a node id must be a valid DNS name, not a number".into());
    }
    Ok(())
}

/// A valid, unused id made from the node's display name.
pub fn derive_node_id(name: &str, taken: &HashSet<String>) -> String {
    let mut base = String::new();
    for character in name.to_lowercase().chars() {
        if character.is_ascii_lowercase() || character.is_ascii_digit() {
            base.push(character);
        } else if !base.ends_with('-') {
            base.push('-');
        }
    }
    let mut base = base.trim_matches('-').to_owned();
    base.truncate(MAX_NODE_ID_LEN - 4);
    let mut base = base.trim_end_matches('-').to_owned();
    if validate_node_id(&base).is_err() {
        base = format!("node-{base}").trim_end_matches('-').to_owned();
    }
    if validate_node_id(&base).is_err() {
        base = "node".into();
    }
    if !taken.contains(&base) {
        return base;
    }
    (2..)
        .map(|suffix| format!("{base}-{suffix}"))
        .find(|candidate| !taken.contains(candidate))
        .unwrap_or(base)
}

/// The address peers dial: a concrete IP and a non-zero port.
pub fn validate_peer_address(value: &str) -> Result<SocketAddr, String> {
    let address: SocketAddr = value
        .parse()
        .map_err(|_| format!("{value:?} must be IP:port, for example 10.0.0.2:7100"))?;
    if address.ip().to_canonical().is_unspecified() || address.port() == 0 {
        return Err(format!(
            "{address} must name a reachable IP and a non-zero port"
        ));
    }
    Ok(address)
}

/// The UDP address the node listens on. `0.0.0.0` is fine here, unlike a peer address.
pub fn validate_bind(value: &str) -> Result<SocketAddr, String> {
    value
        .parse()
        .map_err(|_| format!("{value:?} must be IP:port, for example 0.0.0.0:7100"))
}

/// The default peer address: the host of the daemon API URL when it is an IP.
pub fn default_address(api_url: &str) -> String {
    url::Url::parse(api_url)
        .ok()
        .and_then(|url| match url.host() {
            Some(url::Host::Ipv4(ip)) => Some(SocketAddr::new(IpAddr::V4(ip), DEFAULT_PORT)),
            Some(url::Host::Ipv6(ip)) => Some(SocketAddr::new(IpAddr::V6(ip), DEFAULT_PORT)),
            _ => None,
        })
        .filter(|address| !address.ip().to_canonical().is_unspecified())
        .map(|address| address.to_string())
        .unwrap_or_default()
}

#[derive(Debug, Clone)]
pub struct TopologyNode {
    pub key: uuid::Uuid,
    pub node_id: String,
    pub address: String,
    pub bind: String,
    /// TCP ports the node already listens on (gateways and API), which a forward cannot take.
    pub reserved_ports: Vec<u16>,
    /// Engines whose gateway is enabled on the node.
    pub enabled_engines: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ForwardSpec {
    pub protocol: String,
    pub bind_ip: IpAddr,
    pub port: u16,
    pub public: bool,
}

impl ForwardSpec {
    pub fn bind(&self) -> SocketAddr {
        SocketAddr::new(self.bind_ip, self.port)
    }
}

#[derive(Debug, Clone)]
pub struct TopologyLink {
    pub from: uuid::Uuid,
    pub to: uuid::Uuid,
    pub forwards: Vec<ForwardSpec>,
}

/// Checks the forwards of the link `from -> to`. `other_ports` are the ports already used by
/// forwards of `from`'s other links.
pub fn validate_forwards(
    from: &TopologyNode,
    to: &TopologyNode,
    forwards: &[ForwardSpec],
    other_ports: &[u16],
) -> Result<(), String> {
    let mut ports = HashSet::new();
    let mut protocols = HashSet::new();
    for forward in forwards {
        let Some(engine) = protocol_engine(&forward.protocol) else {
            return Err(format!(
                "{:?} is not a protocol Tether can forward",
                forward.protocol
            ));
        };
        if !protocols.insert(forward.protocol.as_str()) {
            return Err(format!(
                "{} is forwarded twice on this link",
                forward.protocol
            ));
        }
        if !to.enabled_engines.iter().any(|enabled| enabled == engine) {
            return Err(format!(
                "{} is not enabled on {}",
                forward.protocol, to.node_id
            ));
        }
        if forward.port == 0 {
            return Err(format!("{} needs a port", forward.protocol));
        }
        if !ports.insert(forward.port) || other_ports.contains(&forward.port) {
            return Err(format!(
                "port {} is already used by another forward on {}",
                forward.port, from.node_id
            ));
        }
        if from.reserved_ports.contains(&forward.port) {
            return Err(format!(
                "port {} is already used by a gateway or the API on {}",
                forward.port, from.node_id
            ));
        }
    }
    Ok(())
}

/// The `tether:` section of a dbev config file, field for field.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct TetherSection {
    pub enabled: bool,
    pub bind: String,
    pub node: String,
    pub ca: String,
    pub cert: String,
    pub key: String,
    pub peers: Vec<TetherPeer>,
    pub forwards: Vec<TetherForward>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct TetherPeer {
    pub node: String,
    pub address: String,
    pub inbound: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct TetherForward {
    pub bind: String,
    pub node: String,
    pub protocol: String,
}

#[derive(Serialize)]
struct TetherDocument<'a> {
    tether: &'a TetherSection,
}

/// Builds `node`'s section from the whole topology. A link `A -> B` gives A a peer entry for B
/// and gives B a peer entry for A with `inbound: true`; links both ways share one entry.
pub fn build_section(
    node: uuid::Uuid,
    nodes: &[TopologyNode],
    links: &[TopologyLink],
) -> Result<TetherSection, String> {
    let by_key: BTreeMap<uuid::Uuid, &TopologyNode> =
        nodes.iter().map(|node| (node.key, node)).collect();
    let this = by_key
        .get(&node)
        .ok_or_else(|| "this node has no Tether identity yet".to_string())?;
    validate_node_id(&this.node_id)?;
    validate_bind(&this.bind)?;

    let mut peers: BTreeMap<String, TetherPeer> = BTreeMap::new();
    let mut forwards = Vec::new();
    let mut used_ports = Vec::new();
    for link in links {
        let (other, inbound) = if link.from == node {
            (link.to, false)
        } else if link.to == node {
            (link.from, true)
        } else {
            continue;
        };
        let peer = by_key
            .get(&other)
            .ok_or_else(|| "a link points at a node that no longer exists".to_string())?;
        validate_node_id(&peer.node_id)?;
        let address = validate_peer_address(&peer.address)
            .map_err(|error| format!("{}: {error}", peer.node_id))?;
        let entry = peers
            .entry(peer.node_id.clone())
            .or_insert_with(|| TetherPeer {
                node: peer.node_id.clone(),
                address: address.to_string(),
                inbound: false,
            });
        entry.inbound |= inbound;
        if link.from == node {
            validate_forwards(this, peer, &link.forwards, &used_ports)?;
            for forward in &link.forwards {
                used_ports.push(forward.port);
                forwards.push(TetherForward {
                    bind: forward.bind().to_string(),
                    node: peer.node_id.clone(),
                    protocol: forward.protocol.clone(),
                });
            }
        }
    }
    forwards.sort_by(|left, right| left.bind.cmp(&right.bind));

    Ok(TetherSection {
        enabled: true,
        bind: this.bind.clone(),
        node: this.node_id.clone(),
        ca: CA_PATH.into(),
        cert: CERT_PATH.into(),
        key: KEY_PATH.into(),
        peers: peers.into_values().collect(),
        forwards,
    })
}

pub fn render_section(section: &TetherSection) -> Result<String, String> {
    serde_norway::to_string(&TetherDocument { tether: section }).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn node_ids_follow_the_daemon_rules() {
        for good in ["node-a", "eu1", "a", &"a".repeat(63)] {
            assert!(validate_node_id(good).is_ok(), "{good}");
        }
        for bad in ["", "Node", "-a", "a-", "a_b", "a.b", "123", &"a".repeat(64)] {
            assert!(validate_node_id(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn derived_ids_are_valid_and_unique() {
        let mut taken = HashSet::new();
        for name in [
            "EU Node #1",
            "eu node 1",
            "1234",
            "---",
            "Ünïcode Box",
            &"x".repeat(80),
        ] {
            let id = derive_node_id(name, &taken);
            assert!(validate_node_id(&id).is_ok(), "{name} -> {id}");
            assert!(taken.insert(id.clone()), "{name} -> {id} repeated");
        }
    }

    #[test]
    fn peer_addresses_must_be_reachable() {
        assert!(validate_peer_address("10.0.0.2:7100").is_ok());
        assert!(validate_peer_address("[2001:db8::1]:7100").is_ok());
        for bad in [
            "0.0.0.0:7100",
            "[::]:7100",
            "10.0.0.2:0",
            "node-b:7100",
            "10.0.0.2",
        ] {
            assert!(validate_peer_address(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn default_address_uses_an_ip_api_host_only() {
        assert_eq!(
            default_address("http://192.168.1.10:8090"),
            "192.168.1.10:7100"
        );
        assert_eq!(default_address("https://db.example.com:8090"), "");
        assert_eq!(default_address("http://0.0.0.0:8090"), "");
        assert_eq!(default_address("http://[::ffff:0.0.0.0]:8090"), "");
    }
}
