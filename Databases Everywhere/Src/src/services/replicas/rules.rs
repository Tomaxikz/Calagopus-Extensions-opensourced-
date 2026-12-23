//! Pure decisions for replica proxies, kept free of I/O so they can be tested directly.

use crate::domain::DatabaseProtocol;
use std::fmt::{self, Display};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ReplicaLimits {
    pub max_proxies_per_server: u32,
    pub max_members_per_proxy: u32,
    pub allow_wipe_on_add: bool,
    pub allow_cross_node_members: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MemberRole {
    Primary,
    Replica,
}

impl MemberRole {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Primary => "primary",
            Self::Replica => "replica",
        }
    }
}

/// What a database held when it was inspected just before the decision.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Contents {
    Empty,
    HasData,
}

#[derive(Debug, Clone, Copy)]
pub struct ProxyFacts {
    pub server_uuid: uuid::Uuid,
    pub node_uuid: uuid::Uuid,
    pub protocol: DatabaseProtocol,
    pub member_count: usize,
    pub has_primary: bool,
    /// The node cannot run proxies, so the proxy only exists in the panel.
    pub preview: bool,
}

#[derive(Debug, Clone, Copy)]
pub struct CandidateFacts {
    pub server_uuid: uuid::Uuid,
    pub node_uuid: uuid::Uuid,
    pub protocol: DatabaseProtocol,
    /// Whether the database already belongs to any proxy.
    pub already_member: bool,
    /// Whether an applied Tether link lets the proxy's node reach this database's node.
    pub linked: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AddPlan {
    pub role: MemberRole,
    pub wipe: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReplicaRuleError {
    Disabled,
    ProxyLimitReached(u32),
    NoDatabasesForEngine,
    MemberLimitReached(u32),
    DatabaseOfAnotherServer,
    EngineMismatch {
        proxy: DatabaseProtocol,
        database: DatabaseProtocol,
    },
    AlreadyMember,
    CrossNodeNotAllowed,
    CrossNodeNoLink,
    PreviewCannotWipe,
    PreviewNeedsEmpty,
    WipeRequired,
    WipeNotAllowed,
    NotAMember,
    PrimaryHasReplicas,
}

impl ReplicaRuleError {
    pub const fn status(&self) -> axum::http::StatusCode {
        use axum::http::StatusCode;
        match self {
            Self::Disabled | Self::WipeNotAllowed | Self::PreviewCannotWipe => {
                StatusCode::FORBIDDEN
            }
            Self::DatabaseOfAnotherServer | Self::NotAMember => StatusCode::NOT_FOUND,
            Self::NoDatabasesForEngine | Self::EngineMismatch { .. } => StatusCode::BAD_REQUEST,
            Self::ProxyLimitReached(_)
            | Self::MemberLimitReached(_)
            | Self::AlreadyMember
            | Self::CrossNodeNotAllowed
            | Self::CrossNodeNoLink
            | Self::PreviewNeedsEmpty
            | Self::WipeRequired
            | Self::PrimaryHasReplicas => StatusCode::CONFLICT,
        }
    }
}

impl Display for ReplicaRuleError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Disabled => formatter.write_str("replicas are turned off by the administrator"),
            Self::ProxyLimitReached(max) => {
                write!(
                    formatter,
                    "this server already has the maximum of {max} proxies"
                )
            }
            Self::NoDatabasesForEngine => {
                formatter.write_str("this server has no databases of the selected engine")
            }
            Self::MemberLimitReached(max) => {
                write!(
                    formatter,
                    "this proxy already has the maximum of {max} databases"
                )
            }
            Self::DatabaseOfAnotherServer => formatter.write_str("database not found"),
            Self::EngineMismatch { proxy, database } => write!(
                formatter,
                "a {} database cannot join a {} proxy",
                database.label(),
                proxy.label()
            ),
            Self::AlreadyMember => formatter.write_str("this database already belongs to a proxy"),
            Self::CrossNodeNotAllowed => {
                formatter.write_str("the database must be on the same node as the proxy")
            }
            Self::CrossNodeNoLink => formatter.write_str(
                "no applied node link lets the proxy's node reach this database's node for this engine",
            ),
            Self::PreviewCannotWipe => formatter.write_str(
                "this proxy is a preview because its node cannot run proxies yet, so it cannot wipe databases",
            ),
            Self::PreviewNeedsEmpty => formatter.write_str(
                "this database contains data; a preview proxy can only take empty databases as replicas",
            ),
            Self::WipeRequired => formatter.write_str(
                "this database contains data; confirm wiping it before it joins as a replica",
            ),
            Self::WipeNotAllowed => {
                formatter.write_str("the administrator allows only empty databases to join a proxy")
            }
            Self::NotAMember => formatter.write_str("the database is not a member of this proxy"),
            Self::PrimaryHasReplicas => formatter
                .write_str("make another member primary before removing the primary database"),
        }
    }
}

