use com_tomaxikz_databaseseverywhere::{
    tether_certs::{generate_authority, issue_node},
    tether_model::{
        ForwardSpec, TETHER_PROTOCOLS, TetherSection, TopologyLink, TopologyNode, build_section,
        render_section, validate_forwards, validate_node_id,
    },
};
use serde::Deserialize;
use std::{collections::HashSet, net::SocketAddr};
use x509_parser::{oid_registry, pem::parse_x509_pem};

// The daemon's config schema for this section (dbev 1.1.0, src/app/config/tether.rs), copied so
// the test fails if the panel ever writes a key or shape the daemon would refuse.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct DaemonConfig {
    #[serde(default)]
    tether: DaemonTether,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct DaemonTether {
    enabled: bool,
    bind: String,
    node: String,
    ca: String,
    cert: String,
    key: String,
    peers: Vec<DaemonPeer>,
    forwards: Vec<DaemonForward>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct DaemonPeer {
    node: String,
    address: String,
    inbound: bool,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct DaemonForward {
    bind: String,
    node: String,
    protocol: String,
}

/// The daemon's `validate_tether`, step for step.
fn daemon_validate(tether: &DaemonTether) -> Result<(), String> {
    if !tether.enabled {
        return Ok(());
    }
    validate_node_id(&tether.node)?;
    for value in [&tether.ca, &tether.cert, &tether.key] {
        if value.trim().is_empty() {
            return Err("empty PEM path".into());
        }
    }
    tether
        .bind
        .parse::<SocketAddr>()
        .map_err(|_| "bind must be IP:port".to_string())?;
    let mut peers = HashSet::new();
    for peer in &tether.peers {
        validate_node_id(&peer.node)?;
        if peer.node == tether.node {
            return Err("peer equals this node".into());
        }
        if !peers.insert(peer.node.clone()) {
            return Err("peer listed twice".into());
        }
        let address: SocketAddr = peer
            .address
            .parse()
            .map_err(|_| "peer address must be IP:port".to_string())?;
        if address.ip().to_canonical().is_unspecified() || address.port() == 0 {
            return Err("peer address must be reachable".into());
        }
    }
    let mut binds = HashSet::new();
    for forward in &tether.forwards {
        let bind: SocketAddr = forward
            .bind
            .parse()
            .map_err(|_| "forward bind must be IP:port".to_string())?;
        if !binds.insert(bind) {
            return Err("forward bind repeated".into());
        }
        if !peers.contains(&forward.node) {
            return Err("forward to an unknown peer".into());
        }
        if !TETHER_PROTOCOLS.contains(&forward.protocol.as_str()) {
            return Err("unsupported protocol".into());
        }
    }
    Ok(())
}

fn node(id: &str, address: &str) -> TopologyNode {
    TopologyNode {
        key: uuid::Uuid::new_v4(),
        node_id: id.into(),
        address: address.into(),
        bind: "0.0.0.0:7100".into(),
        reserved_ports: vec![8090, 20020, 20024, 20026],
        enabled_engines: vec!["postgres".into(), "clickhouse".into()],
    }
}

fn forward(protocol: &str, port: u16, public: bool) -> ForwardSpec {
    ForwardSpec {
        protocol: protocol.into(),
        bind_ip: "0.0.0.0".parse().unwrap(),
        port,
        public,
    }
}

/// a -> b with two forwards, b -> a with none, c -> a with one.
fn topology() -> (Vec<TopologyNode>, Vec<TopologyLink>) {
    let nodes = vec![
        node("node-a", "10.0.0.1:7100"),
        node("node-b", "10.0.0.2:7100"),
        node("node-c", "[2001:db8::3]:7100"),
    ];
    let links = vec![
        TopologyLink {
            from: nodes[0].key,
            to: nodes[1].key,
            forwards: vec![
                forward("postgres", 15432, true),
                forward("clickhouse_http", 18123, false),
            ],
        },
        TopologyLink {
            from: nodes[1].key,
            to: nodes[0].key,
            forwards: vec![],
        },
        TopologyLink {
            from: nodes[2].key,
            to: nodes[0].key,
            forwards: vec![forward("postgres", 25432, false)],
        },
    ];
    (nodes, links)
}

#[test]
fn every_generated_block_parses_and_validates_as_the_daemon_would() {
    let (nodes, links) = topology();
    for node in &nodes {
        let section = build_section(node.key, &nodes, &links).expect("section builds");
        let yaml = render_section(&section).expect("renders");
        let parsed: DaemonConfig = serde_norway::from_str(&yaml).unwrap_or_else(|error| {
            panic!("daemon schema refused {}: {error}\n{yaml}", node.node_id)
        });
        daemon_validate(&parsed.tether).unwrap_or_else(|error| {
            panic!(
                "daemon validation refused {}: {error}\n{yaml}",
                node.node_id
            )
        });
        assert!(parsed.tether.enabled);
        assert_eq!(parsed.tether.node, node.node_id);

        #[derive(Deserialize)]
        struct Back {
            tether: TetherSection,
        }
        let back: Back = serde_norway::from_str(&yaml).expect("round-trips");
        assert_eq!(back.tether, section, "{}", node.node_id);
    }
}

#[test]
fn links_become_peer_entries_with_inbound_on_the_reached_node() {
    let (nodes, links) = topology();
    let peers = |index: usize| {
        build_section(nodes[index].key, &nodes, &links)
            .unwrap()
            .peers
            .into_iter()
            .map(|peer| (peer.node, peer.address, peer.inbound))
            .collect::<Vec<_>>()
    };
    // a reaches b and is reached by b and c: one shared entry for b, inbound on both.
    assert_eq!(
        peers(0),
        vec![
            ("node-b".into(), "10.0.0.2:7100".into(), true),
            ("node-c".into(), "[2001:db8::3]:7100".into(), true),
        ]
    );
    assert_eq!(
        peers(1),
        vec![("node-a".into(), "10.0.0.1:7100".into(), true)]
    );
    assert_eq!(
        peers(2),
        vec![("node-a".into(), "10.0.0.1:7100".into(), false)]
    );

    let a = build_section(nodes[0].key, &nodes, &links).unwrap();
    assert_eq!(a.forwards.len(), 2);
    assert!(a.forwards.iter().all(|forward| forward.node == "node-b"));
    assert!(
        build_section(nodes[1].key, &nodes, &links)
            .unwrap()
            .forwards
            .is_empty()
    );
}

#[test]
fn the_daemon_schema_rejects_unknown_keys() {
    let (nodes, links) = topology();
    let yaml = render_section(&build_section(nodes[0].key, &nodes, &links).unwrap()).unwrap();
    let with_extra = yaml.replacen("  enabled: true", "  enabled: true\n  bogus: 1", 1);
    assert!(serde_norway::from_str::<DaemonConfig>(&with_extra).is_err());
    assert!(serde_norway::from_str::<DaemonConfig>(&format!("{yaml}other: 1\n")).is_err());
}

#[test]
fn a_peer_without_a_reachable_address_cannot_be_rendered() {
    let (mut nodes, links) = topology();
    nodes[1].address = "0.0.0.0:7100".into();
    assert!(build_section(nodes[0].key, &nodes, &links).is_err());
    nodes[1].address = String::new();
    assert!(build_section(nodes[0].key, &nodes, &links).is_err());
}

#[test]
fn a_duplicate_forward_port_is_refused() {
    let (nodes, _) = topology();
    let (a, b) = (&nodes[0], &nodes[1]);
    assert!(
        validate_forwards(
            a,
            b,
            &[
                forward("postgres", 15432, false),
                forward("clickhouse", 15432, false)
            ],
            &[]
        )
        .is_err()
    );
    assert!(validate_forwards(a, b, &[forward("postgres", 15432, false)], &[15432]).is_err());
    assert!(validate_forwards(a, b, &[forward("postgres", 20020, false)], &[]).is_err());
    assert!(validate_forwards(a, b, &[forward("redis", 16379, false)], &[]).is_err());
    assert!(validate_forwards(a, b, &[forward("sqlite", 16000, false)], &[]).is_err());
    assert!(
        validate_forwards(
            a,
            b,
            &[
                forward("postgres", 15432, true),
                forward("clickhouse_http", 18123, false)
            ],
            &[25432]
        )
        .is_ok()
    );
}

#[test]
fn saved_forwards_are_checked_again_when_generating_yaml() {
    let (mut nodes, links) = topology();
    let source = nodes[0].key;
    nodes[0].reserved_ports.push(15432);
    assert!(
        build_section(source, &nodes, &links)
            .unwrap_err()
            .contains("port 15432")
    );

    nodes[0].reserved_ports.pop();
    nodes[1]
        .enabled_engines
        .retain(|engine| engine != "clickhouse");
    assert!(
        build_section(source, &nodes, &links)
            .unwrap_err()
            .contains("clickhouse_http")
    );
    assert!(build_section(nodes[1].key, &nodes, &links).is_ok());
}

#[test]
fn a_node_certificate_has_exactly_one_dns_name_equal_to_the_node_id() {
    let authority = generate_authority().expect("authority");
    let issued =
        issue_node(&authority.cert_pem, &authority.key_pem, "node-a").expect("node certificate");

    let (_, ca_pem) = parse_x509_pem(authority.cert_pem.as_bytes()).expect("CA PEM");
    let ca = ca_pem.parse_x509().expect("CA certificate");
    assert!(ca.is_ca());

    let (_, leaf_pem) = parse_x509_pem(issued.cert_pem.as_bytes()).expect("node PEM");
    let leaf = leaf_pem.parse_x509().expect("node certificate");
    assert!(!leaf.is_ca());
    assert_eq!(leaf.issuer(), ca.subject());

    // The daemon reads the SAN value by hand and accepts only SEQUENCE { [2] IA5String }.
    let san = leaf
        .get_extension_unique(&oid_registry::OID_X509_EXT_SUBJECT_ALT_NAME)
        .expect("one SAN extension")
        .expect("SAN present");
    let name = b"node-a";
    let mut expected = vec![0x30, (name.len() + 2) as u8, 0x82, name.len() as u8];
    expected.extend_from_slice(name);
    assert_eq!(san.value, expected.as_slice());

    // ECDSA on P-256, for both the node and the authority.
    for certificate in [&leaf, &ca] {
        let algorithm = &certificate.public_key().algorithm;
        assert_eq!(
            algorithm.algorithm,
            oid_registry::OID_KEY_TYPE_EC_PUBLIC_KEY
        );
        let curve = algorithm
            .parameters
            .as_ref()
            .and_then(|parameters| parameters.as_oid().ok())
            .expect("named curve");
        assert_eq!(curve, oid_registry::OID_EC_P256);
    }
    assert!(issued.key_pem.contains("PRIVATE KEY"));
}

#[test]
fn certificates_are_refused_for_invalid_node_ids() {
    let authority = generate_authority().expect("authority");
    for bad in ["Node-A", "node_a", "123", ""] {
        assert!(
            issue_node(&authority.cert_pem, &authority.key_pem, bad).is_err(),
            "{bad}"
        );
    }
}
