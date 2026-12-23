//! The `stub` backend is a Panel-only preview. Only live proxies contact the daemon.

use super::rules::MemberRole;
use crate::{
    dbev::{DbevCapabilities, DbevClient},
    domain::{DatabaseProtocol, DeploymentMode},
    persistence::{DatabaseRecord, NodeRecord, ProxyRecord},
};
use axum::http::StatusCode;
use shared::{State, response::DisplayError};
use std::num::NonZeroU16;

#[derive(serde::Deserialize)]
pub(super) struct MemberStatus {
    instance_id: uuid::Uuid,
    state: String,
    message: Option<String>,
}

#[derive(serde::Deserialize)]
pub(super) struct ProxyEndpoint {
    pub proxy_id: uuid::Uuid,
    pub public_host: String,
    pub public_port: NonZeroU16,
}

impl ProxyRecord {
    pub(super) fn is_preview(&self) -> bool {
        self.backend == "stub"
    }

    pub(super) async fn mutation_client(
        &self,
        state: &State,
    ) -> Result<Option<DbevClient>, anyhow::Error> {
        if self.is_preview() {
            return Ok(None);
        }
        let node = NodeRecord::require(state, self.dbev_node_uuid).await?;
        DbevClient::for_mutation(state, &node).await.map(Some)
    }
}

/// Older nodes without the capability still support planning a proxy in Panel.
pub(super) async fn discover(
    state: &State,
    node: &NodeRecord,
    protocol: DatabaseProtocol,
) -> Result<Option<DbevClient>, anyhow::Error> {
    let client = DbevClient::for_node(state, node).await?;
    let system = client.system().await?;
    if DbevCapabilities::replica_proxy_support(&system) != Some(true) {
        return Ok(None);
    }
    DbevClient::validate_mutation_system(state, node, &system).await?;
    if protocol != DatabaseProtocol::Postgres {
        return Err(DisplayError::new("live replica proxies require PostgreSQL")
            .with_status(StatusCode::UNPROCESSABLE_ENTITY)
            .into());
    }
    Ok(Some(client))
}

pub(super) fn live_member_requirement(
    node_uuid: uuid::Uuid,
    database_node: uuid::Uuid,
    mode: DeploymentMode,
) -> Option<&'static str> {
    if mode != DeploymentMode::Dedicated {
        return Some("only dedicated PostgreSQL databases can join a live proxy");
    }
    if database_node != node_uuid {
        return Some("a live proxy can only enroll databases on its own node");
    }
    None
}

pub(super) async fn observe_members(
    state: &State,
    proxy: &ProxyRecord,
) -> Result<Vec<MemberStatus>, anyhow::Error> {
    let node = NodeRecord::require(state, proxy.dbev_node_uuid).await?;
    let client = DbevClient::for_node(state, &node).await?;
    let system = client.system().await?;
    DbevClient::validate_identity(&system, &node.daemon_uuid, &node.token_id)?;
    client.member_states(proxy).await
}

pub(super) fn observed_member_state(
    result: &Result<Vec<MemberStatus>, String>,
    instance_id: uuid::Uuid,
) -> (String, Option<String>) {
    let statuses = match result {
        Ok(statuses) => statuses,
        Err(error) => return ("unknown".into(), Some(error.clone())),
    };
    let Some(status) = statuses
        .iter()
        .find(|status| status.instance_id == instance_id)
    else {
        return ("not_member".into(), None);
    };
    let state = match status.state.as_str() {
        "ready" | "syncing" | "failed" | "not_running" => status.state.as_str(),
        _ => "unknown",
    };
    (state.into(), status.message.clone())
}

impl DbevClient {
    fn proxy_path(proxy: &ProxyRecord) -> Result<String, anyhow::Error> {
        let remote_id = proxy
            .remote_id
            .as_deref()
            .ok_or_else(|| anyhow::anyhow!("the proxy has no daemon identity"))?;
        Ok(format!("/api/proxies/{}", urlencoding::encode(remote_id)))
    }

    fn member_path(
        proxy: &ProxyRecord,
        database: &DatabaseRecord,
    ) -> Result<String, anyhow::Error> {
        Ok(format!(
            "{}/members/{}",
            Self::proxy_path(proxy)?,
            urlencoding::encode(&database.instance_id())
        ))
    }

    pub(super) async fn create_proxy(
        &self,
        proxy: &ProxyRecord,
        password: &str,
    ) -> Result<ProxyEndpoint, anyhow::Error> {
        let endpoint: ProxyEndpoint = self
            .post(
                "/api/proxies",
                &serde_json::json!({
                    "proxy_id": proxy.uuid,
                    "server_id": proxy.server_uuid,
                    "protocol": proxy.protocol,
                    "username": proxy.username,
                    "password": password,
                }),
            )
            .await?;
        if endpoint.proxy_id != proxy.uuid
            || endpoint.public_host.trim().is_empty()
            || endpoint.public_host.chars().count() > 255
            || endpoint.public_host.chars().any(char::is_control)
        {
            return Err(
                DisplayError::new("the daemon returned an invalid proxy endpoint")
                    .with_status(StatusCode::BAD_GATEWAY)
                    .into(),
            );
        }
        Ok(endpoint)
    }

    pub(super) async fn delete_proxy(&self, proxy: &ProxyRecord) -> Result<(), anyhow::Error> {
        self.delete_allow_not_found(&format!("{}?confirm=true", Self::proxy_path(proxy)?))
            .await?;
        Ok(())
    }

    pub(super) async fn set_password(
        &self,
        proxy: &ProxyRecord,
        password: &str,
    ) -> Result<(), anyhow::Error> {
        self.patch::<serde_json::Value, _>(
            &format!("{}/password", Self::proxy_path(proxy)?),
            &serde_json::json!({ "password": password }),
        )
        .await?;
        Ok(())
    }

    pub(super) async fn add_member(
        &self,
        proxy: &ProxyRecord,
        database: &DatabaseRecord,
        role: MemberRole,
        wipe: bool,
    ) -> Result<(), anyhow::Error> {
        self.post::<serde_json::Value, _>(
            &format!("{}/members", Self::proxy_path(proxy)?),
            &serde_json::json!({
                "instance_id": database.instance_id(),
                "role": role.as_str(),
                "wipe": wipe,
            }),
        )
        .await?;
        Ok(())
    }

    pub(super) async fn remove_member(
        &self,
        proxy: &ProxyRecord,
        database: &DatabaseRecord,
    ) -> Result<(), anyhow::Error> {
        self.delete_allow_not_found(&Self::member_path(proxy, database)?)
            .await?;
        Ok(())
    }

    pub(super) async fn set_primary(
        &self,
        proxy: &ProxyRecord,
        database: &DatabaseRecord,
    ) -> Result<(), anyhow::Error> {
        self.post::<serde_json::Value, _>(
            &format!("{}/primary", Self::member_path(proxy, database)?),
            &serde_json::json!({}),
        )
        .await?;
        Ok(())
    }

    pub(super) async fn member_states(
        &self,
        proxy: &ProxyRecord,
    ) -> Result<Vec<MemberStatus>, anyhow::Error> {
        #[derive(serde::Deserialize)]
        struct Members {
            members: Vec<MemberStatus>,
        }

        let response: Members = self
            .get(&format!("{}/members", Self::proxy_path(proxy)?))
            .await?;
        Ok(response.members)
    }
}

#[cfg(test)]
mod tests;