impl std::error::Error for ReplicaRuleError {}

pub fn check_create_proxy(
    enabled: bool,
    limits: &ReplicaLimits,
    existing_proxies: usize,
    server_has_engine: bool,
) -> Result<(), ReplicaRuleError> {
    if !enabled {
        return Err(ReplicaRuleError::Disabled);
    }
    if existing_proxies >= limits.max_proxies_per_server as usize {
        return Err(ReplicaRuleError::ProxyLimitReached(
            limits.max_proxies_per_server,
        ));
    }
    if !server_has_engine {
        return Err(ReplicaRuleError::NoDatabasesForEngine);
    }
    Ok(())
}

/// The checks that do not need the database's contents, shared by the candidate list and the add.
pub fn check_candidate(
    limits: &ReplicaLimits,
    proxy: &ProxyFacts,
    candidate: &CandidateFacts,
) -> Result<(), ReplicaRuleError> {
    if candidate.server_uuid != proxy.server_uuid {
        return Err(ReplicaRuleError::DatabaseOfAnotherServer);
    }
    if candidate.protocol != proxy.protocol {
        return Err(ReplicaRuleError::EngineMismatch {
            proxy: proxy.protocol,
            database: candidate.protocol,
        });
    }
    if candidate.already_member {
        return Err(ReplicaRuleError::AlreadyMember);
    }
    if proxy.member_count >= limits.max_members_per_proxy as usize {
        return Err(ReplicaRuleError::MemberLimitReached(
            limits.max_members_per_proxy,
        ));
    }
    if candidate.node_uuid != proxy.node_uuid {
        if !limits.allow_cross_node_members {
            return Err(ReplicaRuleError::CrossNodeNotAllowed);
        }
        if !candidate.linked {
            return Err(ReplicaRuleError::CrossNodeNoLink);
        }
    }
    Ok(())
}

/// `contents` must come from inspecting the database during this request, never from the client.
/// The first member becomes the primary and keeps its data, because it is the data the replicas
/// follow; every later member is a replica that has to start empty.
pub fn plan_add_member(
    enabled: bool,
    limits: &ReplicaLimits,
    proxy: &ProxyFacts,
    candidate: &CandidateFacts,
    contents: Contents,
    wipe_requested: bool,
) -> Result<AddPlan, ReplicaRuleError> {
    if !enabled {
        return Err(ReplicaRuleError::Disabled);
    }
    check_candidate(limits, proxy, candidate)?;
    // A preview proxy has nothing on the node that could wipe or copy data, so it never claims to.
    if proxy.preview && wipe_requested {
        return Err(ReplicaRuleError::PreviewCannotWipe);
    }
    if !proxy.has_primary {
        return Ok(AddPlan {
            role: MemberRole::Primary,
            wipe: false,
        });
    }
    match contents {
        Contents::Empty => Ok(AddPlan {
            role: MemberRole::Replica,
            wipe: false,
        }),
        Contents::HasData if proxy.preview => Err(ReplicaRuleError::PreviewNeedsEmpty),
        Contents::HasData if !limits.allow_wipe_on_add => Err(ReplicaRuleError::WipeNotAllowed),
        Contents::HasData if !wipe_requested => Err(ReplicaRuleError::WipeRequired),
        Contents::HasData => Ok(AddPlan {
            role: MemberRole::Replica,
            wipe: true,
        }),
    }
}

pub fn check_remove_member(role: MemberRole, member_count: usize) -> Result<(), ReplicaRuleError> {
    if role == MemberRole::Primary && member_count > 1 {
        return Err(ReplicaRuleError::PrimaryHasReplicas);
    }
    Ok(())
}
