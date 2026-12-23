use crate::model::settings::{FileToolsSettings, GitSettings};
use shared::{State, response::ApiResponse};

pub mod account;
pub mod parse;
pub mod runner;
pub mod validate;

pub async fn git_settings(state: &State) -> Result<GitSettings, ApiResponse> {
    let settings = state.settings.get().await?;
    Ok(settings
        .find_extension_settings::<FileToolsSettings>()?
        .git
        .clone())
}
