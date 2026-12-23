use serde::{Deserialize, Serialize};
use shared::extensions::settings::{
    ExtensionSettings, SettingsDeserializeExt, SettingsDeserializer, SettingsSerializeExt,
    SettingsSerializer,
};
use utoipa::ToSchema;

pub const MAX_QUERY_TIMEOUT_SECONDS: u64 = 300;
pub const MAX_CONSOLE_ROWS: u32 = 5000;
pub const MIN_NODE_HEALTH_INTERVAL_SECONDS: u64 = 60;
pub const MAX_NODE_HEALTH_INTERVAL_SECONDS: u64 = 3600;
pub const DEFAULT_NODE_HEALTH_INTERVAL_SECONDS: u64 = 300;

pub fn normalize_node_health_interval(seconds: u64) -> u64 {
    // Upgrade the noisy pre-WebSocket polling default.
    if seconds <= 15 {
        DEFAULT_NODE_HEALTH_INTERVAL_SECONDS
    } else {
        seconds.clamp(
            MIN_NODE_HEALTH_INTERVAL_SECONDS,
            MAX_NODE_HEALTH_INTERVAL_SECONDS,
        )
    }
}

#[derive(Debug, Clone, ToSchema, Serialize, Deserialize)]
pub struct ExtensionSettingsData {
    pub enabled: bool,
    pub panel_url: String,
    pub raw_console_enabled: bool,
    pub query_timeout_seconds: u64,
    pub max_console_rows: u32,
    pub node_health_interval_seconds: u64,
    #[serde(default)]
    pub replicas_enabled: bool,
    #[serde(default = "default_max_proxies_per_server")]
    pub max_proxies_per_server: u32,
    #[serde(default = "default_max_members_per_proxy")]
    pub max_members_per_proxy: u32,
    #[serde(default = "default_true")]
    pub allow_wipe_on_add: bool,
    #[serde(default)]
    pub allow_cross_node_members: bool,
}

pub const MAX_PROXIES_PER_SERVER_LIMIT: u32 = 100;
pub const MAX_MEMBERS_PER_PROXY_LIMIT: u32 = 64;

const fn default_max_proxies_per_server() -> u32 {
    1
}

const fn default_max_members_per_proxy() -> u32 {
    5
}

const fn default_true() -> bool {
    true
}

pub async fn provisioning_enabled(state: &shared::State) -> Result<bool, anyhow::Error> {
    let settings = state.settings.get().await?;
    Ok(ExtensionSettingsData::from_panel(&settings)?.enabled)
}

pub async fn panel_url(state: &shared::State) -> Result<String, anyhow::Error> {
    let settings = state.settings.get().await?;
    let extension = ExtensionSettingsData::from_panel(&settings)?;
    let url: &str = if extension.panel_url.trim().is_empty() {
        &settings.app.url
    } else {
        &extension.panel_url
    };
    Ok(url.trim_end_matches('/').to_owned())
}

impl ExtensionSettingsData {
    pub fn from_panel(settings: &shared::settings::AppSettings) -> Result<&Self, anyhow::Error> {
        settings.get_extension_settings(crate::EXTENSION_NAME)
    }

    pub async fn load(state: &shared::State) -> Result<Self, anyhow::Error> {
        let settings = state.settings.get().await?;
        Ok(Self::from_panel(&settings)?.clone())
    }

    pub fn replica_limits(&self) -> crate::services::replicas::rules::ReplicaLimits {
        crate::services::replicas::rules::ReplicaLimits {
            max_proxies_per_server: self.max_proxies_per_server,
            max_members_per_proxy: self.max_members_per_proxy,
            allow_wipe_on_add: self.allow_wipe_on_add,
            allow_cross_node_members: self.allow_cross_node_members,
        }
    }
}

impl Default for ExtensionSettingsData {
    fn default() -> Self {
        Self {
            enabled: true,
            panel_url: String::new(),
            raw_console_enabled: true,
            query_timeout_seconds: 10,
            max_console_rows: 500,
            node_health_interval_seconds: DEFAULT_NODE_HEALTH_INTERVAL_SECONDS,
            replicas_enabled: false,
            max_proxies_per_server: default_max_proxies_per_server(),
            max_members_per_proxy: default_max_members_per_proxy(),
            allow_wipe_on_add: true,
            allow_cross_node_members: false,
        }
    }
}

#[async_trait::async_trait]
impl SettingsSerializeExt for ExtensionSettingsData {
    async fn serialize(
        &self,
        serializer: SettingsSerializer,
    ) -> Result<SettingsSerializer, anyhow::Error> {
        Ok(serializer.write_serde_setting("configuration", self)?)
    }
}

pub struct ExtensionSettingsDataDeserializer;

#[async_trait::async_trait]
impl SettingsDeserializeExt for ExtensionSettingsDataDeserializer {
    async fn deserialize_boxed(
        &self,
        deserializer: SettingsDeserializer<'_>,
    ) -> Result<ExtensionSettings, anyhow::Error> {
        let mut settings = deserializer
            .read_serde_setting::<ExtensionSettingsData>("configuration")
            .unwrap_or_default();
        settings.node_health_interval_seconds =
            normalize_node_health_interval(settings.node_health_interval_seconds);
        Ok(Box::new(settings))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_saved_before_replicas_keep_their_values_and_get_replica_defaults() {
        let settings: ExtensionSettingsData = serde_json::from_value(serde_json::json!({
            "enabled": false,
            "panel_url": "https://panel.example.com",
            "raw_console_enabled": false,
            "query_timeout_seconds": 20,
            "max_console_rows": 100,
            "node_health_interval_seconds": 600,
        }))
        .unwrap();
        assert!(!settings.enabled);
        assert_eq!(settings.max_console_rows, 100);
        assert!(!settings.replicas_enabled);
        assert_eq!(settings.max_proxies_per_server, 1);
        assert_eq!(settings.max_members_per_proxy, 5);
        assert!(settings.allow_wipe_on_add);
        assert!(!settings.allow_cross_node_members);
    }

    #[test]
    fn upgrades_the_legacy_polling_default() {
        assert_eq!(normalize_node_health_interval(15), 300);
    }

    #[test]
    fn clamps_health_intervals_without_changing_valid_values() {
        assert_eq!(normalize_node_health_interval(30), 60);
        assert_eq!(normalize_node_health_interval(600), 600);
        assert_eq!(normalize_node_health_interval(7200), 3600);
    }
}
