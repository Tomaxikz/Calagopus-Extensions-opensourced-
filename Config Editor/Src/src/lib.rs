use shared::{
    State,
    extensions::{Extension, ExtensionRouteBuilder},
};

mod core_archive;
mod parsers;
mod routes;

#[derive(Default)]
pub struct ExtensionStruct;

#[async_trait::async_trait]
impl Extension for ExtensionStruct {
    async fn initialize(&mut self, _state: State) {
        tracing::info!("dev_tomaxikz_configeditor extension initialized");
    }

    async fn initialize_router(
        &mut self,
        state: State,
        builder: ExtensionRouteBuilder,
    ) -> ExtensionRouteBuilder {
        let builder = core_archive::mount(builder, &state);
        builder.add_client_server_api_router(|routes| {
            routes.nest(
                "/extensions/dev.tomaxikz.configeditor",
                routes::router(&state),
            )
        })
    }
}
