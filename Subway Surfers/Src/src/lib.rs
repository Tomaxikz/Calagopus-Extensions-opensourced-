use std::sync::Arc;

use shared::{
    State,
    extensions::{Extension, ExtensionRouteBuilder},
};

mod core_archive;
mod routes;
mod settings;

#[derive(Default)]
pub struct ExtensionStruct;

#[async_trait::async_trait]
impl Extension for ExtensionStruct {
    async fn initialize_router(
        &mut self,
        state: State,
        builder: ExtensionRouteBuilder,
    ) -> ExtensionRouteBuilder {
        const BASE: &str = "/extensions/dev.tomaxikz.subwaysurfersmeme";
        core_archive::mount(builder, &state)
            .add_client_api_router(|routes| routes.nest(BASE, routes::client_router(&state)))
            .add_admin_api_router(|routes| routes.nest(BASE, routes::admin_router(&state)))
    }

    async fn settings_deserializer(
        &self,
        _state: State,
    ) -> shared::extensions::settings::ExtensionSettingsDeserializer {
        Arc::new(settings::OverlaySettingsDeserializer)
    }
}
