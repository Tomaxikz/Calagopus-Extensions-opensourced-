use crate::{
    models::{
        profiles::{self, ProfileRow},
        types::{AuthMethod, ConnectionInput, Protocol},
    },
    services::validation,
};
use axum::http::StatusCode;
use shared::{State, response::ApiResponse};
use std::{net::IpAddr, time::Duration};
use uuid::Uuid;

#[derive(Clone)]
pub struct Resolved {
    pub protocol: Protocol,
    pub auth: AuthMethod,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: Option<String>,
    pub ssh_key: Option<String>,
    pub passphrase: Option<String>,
    pub fingerprint: Option<String>,
}

pub fn bad(message: impl AsRef<str>) -> ApiResponse {
    ApiResponse::error(message).with_status(StatusCode::BAD_REQUEST)
}

pub fn not_found(message: &str) -> ApiResponse {
    ApiResponse::error(message).with_status(StatusCode::NOT_FOUND)
}

fn non_empty(value: Option<String>) -> Option<String> {
    value.filter(|value| !value.is_empty())
}

fn check_secret(value: &Option<String>, max: usize, label: &str) -> Result<(), ApiResponse> {
    match value {
        Some(value) if value.len() > max || value.contains('\0') => Err(bad(format!(
            "{label} is too long or contains invalid characters"
        ))),
        _ => Ok(()),
    }
}

struct Base {
    protocol: Protocol,
    auth: AuthMethod,
    host: String,
    port: i64,
    username: String,
    fingerprint: Option<String>,
}

fn base_from_profile(row: &ProfileRow) -> Result<Base, ApiResponse> {
    Ok(Base {
        protocol: Protocol::parse(&row.protocol).ok_or_else(|| bad("Profile is invalid"))?,
        auth: AuthMethod::parse(&row.auth_method).ok_or_else(|| bad("Profile is invalid"))?,
        host: row.host.clone(),
        port: i64::from(row.port),
        username: row.username.clone(),
        fingerprint: row.host_key_fingerprint.clone(),
    })
}

fn base_from_input(input: &ConnectionInput) -> Result<Base, ApiResponse> {
    let protocol = input.protocol.ok_or_else(|| bad("Protocol is required"))?;
    Ok(Base {
        protocol,
        auth: input
            .auth_method
            .ok_or_else(|| bad("Authentication method is required"))?,
        host: input.host.clone().ok_or_else(|| bad("Host is required"))?,
        port: input
            .port
            .unwrap_or_else(|| i64::from(protocol.default_port())),
        username: input
            .username
            .clone()
            .ok_or_else(|| bad("Username is required"))?,
        fingerprint: input.host_key_fingerprint.clone(),
    })
}

pub async fn resolve(
    state: &State,
    server: Uuid,
    user: Uuid,
    input: ConnectionInput,
    fallback: Option<Uuid>,
) -> Result<Resolved, ApiResponse> {
    let profile = match input.profile.or(fallback) {
        Some(id) => Some(
            profiles::get(state, id, server, user)
                .await?
                .ok_or_else(|| not_found("profile not found"))?,
        ),
        None => None,
    };
    let base = match (&profile, input.profile) {
        (Some(row), Some(_)) => base_from_profile(row)?,
        _ => base_from_input(&input)?,
    };

    let auth = if base.protocol == Protocol::Ftp {
        AuthMethod::Password
    } else {
        base.auth
    };
    let (host, embedded_port) = validation::normalize_host(&base.host).map_err(bad)?;
    let port = match embedded_port {
        Some(port) => port,
        None => validation::normalize_port(base.port).map_err(bad)?,
    };
    let username = validation::normalize_username(&base.username).map_err(bad)?;
    let fingerprint = match base.fingerprint.as_deref() {
        Some(value) if base.protocol != Protocol::Ftp => {
            validation::normalize_fingerprint(value).map_err(bad)?
        }
        _ => None,
    };

    let mut password = non_empty(input.password);
    let mut ssh_key = non_empty(input.ssh_key);
    let mut passphrase = non_empty(input.ssh_key_passphrase);
    check_secret(&password, 1024, "Password")?;
    check_secret(&ssh_key, 16384, "SSH key")?;
    check_secret(&passphrase, 1024, "SSH key passphrase")?;
    if let Some(row) = &profile {
        if password.is_none() {
            password = profiles::open(state, row.password.as_deref()).await?;
        }
        if ssh_key.is_none() {
            ssh_key = profiles::open(state, row.ssh_key.as_deref()).await?;
        }
        if passphrase.is_none() {
            passphrase = profiles::open(state, row.ssh_key_passphrase.as_deref()).await?;
        }
    }

    match auth {
        AuthMethod::Password => {
            ssh_key = None;
            passphrase = None;
            if password.is_none() && base.protocol != Protocol::Ftp {
                return Err(bad("A password is required"));
            }
        }
        AuthMethod::SshKey => {
            password = None;
            match &ssh_key {
                Some(key) if key.contains("PRIVATE KEY") => {}
                _ => return Err(bad("A valid SSH private key is required")),
            }
        }
    }

    Ok(Resolved {
        protocol: base.protocol,
        auth,
        host,
        port,
        username,
        password,
        ssh_key,
        passphrase,
        fingerprint,
    })
}

pub async fn address(host: &str, port: u16, allow_private: bool) -> Result<IpAddr, ApiResponse> {
    let addresses: Vec<IpAddr> = tokio::time::timeout(
        Duration::from_secs(10),
        tokio::net::lookup_host((host, port)),
    )
    .await
    .map_err(|_| bad("Resolving the host timed out"))?
    .map_err(|_| bad("The host could not be resolved"))?
    .map(|addr| addr.ip())
    .collect();
    let first = *addresses
        .first()
        .ok_or_else(|| bad("The host could not be resolved"))?;
    if !allow_private && addresses.iter().any(|ip| !validation::is_global(*ip)) {
        return Err(bad("The host resolves to a non-public address"));
    }
    Ok(first)
}
