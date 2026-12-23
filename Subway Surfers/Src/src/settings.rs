use serde::{Deserialize, Serialize};
use shared::extensions::settings::{
    ExtensionSettings, SettingsDeserializeExt, SettingsDeserializer, SettingsSerializeExt,
    SettingsSerializer,
};
use utoipa::ToSchema;

// The XML API uses distinct request and response root names.
#[derive(ToSchema, Serialize, Deserialize)]
#[serde(rename(serialize = "Response", deserialize = "Payload"))]
pub struct OverlaySettings {
    pub enabled: bool,
}

#[async_trait::async_trait]
impl SettingsSerializeExt for OverlaySettings {
    async fn serialize(
        &self,
        serializer: SettingsSerializer,
    ) -> Result<SettingsSerializer, anyhow::Error> {
        Ok(serializer.write_raw_setting("enabled", self.enabled.to_string()))
    }
}

pub struct OverlaySettingsDeserializer;

#[async_trait::async_trait]
impl SettingsDeserializeExt for OverlaySettingsDeserializer {
    async fn deserialize_boxed(
        &self,
        deserializer: SettingsDeserializer<'_>,
    ) -> Result<ExtensionSettings, anyhow::Error> {
        let enabled = deserializer
            .read_raw_setting("enabled")
            .and_then(|value| value.parse().ok())
            .unwrap_or(true);

        Ok(Box::new(OverlaySettings { enabled }))
    }
}
