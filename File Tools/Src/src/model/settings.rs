use garde::Validate;
use serde::{Deserialize, Serialize};
use shared::extensions::settings::{
    ExtensionSettings, SettingsDeserializeExt, SettingsDeserializer, SettingsSerializeExt,
    SettingsSerializer,
};
use utoipa::ToSchema;

pub const ICON_PACKS: [&str; 10] = [
    "default",
    "minimal",
    "classic",
    "colored",
    "brands",
    "material",
    "vscode",
    "catppuccin",
    "symbols",
    "seti",
];
pub const ITEM_STYLES: [&str; 4] = ["none", "stripe", "border", "tint"];
pub const FOLDER_STYLES: [&str; 2] = ["folder", "symbol"];

fn validate_pack(pack: &str, _: &()) -> garde::Result {
    if ICON_PACKS.contains(&pack) {
        Ok(())
    } else {
        Err(garde::Error::new("Unknown icon pack."))
    }
}

fn validate_item_style(style: &str, _: &()) -> garde::Result {
    if ITEM_STYLES.contains(&style) {
        Ok(())
    } else {
        Err(garde::Error::new("Unknown item style."))
    }
}

fn validate_folder_style(style: &str, _: &()) -> garde::Result {
    if FOLDER_STYLES.contains(&style) {
        Ok(())
    } else {
        Err(garde::Error::new("Unknown folder style."))
    }
}

fn default_item_style() -> String {
    "none".into()
}

fn default_folder_style() -> String {
    "folder".into()
}

fn validate_icon_key(key: &str, _: &()) -> garde::Result {
    if !key.is_empty()
        && key.len() <= 64
        && key
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    {
        Ok(())
    } else {
        Err(garde::Error::new("Invalid icon key."))
    }
}

fn validate_color(color: &Option<String>, _: &()) -> garde::Result {
    match color {
        None => Ok(()),
        Some(color)
            if color.len() == 7
                && color.starts_with('#')
                && color.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit) =>
        {
            Ok(())
        }
        Some(_) => Err(garde::Error::new("Use a six-digit hex color.")),
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema, Validate)]
pub struct IconRule {
    #[garde(length(chars, min = 1, max = 128))]
    #[schema(min_length = 1, max_length = 128)]
    pub pattern: String,
    #[garde(custom(validate_icon_key))]
    pub icon: String,
    #[serde(default)]
    #[garde(custom(validate_color))]
    pub color: Option<String>,
    #[serde(default)]
    #[garde(skip)]
    pub folder: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema, Validate)]
pub struct IconSettings {
    #[garde(custom(validate_pack))]
    pub pack: String,
    #[garde(skip)]
    pub folder_icons: bool,
    #[serde(default = "default_folder_style")]
    #[garde(custom(validate_folder_style))]
    pub folder_style: String,
    #[serde(default = "default_item_style")]
    #[garde(custom(validate_item_style))]
    pub item_style: String,
    #[garde(skip)]
    pub allow_user_choice: bool,
    #[serde(default)]
    #[garde(length(max = 200), dive)]
    #[schema(max_items = 200)]
    pub rules: Vec<IconRule>,
}

impl Default for IconSettings {
    fn default() -> Self {
        Self {
            pack: "material".into(),
            folder_icons: true,
            folder_style: default_folder_style(),
            item_style: default_item_style(),
            allow_user_choice: true,
            rules: Vec::new(),
        }
    }
}

fn default_git_enabled() -> bool {
    true
}

fn default_git_image() -> String {
    "alpine/git".into()
}

fn validate_image(image: &str, _: &()) -> garde::Result {
    if !image.is_empty()
        && image.len() <= 255
        && image
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '/' | '@' | '-'))
    {
        Ok(())
    } else {
        Err(garde::Error::new("Invalid container image."))
    }
}

fn validate_client_id(id: &str, _: &()) -> garde::Result {
    if id.len() <= 128
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    {
        Ok(())
    } else {
        Err(garde::Error::new("Invalid client id."))
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema, Validate)]
pub struct GitSettings {
    #[serde(default = "default_git_enabled")]
    #[garde(skip)]
    pub enabled: bool,
    #[serde(default = "default_git_image")]
    #[garde(custom(validate_image))]
    pub container_image: String,
    #[serde(default)]
    #[garde(custom(validate_client_id))]
    pub github_client_id: String,
}

impl Default for GitSettings {
    fn default() -> Self {
        Self {
            enabled: default_git_enabled(),
            container_image: default_git_image(),
            github_client_id: String::new(),
        }
    }
}

fn on() -> bool {
    true
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema, Validate)]
pub struct FeatureSettings {
    #[serde(default = "on")]
    #[garde(skip)]
    pub audio: bool,
    #[serde(default = "on")]
    #[garde(skip)]
    pub video: bool,
    #[serde(default = "on")]
    #[garde(skip)]
    pub image: bool,
    #[serde(default = "on")]
    #[garde(skip)]
    pub sprite: bool,
    #[serde(default = "on")]
    #[garde(skip)]
    pub nbt: bool,
    #[serde(default = "on")]
    #[garde(skip)]
    pub spreadsheet: bool,
    #[serde(default = "on")]
    #[garde(skip)]
    pub word: bool,
    #[serde(default = "on")]
    #[garde(skip)]
    pub pdf: bool,
    #[serde(default = "on")]
    #[garde(skip)]
    pub markdown: bool,
    #[serde(default = "on")]
    #[garde(skip)]
    pub logs: bool,
    #[serde(default = "on")]
    #[garde(skip)]
    pub icons: bool,
}

impl Default for FeatureSettings {
    fn default() -> Self {
        Self {
            audio: true,
            video: true,
            image: true,
            sprite: true,
            nbt: true,
            spreadsheet: true,
            word: true,
            pdf: true,
            markdown: true,
            logs: true,
            icons: true,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, ToSchema, Validate)]
pub struct FileToolsSettings {
    #[serde(default)]
    #[garde(dive)]
    pub icons: IconSettings,
    #[serde(default)]
    #[garde(dive)]
    pub git: GitSettings,
    #[serde(default)]
    #[garde(dive)]
    pub features: FeatureSettings,
}

#[async_trait::async_trait]
impl SettingsSerializeExt for FileToolsSettings {
    async fn serialize(
        &self,
        serializer: SettingsSerializer,
    ) -> Result<SettingsSerializer, anyhow::Error> {
        Ok(serializer.write_serde_setting("settings", self)?)
    }
}

pub struct FileToolsSettingsDeserializer;

#[async_trait::async_trait]
impl SettingsDeserializeExt for FileToolsSettingsDeserializer {
    async fn deserialize_boxed(
        &self,
        deserializer: SettingsDeserializer<'_>,
    ) -> Result<ExtensionSettings, anyhow::Error> {
        let settings = deserializer
            .read_serde_setting::<FileToolsSettings>("settings")
            .ok()
            .filter(|settings| settings.validate().is_ok())
            .unwrap_or_default();
        Ok(Box::new(settings))
    }
}
