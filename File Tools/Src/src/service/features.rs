use crate::model::settings::{FeatureSettings, FileToolsSettings};
use axum::http::StatusCode;
use shared::{State, response::ApiResponse};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Feature {
    Audio,
    Video,
    Image,
    Nbt,
    Spreadsheet,
    Word,
    Pdf,
    Logs,
}

impl Feature {
    fn on(self, features: &FeatureSettings) -> bool {
        match self {
            Feature::Audio => features.audio,
            Feature::Video => features.video,
            Feature::Image => features.image,
            Feature::Nbt => features.nbt,
            Feature::Spreadsheet => features.spreadsheet,
            Feature::Word => features.word,
            Feature::Pdf => features.pdf,
            Feature::Logs => features.logs,
        }
    }

    fn label(self) -> &'static str {
        match self {
            Feature::Audio => "audio player",
            Feature::Video => "video player",
            Feature::Image => "image editor",
            Feature::Nbt => "NBT editor",
            Feature::Spreadsheet => "spreadsheet editor",
            Feature::Word => "Word editor",
            Feature::Pdf => "PDF viewer",
            Feature::Logs => "log viewer",
        }
    }
}

const AUDIO: [&str; 13] = [
    "mp3", "wav", "wave", "ogg", "oga", "opus", "flac", "aac", "m4a", "m4b", "weba", "aif", "aiff",
];
const VIDEO: [&str; 10] = [
    "mp4", "m4v", "webm", "mkv", "mov", "ogv", "avi", "wmv", "flv", "3gp",
];
const NBT: [&str; 10] = [
    "dat",
    "dat_old",
    "nbt",
    "schematic",
    "schem",
    "litematic",
    "mcstructure",
    "mca",
    "mcr",
    "mcc",
];

pub fn stream_readers(file: &str) -> &'static [Feature] {
    let name = file.rsplit('/').next().unwrap_or(file);
    let extension = name
        .rsplit_once('.')
        .map(|(_, extension)| extension.to_ascii_lowercase())
        .unwrap_or_default();
    let extension = extension.as_str();

    if AUDIO.contains(&extension) {
        &[Feature::Audio]
    } else if VIDEO.contains(&extension) {
        &[Feature::Video]
    } else if NBT.contains(&extension) {
        &[Feature::Nbt, Feature::Logs]
    } else if extension == "gz" {
        &[Feature::Logs, Feature::Nbt]
    } else {
        &[Feature::Logs]
    }
}

fn turned_off(feature: Feature) -> ApiResponse {
    ApiResponse::error(format!(
        "The {} is turned off in the File Tools settings",
        feature.label()
    ))
    .with_status(StatusCode::FORBIDDEN)
}

async fn settings(state: &State) -> Result<FeatureSettings, ApiResponse> {
    let settings = state.settings.get().await?;
    Ok(settings
        .find_extension_settings::<FileToolsSettings>()?
        .features
        .clone())
}

pub async fn require(state: &State, feature: Feature) -> Result<(), ApiResponse> {
    require_any(state, &[feature]).await
}

pub async fn require_any(state: &State, features: &[Feature]) -> Result<(), ApiResponse> {
    let settings = settings(state).await?;
    if features.iter().any(|feature| feature.on(&settings)) {
        Ok(())
    } else {
        Err(turned_off(features[0]))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_kind_of_file_belongs_to_its_tool() {
        assert_eq!(stream_readers("/music/Track.MP3"), [Feature::Audio]);
        assert_eq!(stream_readers("clips/intro.mkv"), [Feature::Video]);
        assert_eq!(
            stream_readers("/world/level.dat"),
            [Feature::Nbt, Feature::Logs]
        );
        assert_eq!(
            stream_readers("/logs/2026-01-01-1.log.gz"),
            [Feature::Logs, Feature::Nbt]
        );
        assert_eq!(stream_readers("/logs/latest.log"), [Feature::Logs]);
        assert_eq!(stream_readers("/folder.mp3/notes"), [Feature::Logs]);
    }

    #[test]
    fn a_tool_is_off_only_when_its_switch_is() {
        let mut features = FeatureSettings::default();
        assert!(Feature::Audio.on(&features));
        features.audio = false;
        assert!(!Feature::Audio.on(&features));
        assert!(Feature::Video.on(&features));
    }
}
