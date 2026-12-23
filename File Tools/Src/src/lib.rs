use shared::{
    State,
    extensions::{Extension, ExtensionRouteBuilder, settings::ExtensionSettingsDeserializer},
};
use std::sync::Arc;

mod core_archive;
mod handler;
mod model;
mod router;
mod service;

#[derive(Default)]
pub struct ExtensionStruct;

#[async_trait::async_trait]
impl Extension for ExtensionStruct {
    async fn initialize(&mut self, _state: State) {
        tracing::info!("dev_tomaxikz_filetools extension initialized");
    }

    async fn settings_deserializer(&self, _state: State) -> ExtensionSettingsDeserializer {
        Arc::new(model::settings::FileToolsSettingsDeserializer)
    }

    async fn initialize_router(
        &mut self,
        state: State,
        builder: ExtensionRouteBuilder,
    ) -> ExtensionRouteBuilder {
        let builder = core_archive::mount(builder, &state);
        router::register(builder, &state)
    }
}
