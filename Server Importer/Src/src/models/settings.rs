use serde::{Deserialize, Serialize};
use shared::State;
use sqlx::Row;
use utoipa::ToSchema;

const CHUNK_SIZES: [&str; 4] = ["32Ki", "64Ki", "128Ki", "255Ki"];

#[derive(Serialize, Deserialize, ToSchema, Clone, Debug)]
#[serde(default)]
pub struct Settings {
    pub container_image: String,
    pub rclone_transfers: i64,
    pub rclone_checkers: i64,
    pub sftp_concurrency: i64,
    pub sftp_connections: i64,
    pub sftp_chunk_size: String,
    pub multi_thread_streams: i64,
    pub allow_private_hosts: bool,
    pub token_ttl_minutes: i64,
    pub stall_timeout_minutes: i64,
    pub panel_url_override: String,
    pub probe_location: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            container_image: "alpine:3.22".into(),
            rclone_transfers: 16,
            rclone_checkers: 16,
            sftp_concurrency: 64,
            sftp_connections: 8,
            sftp_chunk_size: "32Ki".into(),
            multi_thread_streams: 4,
            allow_private_hosts: false,
            token_ttl_minutes: 30,
            stall_timeout_minutes: 5,
            panel_url_override: String::new(),
            probe_location: "panel".into(),
        }
    }
}

fn valid_image(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 255
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '/' | '@' | '-'))
}

fn valid_url(value: &str) -> bool {
    value.len() <= 255
        && (value.starts_with("http://") || value.starts_with("https://"))
        && !value.chars().any(|c| c.is_control() || c.is_whitespace())
}

impl Settings {
    pub fn clamp(mut self) -> Self {
        let defaults = Self::default();
        self.container_image = self.container_image.trim().to_string();
        if !valid_image(&self.container_image) {
            self.container_image = defaults.container_image;
        }
        self.rclone_transfers = self.rclone_transfers.clamp(1, 32);
        self.rclone_checkers = self.rclone_checkers.clamp(1, 64);
        self.sftp_concurrency = self.sftp_concurrency.clamp(1, 128);
        self.sftp_connections = self.sftp_connections.clamp(2, 64);
        if !CHUNK_SIZES.contains(&self.sftp_chunk_size.as_str()) {
            self.sftp_chunk_size = defaults.sftp_chunk_size;
        }
        self.multi_thread_streams = self.multi_thread_streams.clamp(0, 16);
        self.token_ttl_minutes = self.token_ttl_minutes.clamp(5, 240);
        self.stall_timeout_minutes = self.stall_timeout_minutes.clamp(2, 60);
        if !matches!(self.probe_location.as_str(), "panel" | "node") {
            self.probe_location = defaults.probe_location;
        }
        let url = self
            .panel_url_override
            .trim()
            .trim_end_matches('/')
            .to_string();
        self.panel_url_override = if url.is_empty() || valid_url(&url) {
            url
        } else {
            String::new()
        };
        self
    }
}

pub async fn load(state: &State) -> anyhow::Result<Settings> {
    let row = sqlx::query("SELECT settings FROM server_importer_settings WHERE id = 1")
        .fetch_optional(state.database.read())
        .await?;
    let settings = match row {
        Some(row) => serde_json::from_value(row.try_get("settings")?).unwrap_or_default(),
        None => Settings::default(),
    };
    Ok(settings.clamp())
}

pub async fn save(state: &State, settings: &Settings) -> anyhow::Result<()> {
    sqlx::query("INSERT INTO server_importer_settings (id, settings) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET settings = EXCLUDED.settings")
        .bind(serde_json::to_value(settings)?)
        .execute(state.database.write())
        .await?;
    Ok(())
}

pub async fn panel_url(state: &State, settings: &Settings) -> anyhow::Result<String> {
    let url = if settings.panel_url_override.is_empty() {
        state.settings.get().await?.app.url.to_string()
    } else {
        settings.panel_url_override.clone()
    };
    let url = url.trim().trim_end_matches('/').to_string();
    if !valid_url(&url) {
        anyhow::bail!("The panel URL is not configured as an http(s) URL");
    }
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamp_enforces_bounds_and_defaults() {
        let settings = Settings {
            container_image: "bad image".into(),
            rclone_transfers: 999,
            sftp_chunk_size: "1Mi".into(),
            token_ttl_minutes: 1,
            panel_url_override: "ftp://x".into(),
            ..Settings::default()
        }
        .clamp();
        assert_eq!(settings.container_image, "alpine:3.22");
        assert_eq!(settings.rclone_transfers, 32);
        assert_eq!(settings.sftp_chunk_size, "32Ki");
        assert_eq!(settings.token_ttl_minutes, 5);
        assert_eq!(settings.panel_url_override, "");
        assert_eq!(settings.probe_location, "panel");
    }
}
